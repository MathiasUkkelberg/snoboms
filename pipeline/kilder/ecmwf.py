"""ECMWF open data (IFS 0.25 deg, CC BY 4.0): wind, cloud, temperature aloft and ensemble spread. Fetch, validate, cache, report.

- Only 00z and 12z `oper` runs with their `enfo-ep` file. 06z and 18z stop at 144 h. Later times are never mixed between
  runs; times before the chosen run started come from the newest earlier run (step 0, 6 or 9).
- Fields are cached per run, so most scheduled runs download nothing.
- At most 3 requests at once (nett.py). On 503: wait 2-4-8-16 s, then switch between S3 and data.ecmwf.int.
- Fetch order, because the time budget (nett.py) can run out: required fields, then earlier days' wind (newest first; it
  sets the NVE/ECMWF ratio behind days 5-8), then 09 UTC (ski hours only). The status never hides a missing field: `feil`
  says how many, also when `ok`. `Vaer.komplett` is False when required or earlier-wind fields are missing.
- A label is NVE's: the 24 h ending 06 UTC on the date. Its wind is the four times 06, 12, 18 and 00 UTC inside it
  (half open). One of them missing = NaN, never a mean of the rest.
"""
from __future__ import annotations

import datetime as dt
import json
import threading
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

from pipeline.kilder.nett import Feil, Nett

UTC = dt.timezone.utc
S3 = "https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com"
DATA = "https://data.ecmwf.int/forecasts"
VERTER = (S3, DATA)
LA = np.arange(68.0, 59.9, -0.25)        # north to south
LO = np.arange(4.0, 17.01, 0.25)
FORM = (len(LA), len(LO))
NIVAA = ("925", "850", "700")
UVG = tuple(f"{p}{n}" for n in NIVAA for p in ("u", "v", "gh"))
TT = (*(f"t{n}" for n in NIVAA), "tcc")
SKITIMER = (9, 12)                       # UTC inside ski hours 10-15 Oslo time
HISTORIE = 7                             # days of earlier wind, for the NVE/ECMWF ratio
MAKS_STEG = 240
DATA_HAR = dt.timedelta(hours=48)        # data.ecmwf.int keeps a few days; its 404 says nothing about an older run
MANGLER = -32768
# name: (offset, scale) for the int16 cache, and (accepted units, low, high)
SKALA = {"u": (0, 100), "v": (0, 100), "gh": (0, 5), "t": (273.15, 100), "tcc": (0, 10000),
         "es_t": (0, 100), "es_ws": (0, 100), "tpg": (0, 100)}
GRENSER = {"u": (("m s**-1",), -120, 120), "v": (("m s**-1",), -120, 120), "t": (("K",), 190, 320),
           "gh": (("gpm",), 0, 3600), "tcc": (("(0 - 1)",), 0, 1), "es_t": (("K",), 0, 40),
           "es_ws": (("m s**-1",), 0, 80), "tpg": (("%",), 0, 100)}

_eccodes = threading.Lock()


def art(navn: str) -> str:
    """'u850' -> 'u', 'es_ws850' -> 'es_ws', 'tpg10' -> 'tpg'."""
    return navn.rstrip("0123456789")


def pakk(verdier: np.ndarray, navn: str) -> np.ndarray:
    off, skala = SKALA[art(navn)]
    q = np.round((verdier - off) * skala)
    return np.where(np.isfinite(q), np.clip(q, -32767, 32767), MANGLER).astype("<i2")


def pakk_ut(felt: np.ndarray, navn: str) -> np.ndarray:
    off, skala = SKALA[art(navn)]
    return np.where(felt == MANGLER, np.nan, felt / skala + off).astype("float64")


def stamme(kjoring: dt.datetime, strom: str, steg: str) -> str:
    hode = f"{kjoring:%Y%m%d}/{kjoring:%H}z/ifs/0p25/{strom}/{kjoring:%Y%m%d%H}0000-"
    return hode + (f"{steg}h-oper-fc" if strom == "oper" else f"{MAKS_STEG}h-enfo-ep")


