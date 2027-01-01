"""ECMWF open data (IFS 0.25 deg, CC BY 4.0): wind, cloud, temperature aloft and ensemble spread. Fetch, validate, cache, report.

- Only 00z and 12z `oper` runs with their `enfo-ep` file. 06z and 18z stop at 144 h. Later times are never mixed between
  runs; times before the chosen run started come from the newest earlier run (step 0, 6 or 9).
- Fields are cached per run, so most scheduled runs download nothing.
- Neighbouring messages of one file are fetched in one Range request (bolker). Each is still checked and decoded on its own.
- At most 3 requests at once (nett.py). On 503: wait 2-4-8-16 s, then switch between S3 and data.ecmwf.int.
- Fetch order, because the time budget (nett.py) can run out: required fields, then earlier days' wind (newest first; it
  sets the NVE/ECMWF ratio behind days 5-8), then 09 UTC (ski hours only), then, for ski days in the Vårføre season,
  temperature and cloud at 00 and 06 UTC (the night before). The status never hides a missing field: `feil`
  says how many, also when `ok`. `Vaer.mangler` says what was lost of what the archived record depends on (tapt).
- S3 answers 503 SlowDown for single old objects, sometimes for minutes, and only S3 keeps them. Earlier wind still missing
  at the end is asked for once more, with the full back-off, and what is missing after that is named in the log.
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
from pipeline.modell.modus import SESONG
from pipeline.modell.usikkerhet import naermest_50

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
NATTIMER = (0, 6)                        # UTC on the ski day: the night before, for Vårføre
HISTORIE = 7                             # days of earlier wind, for the NVE/ECMWF ratio
MAKS_STEG = 240
DATA_HAR = dt.timedelta(hours=48)        # data.ecmwf.int keeps a few days; its 404 says nothing about an older run
MANGLER = -32768
GAP = 300_000                            # bytes not asked for that are fetched along, to join two messages in one request
MAKS_RANGE = 8_000_000                   # bytes in one request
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

def bolker(deler: list[tuple[int, int, tuple]]) -> list[list[tuple[int, int, tuple]]]:
    """[(offset, length, key)] of one file -> one list per Range request: joined while the gap is at most GAP and the
    request at most MAKS_RANGE."""
    ut: list[list] = []
    for a, n, nokkel in sorted(deler):
        if ut:
            start, slutt = ut[-1][0][0], ut[-1][-1][0] + ut[-1][-1][1]
            if a - slutt <= GAP and a + n - start <= MAKS_RANGE:
                ut[-1].append((a, n, nokkel))
                continue
        ut.append([(a, n, nokkel)])
    return ut


class Klient:
    def __init__(self, nett: Nett, na: dt.datetime | None = None):
        self.nett = nett
        self.na = na or dt.datetime.now(UTC)
        self.vert = 0              # the host that answered last
        self.paa_rad = 0           # requests both hosts failed, in a row
        self.taalmodig = False     # back off on S3 also after data.ecmwf.int said 404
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
                forsok = 1 if ikke_funnet and not self.taalmodig else 5
                r = self.nett.hent("ecmwf", "GET", f"{VERTER[i]}/{sti}", forsok=forsok, pause=2.0, timeout=90, **kw)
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

    def plass(self, kjoring: dt.datetime, strom: str, steg: str, navn: str) -> tuple[int, int] | None:
        """(offset, length) of the message in its file. None = not published (no file, or the field is not in it)."""
        linjer = self.indeks(kjoring, strom, steg)
        j = None if linjer is None else i_indeks(linjer, strom, steg, navn)
        if j is None:
            return None
        a, n = j["_offset"], j["_length"]
        if not (isinstance(a, int) and isinstance(n, int) and a >= 0 and 0 < n <= MAKS_RANGE):
            raise Feil(f"{navn}: the index gives no usable position")
        return a, n

    def bolk(self, kjoring: dt.datetime, sti: str, deler: list) -> dict:
        """One Range request for neighbouring messages, [(offset, length, (step, name))] -> {(step, name): field}. What is
        broken is asked for again, 3 times in all. Returns what is good; raises Feil when nothing is."""
        ut: dict = {}
        igjen = deler
        for _ in range(3):
            a, b = igjen[0][0], igjen[-1][0] + igjen[-1][1]
            r = self.spor(sti, kjoring, headers={"Range": f"bytes={a}-{b - 1}"})
            if r.status == 404:
                return ut
            feil = Feil(f"{igjen[0][2][1]}: no complete message")
            if r.status == 206 and len(r.content) == b - a:      # the bucket sometimes sends short answers
                for o, n, (steg, navn) in igjen:
                    try:
                        ut[steg, navn] = dekod(r.content[o - a:o - a + n], kjoring, steg, navn)
                    except Feil as e:
                        feil = e
                igjen = [d for d in igjen if d[2] not in ut]
                if not igjen:
                    return ut
        if ut:
            return ut
        raise feil

    def felt(self, kjoring: dt.datetime, strom: str, steg: str, navn: str) -> np.ndarray | None:
        """One field. None = not published."""
        p = self.plass(kjoring, strom, steg, navn)
        if p is None:
            return None
        sti = f"{stamme(kjoring, strom, steg)}.grib2"
        return self.bolk(kjoring, sti, [(*p, (steg, navn))]).get((steg, navn))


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
    earlier days (historikk), then 09 UTC, then the nights of the ski days in SESONG."""
    krav, ekstra, natt = [], [], []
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
        for v in (utc_kl(d, h) for h in NATTIMER if d.month in SESONG):    # the wind fields have gh already
            r = kjoring if v >= kjoring else tolvte(v)
            natt.extend((r, "oper", str(timer(v, r)), n) for n in TT)
        steg = timer(utc_kl(d, 12), kjoring)
        krav += [(kjoring, "enfo", str(max(0, steg)), n) for n in ("es_t850", "es_ws850")]
        krav += [(kjoring, "enfo", f"{a}-{a + 24}", n) for a in vinduer(kjoring, d) for n in ("tpg5", "tpg10")]
    return list(dict.fromkeys(krav)), list(dict.fromkeys(historikk(kjoring, i_dag) + ekstra + natt))


