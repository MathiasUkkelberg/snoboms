"""NVE for the terrain cells: the same grid, themes and checks as nve.py, for ~38 000 cells from data-static/celler.npz.

- Fetched again only when the set in use is 5.5 h old or more, for NVE's sake.
- Whole sets only. Each batch is saved as it arrives (int16 tenths, one file per theme), so the next run goes on where
  this one stopped. Until a new set is complete, the last complete one is used, with its old `hentet`.
- `hentet` of a set is the time of its first batch, the oldest in it.
- After a complete set only the last days and the forecast are fetched. rrl (rain, for SAFETY rule 5) only from today on.
- Shares nve-gts' queue (never more than 6 calls to NVE) but has its own time budget, and can't touch nve-gts' status.

Labels are NVE's, as in nve.py: index 0 of every series is today - 45.
"""
from __future__ import annotations

import datetime as dt
import json
import threading
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from pipeline.kilder import nve, sonde
from pipeline.kilder.nett import Feil, Nett

TEMAER = nve.TEMAER
KILDE = "nve-celler"
ANTALL = nve.TILBAKE + nve.FRAM + 1
SKALA = 10                          # NVE gives one decimal; anything finer is refused rather than rounded
MANGLER = -32768
ALDER = dt.timedelta(hours=5.5)
TID = "%Y-%m-%dT%H:%M:%SZ"


@dataclass
class Sett:
    hentet: str
    z: np.ndarray                       # NVE's cell altitude (n,), NaN = never delivered
    serier: dict[str, np.ndarray]       # {theme: (n, ANTALL)}, NaN = no data


def les_celler(fil: Path) -> dict | None:
    """The cells: {versjon, gts, hoyde, topp, region, lat, lon}, in the order of the index. None = no file."""
    if not fil.exists():
        return None
    with np.load(fil, allow_pickle=False) as f:
        ut = {k: f[k] for k in ("gts", "hoyde", "topp", "region", "lat", "lon")} | {"versjon": str(f["versjon"])}
    n = len(ut["gts"])
    if not n or any(len(ut[k]) != n for k in ("hoyde", "topp", "region", "lat", "lon")) or not (np.diff(ut["gts"].astype(int)) > 0).all():
        raise ValueError("celler.npz: the arrays don't belong together")
    return ut


def kode(verdier: np.ndarray) -> np.ndarray:
    q = np.round(verdier * SKALA)
    fin = np.isfinite(verdier)
    if (np.abs(verdier * SKALA - q)[fin] > 1e-6).any() or (np.abs(q[fin]) > 32767).any():
        raise Feil("a value does not fit the cache (more than one decimal, or too large)")
    return np.where(fin, q, MANGLER).astype("int16")


def dekod(koder: np.ndarray) -> np.ndarray:
    return np.where(koder == MANGLER, np.nan, koder / SKALA)


def _flytt(m: np.ndarray, dager: int) -> np.ndarray:
    """A copy moved onto a series that begins `dager` days later."""
    ut = np.full(m.shape, MANGLER, "int16")
    a, b = max(0, dager), min(ANTALL, ANTALL + dager)
    if b > a:
        ut[:, a - dager:b - dager] = m[:, a:b]
    return ut


# ───────────────────────── The complete set ─────────────────────────

def _les_sett(mappe: Path, versjon: str, n: int, start: dt.date) -> dict | None:
    """The last complete set of these cells as int16, moved to `start`. A broken or foreign file is no set."""
    try:
        with np.load(mappe / "sett.npz", allow_pickle=False) as f:
            if str(f["versjon"]) != versjon:
                return None
            flytt = (start - dt.date.fromisoformat(str(f["start"]))).days
            ut = {"hentet": str(f["hentet"]), "i_dag": dt.date.fromisoformat(str(f["i_dag"])), "z": f["z"], "serier": {}}
            dt.datetime.strptime(ut["hentet"], TID)
            for t in TEMAER:
                m = f[f"tema_{t}"]
                if m.shape != (n, ANTALL):
                    return None
                ut["serier"][t] = _flytt(m, flytt)
    except (OSError, ValueError, KeyError):
        return None
    return ut


def _som_sett(s: dict | None) -> Sett | None:
    return None if s is None else Sett(s["hentet"], s["z"].astype(float), {t: dekod(m) for t, m in s["serier"].items()})


# ───────────────────────── The set being fetched ─────────────────────────

def _tom(mappe: Path) -> None:
    for f in mappe.glob("*"):
        f.unlink()


def _start_ny(mappe: Path, info: dict, n: int, bolker: int, gammel: dict | None) -> None:
    """Empty arrays on disk, with the old set's history where only the tail will be fetched. info.json is written last:
    without it nothing here is believed."""
    mappe.mkdir(parents=True, exist_ok=True)
    _tom(mappe)
    for t in TEMAER:
        m = np.lib.format.open_memmap(mappe / f"{t}.npy", "w+", "int16", (n, ANTALL))
        m[:] = MANGLER if gammel is None or not info["bare_halen"] or t == "rrl" else gammel["serier"][t]
        m.flush()
        np.save(mappe / f"{t}.ferdig.npy", np.zeros(bolker, bool))
    np.save(mappe / "z.npy", np.full(n, np.nan) if gammel is None else gammel["z"].astype(float))
    (mappe / "info.json").write_text(json.dumps(info), encoding="utf-8")