def i_indeks(linjer: list[dict], strom: str, steg: str, navn: str) -> dict | None:
    """The index line for one field. The ensemble file holds mean, spread and probabilities for all steps."""
    a = art(navn)
    if strom == "oper":
        param, niva, typ = a, navn[len(a):] or None, "fc"
    elif a == "tpg":
        param, niva, typ = navn, None, "ep"
    else:
        param, niva, typ = a[3:], navn[len(a):], "es"
    for j in linjer:
        if (j.get("param") == param and j.get("type") == typ and str(j.get("step")) == steg
                and (j.get("levelist") == niva if niva else j.get("levtype") == "sfc")):
            return j
    return None


# ───────────────────────── Decode and validate ─────────────────────────

def dekod(melding: bytes, kjoring: dt.datetime, steg: str, navn: str) -> np.ndarray:
    """One message -> the region, packed to int16. "OPPT" is a recorded field (opptak.py), already on our grid."""
    if melding[-4:] != b"7777":
        raise Feil(f"{navn}: truncated message")
    if melding[:4] == b"OPPT":
        if len(melding) != 8 + 2 * FORM[0] * FORM[1]:
            raise Feil(f"{navn}: wrong size")
        return np.frombuffer(melding[4:-4], "<i2").reshape(FORM).copy()
    if melding[:4] != b"GRIB":
        raise Feil(f"{navn}: not GRIB")
    import eccodes  # lazy: a missing library must only fail this source

    a = art(navn)
    with _eccodes:
        h = eccodes.codes_new_from_message(melding)
        try:
            les = lambda k: eccodes.codes_get(h, k)  # noqa: E731
            if les("dataDate") != int(f"{kjoring:%Y%m%d}") or les("dataTime") != kjoring.hour * 100:
                raise Feil(f"{navn}: another run")
            if int(les("endStep")) != int(steg.split("-")[-1]) or ("-" in steg and int(les("startStep")) != int(steg.split("-")[0])):
                raise Feil(f"{navn}: another step")
            if a != "tpg":
                kort = a.removeprefix("es_")
                if les("shortName") != kort or (navn[len(a):] and les("level") != int(navn[len(a):])):
                    raise Feil(f"{navn}: another field")
            enheter, lav, hoy = GRENSER[a]
            if les("units") not in enheter:
                raise Feil(f"{navn}: unexpected unit")
            ni, nj, d = les("Ni"), les("Nj"), les("iDirectionIncrementInDegrees")
            la0, lo0 = les("latitudeOfFirstGridPointInDegrees"), les("longitudeOfFirstGridPointInDegrees")
            v = eccodes.codes_get_values(h)
            manglende = les("missingValue")
        finally:
            eccodes.codes_release(h)
    i = np.round(((LO - lo0) % 360) / d).astype(int)
    j = np.round((la0 - LA) / d).astype(int)
    if v.size != ni * nj or i.max() >= ni or j.min() < 0 or j.max() >= nj:
        raise Feil(f"{navn}: the grid does not cover the region")
    utsnitt = v.reshape(nj, ni)[np.ix_(j, i)]
    utsnitt = np.where(utsnitt == manglende, np.nan, utsnitt)
    ekte = utsnitt[np.isfinite(utsnitt)]
    if ekte.size != utsnitt.size or ekte.min() < lav - 0.01 or ekte.max() > hoy + 0.01:
        raise Feil(f"{navn}: missing or implausible values")
    return pakk(utsnitt, navn)


# ───────────────────────── Requests ─────────────────────────

