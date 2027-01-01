"""NVE GridTimeSeries (seNorge 1 km): fetch, validate, cache, report.

Labels are NVE's days: label D is the 24 h ENDING 06 UTC on date D. Nothing here shifts them: index 0 of every series
is `start` = today - 45, and index i is the value NVE labelled start + i days (tests/py/test_kilder_nve.py proves it).
"""
from __future__ import annotations

import datetime as dt
import warnings
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
from pyproj import Transformer

from pipeline.kilder import sonde
from pipeline.kilder.nett import Feil, Nett

TEMAER = ("rr", "rrl", "tm", "sd", "windSpeed10m24h06")
BAERENDE = ("rr", "tm", "sd")  # must reach today + 8 for the fetch to count as up to date
TILBAKE, FRAM = 45, 9
NYTT = 10                      # days refetched when the history is cached
BOLK = 200
LAPSE = 0.006                  # K per metre, only to compare neighbouring cells
AVVIK = 20.0                   # K from the median of the 3 x 3 cells: not believed (NVE has sent -55.9 C)
EC_AVVIK = 10.0                # K from ECMWF, forecast labels only: not believed. An ASSUMPTION, not tested
EC_AVSTAND = -3.0              # K, NVE minus ECMWF, when fewer than 2 labels pass. An ASSUMPTION, not tested

_utm = Transformer.from_crs(4326, 25833, always_xy=True)