def historikk(kjoring: dt.datetime, i_dag: dt.date) -> list:
    """The wind of the days before the run, newest first."""
    start = utc_kl(i_dag - dt.timedelta(HISTORIE), 6)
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


def tapt(lager: Lager | None, valgt: dt.datetime | None, i_dag: dt.date) -> list[str]:
    """ArkivDag.mangler, sorted. "vind:<date>": one of the four times of that label (the seven up to today) lacks a wind
    field. "krav": a required field is missing, or there is no run at all. Missing 09 UTC fields don't count: they
    change neither chance nor score."""
    ut = []
    for d in (i_dag - dt.timedelta(q) for q in range(7)):
        tider = [utc_kl(d - dt.timedelta(1), 6) + dt.timedelta(hours=6 * k) for k in range(4)]
        if valgt is None or _mangler(lager, [(r, "oper", str(timer(v, r)), n) for v in tider
                                             for r in [valgt if v >= valgt else tolvte(v)] for n in UVG]):
            ut.append(f"vind:{d}")
    if valgt is None or _mangler(lager, behov(valgt, i_dag)[0]):
        ut.append("krav")
    return sorted(ut)


def _hent_mange(klient: Klient, lager: Lager, felt: list, stopp_ved_feil: bool) -> int:
    """Fetches what is not cached: per file the index, then its Range requests, files in the order their first field
    comes in `felt`. Returns how many fields are still missing. nett.py lets 3 requests through at a time."""
    mangler = _mangler(lager, felt)
    filer: dict = {}        # (run, stream, step in the file name) -> [(step, name)]
    for r, strom, steg, navn in mangler:
        filer.setdefault((r, strom, steg if strom == "oper" else str(MAKS_STEG)), []).append((steg, navn))
    feil = threading.Event()

    def en(fil):
        (r, strom, filsteg), navnene = fil
        deler, ut = [], {}
        if klient.taalmodig:    # the index first: a throttled one must cost one back-off, not one for each of its fields
            try:
                klient.indeks(r, strom, navnene[0][0])
            except Feil:
                feil.set()
                return r, strom, ut
        for steg, navn in navnene:
            if stopp_ved_feil and feil.is_set():
                return r, strom, ut
            try:
                p = klient.plass(r, strom, steg, navn)
            except Feil:
                p = None
            if p is None:
                feil.set()
            else:
                deler.append((*p, (steg, navn)))

        def en_bolk(bolk):
            if stopp_ved_feil and feil.is_set():
                return {}
            try:
                v = klient.bolk(r, f"{stamme(r, strom, filsteg)}.grib2", bolk)
            except Feil:
                v = {}
            if len(v) < len(bolk):
                feil.set()
            return v

        for v in henter.map(en_bolk, bolker(deler)):    # one queue for all files: the ensemble file alone has dozens
            ut |= v
        return r, strom, ut

    hentet = 0
    with ThreadPoolExecutor(3) as henter, ThreadPoolExecutor(3) as ex:
        for r, strom, ut in ex.map(en, filer.items()):
            for (steg, navn), v in ut.items():
                lager.les(r)[strom, steg, navn] = v
                lager.endret.add(r)
                hentet += 1
    return len(mangler) - hentet