def _les_ny(mappe: Path, versjon: str, i_dag: dt.date, n: int, bolk: int) -> dict | None:
    """The info of a half-fetched set that can be gone on with: same cells, same day, same batches."""
    try:
        info = json.loads((mappe / "info.json").read_text(encoding="utf-8"))
        if (info["versjon"], info["i_dag"], info["n"], info["bolk"]) != (versjon, str(i_dag), n, bolk):
            return None
        dt.datetime.strptime(info["hentet"], TID)
        for t in TEMAER:
            if np.load(mappe / f"{t}.npy", mmap_mode="r").shape != (n, ANTALL) or len(np.load(mappe / f"{t}.ferdig.npy")) != -(-n // bolk):
                return None
    except (OSError, ValueError, KeyError, TypeError):
        return None
    return info


def _hent_bolker(nett: Nett, mappe: Path, gts: list[int], start: dt.date, til: dt.date, bare_halen: bool) -> tuple[int, int, str | None]:
    """Fetches the batches not yet on disk and saves each as it arrives. (done, total, why it stopped)."""
    i_dag = start + dt.timedelta(nve.TILBAKE)
    fra = {t: i_dag if t == "rrl" else i_dag - dt.timedelta(nve.NYTT) if bare_halen else start for t in TEMAER}
    ferdig = {t: np.load(mappe / f"{t}.ferdig.npy") for t in TEMAER}
    m = {t: np.load(mappe / f"{t}.npy", mmap_mode="r+") for t in TEMAER}
    z = np.load(mappe / "z.npy", mmap_mode="r+")
    antall = sum(len(f) for f in ferdig.values())
    jobber = [(t, i) for t in TEMAER for i in np.flatnonzero(~ferdig[t]).tolist()]
    stopp = threading.Event()                 # one batch failed: don't keep hammering a source that is failing

    def en(tema: str, i: int):
        if stopp.is_set():
            return tema, i, None
        try:
            return tema, i, nve._bolk(nett, tema, gts[i * nve.BOLK:(i + 1) * nve.BOLK], fra[tema], til, KILDE)
        except BaseException:
            stopp.set()
            raise

    grunn = None
    with ThreadPoolExecutor(6) as ex:
        for f in as_completed([ex.submit(en, t, i) for t, i in jobber]):
            try:
                tema, i, svar = f.result()
                if svar is None:
                    continue
                a = (fra[tema] - start).days
                rader = m[tema][i * nve.BOLK:(i + 1) * nve.BOLK]
                for k, c in enumerate(gts[i * nve.BOLK:(i + 1) * nve.BOLK]):
                    rader[k, a:] = MANGLER                      # the new answer wins, also where it says no data
                    if c in svar:                               # a sea cell is not in it
                        hoyde, verdier = svar[c]
                        rene, _ = sonde.rens_gts(verdier, tema)
                        rader[k, a:a + len(rene)] = kode(np.array(rene, dtype=float))
                        z[i * nve.BOLK + k] = float(hoyde)
                m[tema].flush()
                z.flush()
                ferdig[tema][i] = True                          # only after the data is on disk
                np.save(mappe / f"{tema}.ferdig.npy", ferdig[tema])
            except Feil as e:
                grunn = grunn or str(e)
    return int(sum(f.sum() for f in ferdig.values())), antall, grunn


# ───────────────────────── The source ─────────────────────────

def hent(nett: Nett, mappe: Path, celler: dict, i_dag: dt.date, na: dt.datetime, hent_ny: bool = True) -> tuple[Sett | None, str]:
    """(the newest complete set or None, one line saying what happened). A failing source doesn't raise."""
    mappe = mappe / "celler"
    ny = mappe / "ny"
    start = i_dag - dt.timedelta(nve.TILBAKE)
    versjon, gts = celler["versjon"], [int(c) for c in celler["gts"]]
    n = len(gts)
    gammel = _les_sett(mappe, versjon, n, start)
    brukt = "no complete set" if gammel is None else f"using the set of {gammel['hentet']}"
    if not hent_ny:
        return _som_sett(gammel), f"not fetched, NVE is not up to date; {brukt}"
    if gammel is not None and dt.timedelta(0) <= na - dt.datetime.strptime(gammel["hentet"], TID).replace(tzinfo=dt.timezone.utc) < ALDER:
        return _som_sett(gammel), f"not fetched, the set of {gammel['hentet']} is younger than {ALDER.total_seconds() / 3600} h"

    info = _les_ny(ny, versjon, i_dag, n, nve.BOLK)
    if info is None:
        info = {"versjon": versjon, "i_dag": str(i_dag), "n": n, "bolk": nve.BOLK, "hentet": na.strftime(TID),
                "bare_halen": gammel is not None and 0 <= (i_dag - gammel["i_dag"]).days <= nve.NYTT - 2}
        _start_ny(ny, info, n, -(-n // nve.BOLK), gammel)
    ferdig, antall, grunn = _hent_bolker(nett, ny, gts, start, i_dag + dt.timedelta(nve.FRAM), info["bare_halen"])
    if ferdig < antall:
        return _som_sett(gammel), f"{ferdig} of {antall} batches, goes on next run ({grunn}); {brukt}"

    serier = {t: np.load(ny / f"{t}.npy") for t in TEMAER}
    korte = [t for t in nve.BAERENDE if not (serier[t][:, nve.TILBAKE + 8:] != MANGLER).any()]
    if korte:
        _tom(ny)
        return _som_sett(gammel), f"{', '.join(korte)} do not reach today + 8; {brukt}"
    z = np.load(ny / "z.npy")
    tmp = mappe / "sett.ny.npz"
    np.savez_compressed(tmp, versjon=versjon, start=str(start), i_dag=str(i_dag), hentet=info["hentet"], z=z,
                        **{f"tema_{t}": serier[t] for t in TEMAER})
    tmp.replace(mappe / "sett.npz")
    _tom(ny)
    sett = Sett(info["hentet"], z, {t: dekod(m) for t, m in serier.items()})
    return sett, f"new complete set, {n} cells, {antall} batches{' (tail only)' if info['bare_halen'] else ''}"