class Klient:
    def __init__(self, nett: Nett, na: dt.datetime | None = None):
        self.nett = nett
        self.na = na or dt.datetime.now(UTC)
        self.vert = 0              # the host that answered last
        self.paa_rad = 0           # requests both hosts failed, in a row
        self.indekser: dict = {}
        self.laaser: dict = {}     # one per index, so three threads don't all fetch the same one

    def spor(self, sti: str, kjoring: dt.datetime, **kw):
        """200, 206 or 404 from one of the hosts. Raises Feil when neither gives a usable answer, and when S3 failed and
        only data.ecmwf.int says 404 about a run more than 48 hours old."""
        if self.paa_rad >= 3:
            raise Feil("gave up: the source does not answer")
        grunn, ikke_funnet = "no answer", None
        for i in (self.vert, 1 - self.vert):
            try:            # after a 404 the other host is only a second opinion: one try, no waiting
                r = self.nett.hent("ecmwf", "GET", f"{VERTER[i]}/{sti}", forsok=1 if ikke_funnet else 5, pause=2.0, timeout=90, **kw)
            except Feil as e:
                grunn = str(e)
                continue
            if r.status in (200, 206):
                self.vert, self.paa_rad = i, 0
                return r
            if r.status == 404:
                self.paa_rad = 0
                ikke_funnet = r
                if VERTER[i] == S3:     # S3 keeps old runs; data.ecmwf.int only a few days
                    return r
                self.vert = i           # it did answer: ask it first, so that S3 is not waited for again and again
                continue
            grunn = f"HTTP {r.status}"
        if ikke_funnet:             # from data.ecmwf.int; S3 failed, or it would have returned above
            if self.na - kjoring <= DATA_HAR:
                return ikke_funnet
            raise Feil(f"S3 failed for an old run: {grunn}")     # not a failure of both: paa_rad stays
        self.paa_rad += 1
        raise Feil(grunn)

    def indeks(self, kjoring: dt.datetime, strom: str, steg: str) -> list[dict] | None:
        """None = the file does not exist (yet)."""
        sti = stamme(kjoring, strom, steg)
        with self.laaser.setdefault(sti, threading.Lock()):
            if sti not in self.indekser:
                r = self.spor(f"{sti}.index", kjoring)
                if r.status == 404:
                    self.indekser[sti] = None
                else:
                    try:
                        linjer = [json.loads(x) for x in r.text.splitlines() if x.strip()]
                        assert linjer and all("param" in j and "_offset" in j and "_length" in j for j in linjer)
                    except (ValueError, TypeError, AssertionError):
                        raise Feil("not an ECMWF index") from None
                    self.indekser[sti] = linjer
            return self.indekser[sti]

    def felt(self, kjoring: dt.datetime, strom: str, steg: str, navn: str) -> np.ndarray | None:
        """None = not published (no file, or the field is not in it)."""
        linjer = self.indeks(kjoring, strom, steg)
        j = None if linjer is None else i_indeks(linjer, strom, steg, navn)
        if j is None:
            return None
        a, n = j["_offset"], j["_length"]
        sti = f"{stamme(kjoring, strom, steg)}.grib2"
        for k in range(3):
            r = self.spor(sti, kjoring, headers={"Range": f"bytes={a}-{a + n - 1}"})
            if r.status == 404:
                return None
            if r.status == 206 and len(r.content) == n:  # the bucket sometimes sends short answers
                try:
                    return dekod(r.content, kjoring, steg, navn)
                except Feil:
                    if k == 2:
                        raise
        raise Feil(f"{navn}: no complete message")


# ───────────────────────── Cache ─────────────────────────

class Lager:
    """One file per run: {(stream, step, name): int16 field}."""

    def __init__(self, mappe: Path):
        self.mappe = mappe
        self.kjoringer: dict[dt.datetime, dict] = {}
        self.endret: set = set()

    def fil(self, kjoring: dt.datetime) -> Path:
        return self.mappe / f"{kjoring:%Y%m%d%H}.npz"

    def les(self, kjoring: dt.datetime) -> dict:
        if kjoring not in self.kjoringer:
            felt = {}
            try:
                with np.load(self.fil(kjoring), allow_pickle=False) as z:
                    data = z["data"]
                    if data.shape[1:] == FORM:
                        felt = {tuple(str(n).split("|")): data[i] for i, n in enumerate(z["nokler"])}
            except (OSError, ValueError, KeyError):
                pass
            self.kjoringer[kjoring] = felt
        return self.kjoringer[kjoring]

    def lagre(self) -> None:
        self.mappe.mkdir(parents=True, exist_ok=True)
        for kjoring in sorted(self.endret):
            felt = self.kjoringer[kjoring]
            nokler = sorted(felt)
            ny = self.fil(kjoring).with_suffix(".ny.npz")
            np.savez_compressed(ny, nokler=np.array(["|".join(n) for n in nokler]), data=np.stack([felt[n] for n in nokler]))
            ny.replace(self.fil(kjoring))
        self.endret.clear()

    def alle(self) -> list[dt.datetime]:
        ut = []
        for f in self.mappe.glob("??????????.npz"):
            try:
                ut.append(dt.datetime.strptime(f.stem, "%Y%m%d%H").replace(tzinfo=UTC))
            except ValueError:
                pass
        return sorted(ut)