def _logg_borte(felt: list) -> None:
    """One line naming the missing fields per run and step: the only record of which they were."""
    grupper: dict = {}
    for r, _, steg, navn in felt:
        grupper.setdefault(f"{r:%d %H}z+{steg}", []).append(navn)
    if grupper:
        print("ecmwf missing: " + "; ".join(f"{k} {' '.join(v)}" for k, v in grupper.items()), flush=True)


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

    hull = None
    if valgt is not None:
        krav, ekstra = behov(valgt, i_dag)
        tidligere = set(historikk(valgt, i_dag))
        for del_ in ([f for f in ekstra if f in tidligere], [f for f in ekstra if f not in tidligere]):
            _hent_mange(klient, lager, del_, stopp_ved_feil=False)
        igjen = _mangler(lager, [f for f in ekstra if f in tidligere])
        if igjen and nett.igjen("ecmwf") > 0:      # last, so that it never takes time from the other fields
            klient.taalmodig = True
            _hent_mange(klient, lager, igjen, stopp_ved_feil=False)
        borte = _mangler(lager, ekstra)
        _logg_borte(borte)
        gamle_borte = sum(f in tidligere for f in borte)
        natt_borte = sum(n in TT and (r + dt.timedelta(hours=int(st))).hour in NATTIMER for r, _, st, n in borte)
        if borte:
            hull = (f"{len(borte)} of {len(ekstra)} optional fields missing ({gamle_borte} earlier wind, "
                    f"{len(borte) - gamle_borte - natt_borte} at 09 UTC" + (f", {natt_borte} at night" if natt_borte else "") + ")"
                    + (", time budget used up" if nett.igjen("ecmwf") <= 0 else ""))
    lager.lagre()       # also after a run that was not completed: the next one goes on from here
    tider = _samle(lager, valgt, na, i_dag)
    tider.mangler = tapt(lager, valgt, i_dag)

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
    start = utc_kl(i_dag - dt.timedelta(HISTORIE), 6)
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
        self.mangler = ["krav"]             # set by hent(); never [] for data nobody has checked
        self.enfo = enfo
        self.tider = sorted(felt)
        self.plass = {t: i for i, t in enumerate(self.tider)}
        tom = np.full(FORM, MANGLER, "<i2")
        self.kube = {n: np.stack([pakk_ut(felt[t].get(n, tom), n) for t in self.tider]) if self.tider else np.zeros((0, *FORM))
                     for n in (*UVG, *TT)}

    # Points come as numbers (one place) or arrays (n,) (all places, or a block of cells): one code path.
    # A series is then (times,) or (n, times), and a value per day (days,) or (n, days).

    @staticmethod
    def _vekter(lat, lon):
        """Bilinear corners (rows, columns: (..., 2, 2)), their weights, and which points lie inside the grid."""
        a, b = (LA[0] - np.asarray(lat, float)) / 0.25, (np.asarray(lon, float) - LO[0]) / 0.25
        inne = (a >= 0) & (a <= len(LA) - 1) & (b >= 0) & (b <= len(LO) - 1)
        a, b = np.where(inne, a, 0.0), np.where(inne, b, 0.0)
        r, c = np.minimum(a.astype(int), len(LA) - 2), np.minimum(b.astype(int), len(LO) - 2)
        w = np.stack([1 - (a - r), a - r], -1)[..., :, None] * np.stack([1 - (b - c), b - c], -1)[..., None, :]
        return (r[..., None, None] + np.array([[0, 0], [1, 1]]), c[..., None, None] + np.array([[0, 1], [0, 1]]), w), inne

    @staticmethod
    def _punkt(flater: np.ndarray, v) -> np.ndarray:
        """Bilinear, (leading axes of flater, points). A corner that does not count may be missing."""
        r, c, w = v
        x = np.where(w > 1e-9, flater[..., r, c], 0.0) * w
        return x[..., 0, 0] + x[..., 0, 1] + x[..., 1, 0] + x[..., 1, 1]     # this order, so one point and many agree to the bit

    def ved(self, lat, lon, z) -> dict[str, np.ndarray]:
        """At height z, per self.tider: u, v, temp (C), sky (%). Heights from each pressure level's own gh."""
        lat, lon, z = np.broadcast_arrays(*(np.asarray(x, float) for x in (lat, lon, z)))
        ut = {k: np.full((*lat.shape, len(self.tider)), np.nan) for k in ("u", "v", "temp", "sky")}
        if not self.tider:
            return ut
        v, inne = self._vekter(lat, lon)

        def punkt(navn):
            return np.moveaxis(self._punkt(self.kube[navn], v), 0, -1)      # times last

        gyldig, z = (inne & np.isfinite(z))[..., None], z[..., None]
        gh = [punkt(f"gh{p}") for p in NIVAA]
        for navn, kort, av in (("u", "u", 0.0), ("v", "v", 0.0), ("temp", "t", 273.15)):
            f = [punkt(f"{kort}{p}") for p in NIVAA]
            ok = gyldig & np.logical_and.reduce([np.isfinite(x) for x in (*gh, *f)])
            hoy = z >= gh[1]                                                # which of the two layers; flat outside both
            x0, x1 = np.where(hoy, gh[1], gh[0]), np.where(hoy, gh[2], gh[1])
            y0, y1 = np.where(hoy, f[1], f[0]), np.where(hoy, f[2], f[1])
            with np.errstate(invalid="ignore", divide="ignore"):
                verdi = (y1 - y0) / (x1 - x0) * (z - x0) + y0
            verdi = np.where(z >= gh[2], f[2], np.where(z <= gh[0], f[0], verdi))
            ut[navn] = np.where(ok, verdi - av, np.nan)
        ut["sky"] = np.where(gyldig, np.clip(punkt("tcc"), 0, 1) * 100, np.nan)
        return ut

    def doegn(self, serie: dict, datoer: list[str]) -> tuple[np.ndarray, np.ndarray]:
        """(mean, max) wind speed per label: the four times in [D-1 06, D 06) UTC."""
        fart = np.hypot(serie["u"], serie["v"])
        middel, maks = (np.full((*fart.shape[:-1], len(datoer)), np.nan) for _ in range(2))
        for q, d in enumerate(datoer):
            a = utc_kl(dt.date.fromisoformat(d) - dt.timedelta(1), 6)
            i = [self.plass.get(a + dt.timedelta(hours=6 * k)) for k in range(4)]
            if None not in i:
                fire = fart[..., i]
                ok = np.isfinite(fire).all(axis=-1)
                middel[..., q] = np.where(ok, fire.mean(axis=-1), np.nan)
                maks[..., q] = np.where(ok, fire.max(axis=-1), np.nan)
        return middel, maks

    def dagvaer(self, serie: dict, dager: list[str]) -> dict[str, np.ndarray]:
        """Ski hours: 12 UTC, averaged with 09 UTC where it exists. Real wind; direction it comes FROM, via u and v.
        For Vårføre: temp12 is 12 UTC alone, nattTemp the lowest and nattSky the mean of 00 and 06 UTC on the date (both
        times or NaN; only fetched for SESONG)."""
        fart = np.hypot(serie["u"], serie["v"])
        ut = {k: np.full((*fart.shape[:-1], len(dager)), np.nan)
              for k in ("temp", "vind", "vindFra", "sky", "nattTemp", "nattSky", "temp12")}
        for q, d in enumerate(dager):
            dato = dt.date.fromisoformat(d)
            natt = [self.plass.get(utc_kl(dato, h)) for h in NATTIMER]
            if None not in natt:
                ut["nattTemp"][..., q] = serie["temp"][..., natt].min(axis=-1)      # NaN if either is
                ut["nattSky"][..., q] = serie["sky"][..., natt].mean(axis=-1)
            tolv = self.plass.get(utc_kl(dato, 12))
            if tolv is None:
                continue
            ut["temp12"][..., q] = serie["temp"][..., tolv]
            ni = self.plass.get(utc_kl(dato, 9))

            def snitt(verdier, har_ni):
                return verdier[..., tolv] if ni is None else np.where(har_ni, (verdier[..., tolv] + verdier[..., ni]) / 2, verdier[..., tolv])

            for navn, verdier in (("temp", serie["temp"]), ("vind", fart), ("sky", serie["sky"])):
                ut[navn][..., q] = np.where(np.isfinite(verdier[..., tolv]), snitt(verdier, ni is not None and np.isfinite(verdier[..., ni])), np.nan)
            har = ni is not None and np.isfinite(fart[..., ni])
            fra = np.degrees(np.arctan2(-snitt(serie["u"], har), -snitt(serie["v"], har))) % 360
            ut["vindFra"][..., q] = np.where(np.isfinite(fart[..., tolv]), fra, np.nan)
        return ut

    def spredning(self, lat, lon, dager: list[str]) -> dict[str, np.ndarray]:
        """Ensemble spread of t850 (K) and ws850 (m/s) at 12 UTC, and the probability (%) of > 5 and > 10 mm in 24 h:
        of the two windows (vinduer) the value nearest 50 %, the one that disagrees most."""
        lat, lon = np.broadcast_arrays(np.asarray(lat, float), np.asarray(lon, float))
        ut = {k: np.full((*lat.shape, len(dager)), np.nan) for k in ("t850", "ws850", "tpg5", "tpg10")}
        if self.kjoring is None:
            return ut
        v, inne = self._vekter(lat, lon)

        def les(steg, navn):
            a = self.enfo.get((steg, navn))
            return np.full(lat.shape, np.nan) if a is None else np.where(inne, self._punkt(pakk_ut(a, navn), v), np.nan)

        for q, d in enumerate(dager):
            dato = dt.date.fromisoformat(d)
            steg = str(max(0, timer(utc_kl(dato, 12), self.kjoring)))
            ut["t850"][..., q], ut["ws850"][..., q] = les(steg, "es_t850"), les(steg, "es_ws850")
            for navn in ("tpg5", "tpg10"):
                ut[navn][..., q] = naermest_50(np.stack([les(f"{a}-{a + 24}", navn) for a in vinduer(self.kjoring, dato)], axis=-1))
        return ut