def celle(x: float, y: float) -> int:
    """NVE cell index from UTM33 metres."""
    return int((8000000 - y) // 1000) * 1195 + int((x + 75000) // 1000)


def blokk(lat: float, lon: float) -> list[int]:
    """The 3 x 3 cells around a point, in the order the prototype tried them."""
    x, y = _utm.transform(lon, lat)
    return [celle(x + dx, y + dy) for dx in (-1000, 0, 1000) for dy in (-1000, 0, 1000)]


@dataclass
class NveData:
    start: dt.date                                          # label of index 0: today - 45
    hoyde: dict[int, float] = field(default_factory=dict)   # cell altitude, m
    serier: dict[str, dict[int, np.ndarray]] = field(default_factory=lambda: {t: {} for t in TEMAER})
    tomme: set[int] = field(default_factory=set)            # cells without data (sea)

    @property
    def antall(self) -> int:
        return TILBAKE + FRAM + 1

    def datoer(self) -> list[str]:
        return [str(self.start + dt.timedelta(i)) for i in range(self.antall)]

    def leverte(self, tema: str) -> np.ndarray:
        """Per label: did NVE deliver this theme for any cell at all?"""
        s = list(self.serier[tema].values())
        return np.isfinite(np.stack(s)).any(axis=0) if s else np.zeros(self.antall, bool)

    def siste(self, tema: str) -> dt.date | None:
        i = np.flatnonzero(self.leverte(tema))
        return self.start + dt.timedelta(int(i[-1])) if len(i) else None


# ───────────────────────── Fetch ─────────────────────────

def _bolk(nett: Nett, tema: str, celler: list[int], fra: dt.date, til: dt.date, kilde: str = "nve-gts") -> dict:
    """One call. Splits the batch only on the sea-cell error."""
    r = nett.hent(kilde, "POST", sonde.GTS_URL, timeout=120, endelig=lambda s: sonde.er_sjocelle(s.status, s.text),
                  data={"Theme": tema, "StartDate": str(fra), "EndDate": str(til), "Format": "json",
                        "CellIndexCsv": ",".join(map(str, celler))})
    if sonde.er_sjocelle(r.status, r.text):
        if len(celler) == 1:
            return {}
        m = len(celler) // 2
        return _bolk(nett, tema, celler[:m], fra, til, kilde) | _bolk(nett, tema, celler[m:], fra, til, kilde)
    if r.status != 200:
        raise Feil(f"{tema}: HTTP {r.status}")
    svar = r.json()
    try:
        med = {int(s["CellIndex"]) for s in svar["CellTimeSeries"]}
        ut = sonde.tolk_gts(svar, tema, [c for c in celler if c in med], fra, til)
    except sonde.Feil as e:
        raise Feil(str(e)) from None
    except (KeyError, TypeError, ValueError):
        raise Feil(f"{tema}: the answer has another shape") from None
    if len(ut) < len(celler):
        raise Feil(f"{tema}: {len(celler) - len(ut)} cells missing from the answer")
    return ut


def _hent_celler(nett: Nett, celler: list[int], fra: dt.date, til: dt.date, start: dt.date, antall: int):
    """{theme: {cell: full-length array with NaN outside fra..til}}, {cell: altitude}."""
    jobber = [(t, celler[i:i + BOLK]) for t in TEMAER for i in range(0, len(celler), BOLK)]
    serier: dict = {t: {} for t in TEMAER}
    hoyde: dict = {}
    with ThreadPoolExecutor(6) as ex:
        framtid = [(t, ex.submit(_bolk, nett, t, c, fra, til)) for t, c in jobber]
        try:
            for tema, f in framtid:
                for c, (z, verdier) in f.result().items():
                    rene, _ = sonde.rens_gts(verdier, tema)
                    full = np.full(antall, np.nan)
                    a = (fra - start).days
                    full[a:a + len(rene)] = [np.nan if v is None else v for v in rene]
                    serier[tema][c] = full
                    hoyde[c] = float(z)
        except BaseException:
            ex.shutdown(cancel_futures=True)  # don't keep hammering a source that is failing
            raise
    return serier, hoyde


# ───────────────────────── Cache ─────────────────────────

def les_cache(mappe: Path, start: dt.date) -> tuple[NveData, dict]:
    """The cached data moved onto a series that begins at `start`, and {hentet, i_dag} of the last good fetch."""
    data, info = NveData(start), {"hentet": None, "i_dag": None}
    fil = mappe / "nve.npz"
    if not fil.exists():
        return data, info
    try:
        with np.load(fil, allow_pickle=False) as z:
            gammel = dt.date.fromisoformat(str(z["start"]))
            celler = [int(c) for c in z["celler"]]
            flytt = (start - gammel).days
            for t in TEMAER:
                m = z[f"tema_{t}"]
                for c, rad in zip(celler, m):
                    full = np.full(data.antall, np.nan)
                    a, b = max(0, flytt), min(len(rad), flytt + data.antall)
                    if b > a:
                        full[a - flytt:b - flytt] = rad[a:b]
                    data.serier[t][c] = full
            data.hoyde = {c: float(h) for c, h in zip(celler, z["hoyde"])}
            data.tomme = {int(c) for c in z["tomme"]}
            info = {"hentet": str(z["hentet"]) or None, "i_dag": dt.date.fromisoformat(str(z["i_dag"]))}
    except (OSError, ValueError, KeyError):  # a broken cache is no cache
        return NveData(start), {"hentet": None, "i_dag": None}
    return data, info


def skriv_cache(mappe: Path, data: NveData, hentet: str | None, i_dag: dt.date) -> None:
    mappe.mkdir(parents=True, exist_ok=True)
    celler = sorted(data.hoyde)
    tom = np.full(data.antall, np.nan)
    felt = {f"tema_{t}": np.stack([data.serier[t].get(c, tom) for c in celler]) if celler else np.zeros((0, data.antall)) for t in TEMAER}
    ny = mappe / "nve.ny.npz"
    np.savez_compressed(ny, start=str(data.start), celler=np.array(celler, int), hoyde=np.array([data.hoyde[c] for c in celler]),
                        tomme=np.array(sorted(data.tomme), int), hentet=hentet or "", i_dag=str(i_dag), **felt)
    ny.replace(mappe / "nve.npz")


# ───────────────────────── The source ─────────────────────────

def hent(nett: Nett, mappe: Path, celler: list[int], i_dag: dt.date, na: str) -> tuple[NveData, dict]:
    """Never raises for a failing source: returns what the cache holds, and says so in the status."""
    start = i_dag - dt.timedelta(TILBAKE)
    til = i_dag + dt.timedelta(FRAM)
    data, info = les_cache(mappe, start)
    status = {"id": "nve-gts", "ok": False, "hentet": info["hentet"], "utgitt": None, "feil": None}
    celler = sorted(set(celler))
    fersk_historie = info["i_dag"] is not None and 0 <= (i_dag - info["i_dag"]).days <= NYTT - 2
    kjente = [c for c in celler if fersk_historie and c in data.hoyde]
    nye = [c for c in celler if c not in kjente and not (fersk_historie and c in data.tomme)]
    try:
        deler = []
        if kjente:
            deler.append((kjente, i_dag - dt.timedelta(NYTT)))
        if nye:
            deler.append((nye, start))
        hentet = [(c, fra, _hent_celler(nett, c, fra, til, start, data.antall)) for c, fra in deler]
    except Feil as e:
        status["feil"] = str(e)
        return data, status
    for spurt, fra, (serier, hoyde) in hentet:
        a = (fra - start).days
        for c in spurt:
            if c not in hoyde:
                data.tomme.add(c)
                continue
            data.hoyde[c] = hoyde[c]
            for t in TEMAER:
                full = data.serier[t].get(c)
                full = np.full(data.antall, np.nan) if full is None or fra == start else full.copy()
                full[a:] = serier[t].get(c, np.full(data.antall, np.nan))[a:]  # the new answer wins, also where it says no data
                data.serier[t][c] = full
    if not data.hoyde:
        status["feil"] = "no cell came back with data"
        return data, status
    rekker = {t: data.siste(t) for t in BAERENDE}
    korte = [t for t, d in rekker.items() if d is None or d < i_dag + dt.timedelta(8)]
    if korte:
        status["feil"] = f"{', '.join(korte)} do not reach today + 8"
    else:
        status.update(ok=True, hentet=na)
    skriv_cache(mappe, data, status["hentet"], i_dag)
    return data, status


# ───────────────────────── Choosing the cell ─────────────────────────

def velg_celle(data: NveData, celler9: list[int]) -> tuple[int | None, float, dict[str, np.ndarray]]:
    """The highest of the 3 x 3 cells with complete rr, tm and sd. Returns (cell, altitude, {theme: series}).
    "Complete" is judged on the labels NVE delivered at all, so a short forecast or a national gap goes on to the model.
    No complete cell: (None, NaN, all NaN)."""
    tom = {t: np.full(data.antall, np.nan) for t in TEMAER}
    her = [c for c in celler9 if c in data.hoyde]
    if not her:
        return None, np.nan, tom
    z = np.array([data.hoyde[c] for c in her])
    tm = np.stack([data.serier["tm"].get(c, tom["tm"]) for c in her])
    felles = tm + LAPSE * (z - np.median(z))[:, None]
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)  # days nobody has a value for
        median = np.nanmedian(felles, axis=0)
    tm = np.where(np.abs(felles - median) > AVVIK, np.nan, tm)
    leverte = {t: data.leverte(t) for t in BAERENDE}
    for i in sorted(range(len(her)), key=lambda i: -z[i]):  # stable: ties keep the block's order
        serie = {t: data.serier[t].get(her[i], tom[t]) for t in TEMAER} | {"tm": tm[i]}
        if all(np.isfinite(serie[t][leverte[t]]).all() for t in BAERENDE):
            return her[i], float(z[i]), serie
    return None, np.nan, tom