# ───────────────────────── What is needed ─────────────────────────

def tolvte(t: dt.datetime) -> dt.datetime:
    """The newest 00z or 12z at or before t."""
    return t.replace(hour=t.hour // 12 * 12, minute=0, second=0, microsecond=0)


def utc_kl(dato: dt.date, time_: int) -> dt.datetime:
    return dt.datetime(dato.year, dato.month, dato.day, time_, tzinfo=UTC)


def timer(a: dt.datetime, b: dt.datetime) -> int:
    return int((a - b).total_seconds() // 3600)


def siste_tid(i_dag: dt.date) -> dt.datetime:
    """The last time inside label today + 9: 00 UTC on day + 9."""
    return utc_kl(i_dag + dt.timedelta(9), 0)


def behov(kjoring: dt.datetime, i_dag: dt.date) -> tuple[list, list]:
    """(required, optional) fields as (run, stream, step, name), both in the order they are fetched. Optional ones are
    earlier days (historikk) and then 09 UTC."""
    krav, ekstra = [], []
    v = kjoring
    while v <= siste_tid(i_dag):
        krav += [(kjoring, "oper", str(timer(v, kjoring)), n) for n in UVG]
        v += dt.timedelta(hours=6)
    for d in (i_dag + dt.timedelta(q) for q in range(9)):
        for h in SKITIMER:
            v = utc_kl(d, h)
            r = kjoring if v >= kjoring else tolvte(v)
            steg = timer(v, r)
            if h == 9 and steg > 144:       # 3-hourly steps stop at 144 h
                continue
            navn = TT + UVG
            (krav if h == 12 and r == kjoring else ekstra).extend((r, "oper", str(steg), n) for n in navn)
        steg = timer(utc_kl(d, 12), kjoring)
        krav += [(kjoring, "enfo", str(max(0, steg)), n) for n in ("es_t850", "es_ws850")]
        krav += [(kjoring, "enfo", f"{a}-{a + 24}", n) for a in vinduer(kjoring, d) for n in ("tpg5", "tpg10")]
    return list(dict.fromkeys(krav)), list(dict.fromkeys(historikk(kjoring, i_dag) + ekstra))


def historikk(kjoring: dt.datetime, i_dag: dt.date) -> list:
    """The wind of the days before the run, newest first."""
    start = utc_kl(i_dag - dt.timedelta(HISTORIE), 0)
    v, ut = kjoring - dt.timedelta(hours=6), []
    while v >= start:
        ut += [(tolvte(v), "oper", str(timer(v, tolvte(v))), n) for n in UVG]
        v -= dt.timedelta(hours=6)
    return ut


def vinduer(kjoring: dt.datetime, dato: dt.date) -> list[int]:
    """Start steps of the 24 h precipitation windows used for ski day `dato`.

    Label D is D-1 06 to D 06 UTC, but the probabilities come as 24 h windows every 12 h from the run start, so they are
    6 h off. The two that overlap most (18 h each) start at D-1 00 and D-1 12. A window that began before the run does
    not exist; then the run's earliest window stands in, so day 0 is never without a class."""
    start = [timer(utc_kl(dato - dt.timedelta(1), h), kjoring) for h in (0, 12)]
    return [a for a in start if 0 <= a <= MAKS_STEG - 24] or [0]


def _mangler(lager: Lager, felt: list) -> list:
    return [f for f in felt if (f[1], f[2], f[3]) not in lager.les(f[0])]


def _hent_mange(klient: Klient, lager: Lager, felt: list, stopp_ved_feil: bool) -> int:
    """Fetches what is not cached, 3 at a time. Returns how many are still missing."""
    mangler = _mangler(lager, felt)
    feil = threading.Event()

    def en(f):
        if stopp_ved_feil and feil.is_set():
            return f, None
        try:
            v = klient.felt(*f)
        except Feil:
            v = None
        if v is None:
            feil.set()
        return f, v

    igjen = 0
    with ThreadPoolExecutor(3) as ex:
        for (r, strom, steg, navn), v in ex.map(en, mangler):
            if v is None:
                igjen += 1
            else:
                lager.les(r)[strom, steg, navn] = v
                lager.endret.add(r)
    return igjen


# ───────────────────────── The source ─────────────────────────

def hent(nett: Nett, mappe: Path, na: dt.datetime, i_dag: dt.date) -> tuple["Vaer", dict]:
    """Never raises for a failing source: returns what the cache holds, and says so in the status."""
    mappe = mappe / "ecmwf"
    klient = Klient(nett, na)
    lager = Lager(mappe)
    stempelfil = mappe / "stempel.json"
    try:
        stempel = json.loads(stempelfil.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        stempel = {}

    valgt, feil = None, None
    uviss = False                   # a newer run could not be checked or fetched
    sett_nyere = False              # a newer run exists but could not be fetched
    siste = siste_tid(i_dag)
    for k in range(5):
        kj = tolvte(na) - dt.timedelta(hours=12 * k)
        if timer(siste, kj) > MAKS_STEG:
            break
        krav, _ = behov(kj, i_dag)
        ligger = all((s, st, n) in lager.les(r) for r, s, st, n in krav)
        try:                        # always asked live, also for a cached run
            finnes = klient.indeks(kj, "oper", str(timer(siste, kj))) is not None and klient.indeks(kj, "enfo", "0") is not None
        except Feil as e:
            feil, uviss = str(e), True
            if ligger:
                valgt = kj
                break
            continue
        if not finnes:
            continue
        mangler = _hent_mange(klient, lager, krav, stopp_ved_feil=True)
        if mangler:
            feil, uviss = f"{mangler} fields of the {kj:%d %H}z run could not be fetched", True
            sett_nyere = True
            continue
        valgt = kj
        break
    fersk = valgt is not None and not uviss and na - valgt <= dt.timedelta(hours=24)

    hel = valgt is not None         # every required field of it is here
    if valgt is None:               # a cached run: the newest that was once verified, else whatever there is
        gamle = [r for r in lager.alle() if r <= na and na - r <= dt.timedelta(hours=72)
                 and any(st.isdigit() and int(st) > 12 for _, st, _ in lager.les(r))]
        kjente = [r for r in gamle if f"{r:%Y%m%d%H}" in stempel]
        valgt = (kjente or gamle)[-1] if gamle else None
        feil = feil or "no complete run reaches today + 9"
    elif not fersk and not uviss:
        feil = "the newest complete run is more than 24 hours old"

    komplett, hull = False, None
    if valgt is not None:
        krav, ekstra = behov(valgt, i_dag)
        _hent_mange(klient, lager, ekstra, stopp_ved_feil=False)
        tidligere = set(historikk(valgt, i_dag))
        borte = _mangler(lager, ekstra)
        gamle_borte = sum(f in tidligere for f in borte)
        komplett = not gamle_borte and not _mangler(lager, krav)
        if borte:
            hull = (f"{len(borte)} of {len(ekstra)} optional fields missing ({gamle_borte} earlier wind, "
                    f"{len(borte) - gamle_borte} at 09 UTC)" + (", time budget used up" if nett.igjen("ecmwf") <= 0 else ""))
    lager.lagre()       # also after a run that was not completed: the next one goes on from here
    tider = _samle(lager, valgt, na, i_dag)
    tider.komplett = komplett

    hentet = None
    if valgt is not None:
        nokkel = f"{valgt:%Y%m%d%H}"
        na_tekst = na.strftime("%Y-%m-%dT%H:%M:%SZ")
        if fersk:
            stempel[nokkel] = na_tekst
        elif hel and sett_nyere and nokkel not in stempel:
            # Never fetched before, and a newer run can't be read. It was the newest at least until the next run started:
            # a fixed time, so old data keeps ageing however many newer runs fail after it.
            stempel[nokkel] = (valgt + dt.timedelta(hours=12)).strftime("%Y-%m-%dT%H:%M:%SZ")
        hentet = stempel.get(nokkel)
    mappe.mkdir(parents=True, exist_ok=True)
    grense = f"{na - dt.timedelta(days=9):%Y%m%d%H}"
    stempelfil.write_text(json.dumps({k: v for k, v in sorted(stempel.items()) if k >= grense}), encoding="utf-8")
    for r in lager.alle():
        if r < na - dt.timedelta(days=9):
            lager.fil(r).unlink(missing_ok=True)

    status = {"id": "ecmwf", "ok": fersk, "hentet": hentet,
              "utgitt": None if valgt is None else valgt.strftime("%Y-%m-%dT%H:%M:%SZ"),
              "feil": "; ".join(x for x in (None if fersk else feil, hull) if x) or None}
    return tider, status


def _samle(lager: Lager, valgt: dt.datetime | None, na: dt.datetime, i_dag: dt.date) -> "Vaer":
    """One source per valid time: the chosen run from its start on, the newest earlier run before it."""
    start = utc_kl(i_dag - dt.timedelta(HISTORIE), 0)
    grense = valgt if valgt is not None else start  # no run at all: nothing
    felt: dict = {}
    if valgt is not None:
        v = start
        while v <= siste_tid(i_dag):
            if v.hour % 6 == 0 or (v.hour == 9 and v.date() >= i_dag):
                r = grense if v >= grense else tolvte(v)
                steg = str(timer(v, r))
                for (strom, st, navn), a in lager.les(r).items():
                    if strom == "oper" and st == steg:
                        felt.setdefault(v, {})[navn] = a
            v += dt.timedelta(hours=3)
    enfo = {(st, navn): a for (strom, st, navn), a in (lager.les(valgt).items() if valgt else ()) if strom == "enfo"}
    return Vaer(valgt, felt, enfo)


# ───────────────────────── Values at a place ─────────────────────────

class Vaer:
    def __init__(self, kjoring: dt.datetime | None, felt: dict, enfo: dict):
        self.kjoring = kjoring
        self.komplett = False               # set by hent()
        self.enfo = enfo
        self.tider = sorted(felt)
        self.plass = {t: i for i, t in enumerate(self.tider)}
        tom = np.full(FORM, MANGLER, "<i2")
        self.kube = {n: np.stack([pakk_ut(felt[t].get(n, tom), n) for t in self.tider]) if self.tider else np.zeros((0, *FORM))
                     for n in (*UVG, *TT)}

    @staticmethod
    def _vekter(lat: float, lon: float):
        a, b = (LA[0] - lat) / 0.25, (lon - LO[0]) / 0.25
        if not (0 <= a <= len(LA) - 1 and 0 <= b <= len(LO) - 1):
            return None
        r, c = min(int(a), len(LA) - 2), min(int(b), len(LO) - 2)
        return r, c, np.outer([1 - (a - r), a - r], [1 - (b - c), b - c])

    @staticmethod
    def _punkt(flater: np.ndarray, v) -> np.ndarray:
        """Bilinear, over any leading axes. A corner that does not count may be missing."""
        r, c, w = v
        ruter = flater[..., r:r + 2, c:c + 2]
        return np.where(w > 1e-9, ruter, 0.0).__mul__(w).sum(axis=(-2, -1))

    def ved(self, lat: float, lon: float, z: float) -> dict[str, np.ndarray]:
        """At height z, per self.tider: u, v, temp (C), sky (%). Heights from each pressure level's own gh."""
        n = len(self.tider)
        ut = {k: np.full(n, np.nan) for k in ("u", "v", "temp", "sky")}
        v = self._vekter(lat, lon)
        if v is None or not n or not np.isfinite(z):
            return ut
        gh = np.stack([self._punkt(self.kube[f"gh{p}"], v) for p in NIVAA])
        for navn, kort, av in (("u", "u", 0.0), ("v", "v", 0.0), ("temp", "t", 273.15)):
            verdier = np.stack([self._punkt(self.kube[f"{kort}{p}"], v) for p in NIVAA])
            ok = np.isfinite(gh).all(axis=0) & np.isfinite(verdier).all(axis=0)
            for i in np.flatnonzero(ok):
                ut[navn][i] = np.interp(z, gh[:, i], verdier[:, i]) - av
        ut["sky"] = np.clip(self._punkt(self.kube["tcc"], v), 0, 1) * 100
        return ut

    def doegn(self, serie: dict, datoer: list[str]) -> tuple[np.ndarray, np.ndarray]:
        """(mean, max) wind speed per label: the four times in [D-1 06, D 06) UTC."""
        fart = np.hypot(serie["u"], serie["v"])
        middel, maks = np.full(len(datoer), np.nan), np.full(len(datoer), np.nan)
        for q, d in enumerate(datoer):
            a = utc_kl(dt.date.fromisoformat(d) - dt.timedelta(1), 6)
            i = [self.plass.get(a + dt.timedelta(hours=6 * k)) for k in range(4)]
            if None not in i and np.isfinite(fart[i]).all():
                middel[q], maks[q] = fart[i].mean(), fart[i].max()
        return middel, maks

    def dagvaer(self, serie: dict, dager: list[str]) -> dict[str, np.ndarray]:
        """Ski hours: 12 UTC, averaged with 09 UTC where it exists. Real wind; direction it comes FROM, via u and v."""
        ut = {k: np.full(len(dager), np.nan) for k in ("temp", "vind", "vindFra", "sky")}
        fart = np.hypot(serie["u"], serie["v"])
        for q, d in enumerate(dager):
            dato = dt.date.fromisoformat(d)
            tolv = self.plass.get(utc_kl(dato, 12))
            if tolv is None:
                continue
            ni = self.plass.get(utc_kl(dato, 9))
            for navn, verdier in (("temp", serie["temp"]), ("vind", fart), ("sky", serie["sky"])):
                if np.isfinite(verdier[tolv]):
                    i = [tolv] + ([ni] if ni is not None and np.isfinite(verdier[ni]) else [])
                    ut[navn][q] = verdier[i].mean()
            if np.isfinite(fart[tolv]):
                i = [tolv] + ([ni] if ni is not None and np.isfinite(fart[ni]) else [])
                ut["vindFra"][q] = np.degrees(np.arctan2(-serie["u"][i].mean(), -serie["v"][i].mean())) % 360
        return ut

    def spredning(self, lat: float, lon: float, dager: list[str]) -> dict[str, np.ndarray]:
        """Ensemble spread of t850 (K) and ws850 (m/s) at 12 UTC, and the probability (%) of > 5 and > 10 mm in 24 h:
        of the two windows (vinduer) the value nearest 50 %, the one that disagrees most."""
        ut = {k: np.full(len(dager), np.nan) for k in ("t850", "ws850", "tpg5", "tpg10")}
        v = self._vekter(lat, lon)
        if v is None or self.kjoring is None:
            return ut

        def les(steg, navn):
            a = self.enfo.get((steg, navn))
            return np.nan if a is None else float(self._punkt(pakk_ut(a, navn), v))

        for q, d in enumerate(dager):
            dato = dt.date.fromisoformat(d)
            steg = str(max(0, timer(utc_kl(dato, 12), self.kjoring)))
            ut["t850"][q], ut["ws850"][q] = les(steg, "es_t850"), les(steg, "es_ws850")
            for navn in ("tpg5", "tpg10"):
                p = [les(f"{a}-{a + 24}", navn) for a in vinduer(self.kjoring, dato)]
                p = [x for x in p if np.isfinite(x)]
                if p:
                    ut[navn][q] = min(p, key=lambda x: abs(x - 50))
        return ut