# ───────────────────────── Forecast temperature against ECMWF ─────────────────────────

def rett_tm(tm: np.ndarray, ec: np.ndarray, frem: int) -> tuple[np.ndarray, np.ndarray]:
    """(tm, labels replaced per row). NVE's forecast can be 10-20 K off in a whole block of cells, which the 3 x 3 check
    can't see. The same code for one place (dates,) and for many rows (n, dates).

    tm: NVE per label. ec: ECMWF at 12 UTC inside the same label, at the cell's height. frem: index of the first label
    after today; earlier ones are never touched. A label more than EC_AVVIK off becomes ECMWF plus the median of
    NVE - ECMWF over the row's forecast labels that pass. Where either value is missing, nothing changes.
    """
    avvik = tm - ec
    avvik[..., :frem] = np.nan
    passer, galt = np.abs(avvik) <= EC_AVVIK, np.abs(avvik) > EC_AVVIK
    with warnings.catch_warnings():
        warnings.simplefilter("ignore", RuntimeWarning)  # a row where no label passes
        median = np.nanmedian(np.where(passer, avvik, np.nan), axis=-1, keepdims=True)
    avstand = np.where(passer.sum(axis=-1, keepdims=True) >= 2, median, EC_AVSTAND)
    return np.where(galt, ec + avstand, tm), galt.sum(axis=-1)
