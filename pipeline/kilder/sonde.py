"""Source probe: can this machine fetch AND understand a sample from every source?

    python -m pipeline.kilder.sonde --ut sonde.json

Each source runs in its own process with a time limit, so one failure (or hang) never stops the rest.
The log and the result file hold status, seconds, bytes and verdicts, never raw answers: logs are public.
Exit code 1 if a critical source fails. HTTP 200 alone is never a pass.
The tolk_* functions are pure parsers, tested against the recorded answers in tests/fixtures/kilder/.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import random
import re
import struct
import subprocess
import sys
import tempfile
import threading
import time
import xml.etree.ElementTree as ET
import zlib
from concurrent.futures import ThreadPoolExecutor, as_completed
from contextlib import contextmanager
from pathlib import Path
from zoneinfo import ZoneInfo

import requests

UA = "snoboms (+https://github.com/MathiasUkkelberg/snoboms)"
ORIGIN = "https://mathiasukkelberg.github.io"
OSLO = ZoneInfo("Europe/Oslo")
UTC = dt.timezone.utc

# Looked up 2026-12-31: Kartverket stedsnavn (Trondheim, Oppdal, Snota), Wikidata Q271149 (Åreskutan). (lat, lon)
TRONDHEIM = (63.43048, 10.39506)
OPPDAL = (62.59431, 9.69121)
SNOTA = (62.85798, 9.09577)
ARESKUTAN = (63.43083, 13.09306)


class Feil(Exception):
    """A failure with a message that is safe to print (never part of an answer)."""


# ───────────────────────── Plumbing ─────────────────────────

class Http:
    """A polite client: identifying User-Agent, back-off on 429/5xx, byte and call counters."""

    RETRY = (429, 500, 502, 503, 504)

    def __init__(self, pause: float = 2.0):
        self.pause = pause
        self.calls = 0
        self.bytes = 0
        self._lock = threading.Lock()
        self._local = threading.local()

    def _session(self) -> requests.Session:
        if not hasattr(self._local, "s"):
            self._local.s = requests.Session()
            self._local.s.headers["User-Agent"] = UA
        return self._local.s

    def request(self, method: str, url: str, *, navn: str, tries: int = 3, timeout: float = 60, ikke_prov_igjen=None, **kw):
        """Returns any answer that is not worth retrying; the caller judges the status. Raises Feil when retries run out."""
        for k in range(tries):
            wait = self.pause * 2 ** k * random.uniform(0.75, 1.25)  # jitter: don't retry in step with others
            try:
                r = self._session().request(method, url, timeout=timeout, **kw)
            except requests.RequestException as e:
                grunn = type(e).__name__
            else:
                with self._lock:
                    self.calls += 1
                    self.bytes += len(r.content)
                if r.status_code not in self.RETRY or (ikke_prov_igjen and ikke_prov_igjen(r)):
                    return r
                grunn = f"HTTP {r.status_code}"
                if r.headers.get("Retry-After", "").isdigit():
                    wait = min(30, int(r.headers["Retry-After"]))
            if k + 1 < tries:
                time.sleep(wait)
        raise Feil(f"{navn}: {grunn} after {tries} attempts")

    def get(self, url: str, *, navn: str, **kw):
        r = self.request("GET", url, navn=navn, **kw)
        if r.status_code != 200:
            raise Feil(f"{navn}: HTTP {r.status_code}")
        return r

    def json(self, method: str, url: str, *, navn: str, **kw):
        r = self.request(method, url, navn=navn, **kw)
        if r.status_code != 200:
            raise Feil(f"{navn}: HTTP {r.status_code}")
        try:
            return r.json()
        except ValueError:
            raise Feil(f"{navn}: the answer is not JSON") from None


class Rapport:
    def __init__(self):
        self.sjekker: list[dict] = []
        self.fakta: dict = {}

    def sjekk(self, navn: str, ok, tekst: str = "", krevd: bool = True) -> bool:
        self.sjekker.append({"navn": navn, "ok": bool(ok), "krevd": krevd, "tekst": tekst})
        return bool(ok)

    @contextmanager
    def steg(self, navn: str, krevd: bool = True):
        """One check. An exception fails it and the source goes on."""
        melding: list[str] = []
        try:
            yield melding
        except Feil as e:
            self.sjekk(navn, False, str(e), krevd)
        except Exception as e:  # noqa: BLE001  never print str(e): it can quote the answer
            self.sjekk(navn, False, type(e).__name__, krevd)
        else:
            self.sjekk(navn, True, "; ".join(melding), krevd)

    @property
    def ok(self) -> bool:
        krevde = [s for s in self.sjekker if s["krevd"]]
        return bool(krevde) and all(s["ok"] for s in krevde)


def krev(betingelse, tekst: str) -> None:
    if not betingelse:
        raise Feil(tekst)


def iso(t: dt.datetime) -> str:
    return t.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def oslo_til_utc(tekst: str) -> dt.datetime:
    """Varsom times are Oslo wall time without a zone."""
    t = dt.datetime.fromisoformat(tekst)
    return (t if t.tzinfo else t.replace(tzinfo=OSLO)).astimezone(UTC)


def avstand_km(a: tuple[float, float], b: tuple[float, float]) -> float:
    return math.hypot((a[0] - b[0]) * 111.2, (a[1] - b[1]) * 111.2 * math.cos(math.radians(a[0])))


# ───────────────────────── NVE GridTimeSeries ─────────────────────────

GTS_URL = "https://gts.nve.no/api/AreaTimeSeries/ByCellIndexCsv"
GTS_CELLER = [1213199, 1283573]
# Units exactly as the API returns them ("Celcius" is NVE's spelling), and limits outside which a value is not believed.
GTS_TEMA = {
    "rr": ("mm", 0, 500), "rrl": ("mm", 0, 500), "tm": ("Celcius", -45, 30), "sd": ("cm", 0, 2000),
    "sdfsw": ("cm", 0, 300), "lwc": ("%", 0, 100), "age": ("Dager", 0, 254), "qsw": ("mm", 0, 254),
    "additionalSnowDepth": ("cm", -1000, 1000), "windSpeed10m24h06": ("m/s", 0, 75), "windDirection10m24h06": ("", 0, 360),
    "tm3h": ("Celcius", -45, 35), "rr3h": ("mm", 0, 200), "rrl3h": ("mm", 0, 200),
}
GTS_BYTE = {"lwc", "age", "qsw", "fsw", "fsw3d", "fsw7d"}


def er_sjocelle(status: int, tekst: str) -> bool:
    """One cell without data (sea) fails the whole batch with exactly this error. Nothing else may be split."""
    return status == 500 and "given key was not present" in tekst


def _gts_dato(tekst: str) -> dt.date:
    return dt.datetime.strptime(tekst, "%d.%m.%Y %H:%M").date()


def tolk_gts(svar: dict, tema: str, celler: list[int], fra: dt.date, til: dt.date) -> dict[int, tuple[int, list]]:
    """{cell: (cell altitude m, values)}. None = no data. Daily values are the 24 h ENDING 06 UTC on the label date:
    index i is fra + i days. 3-hourly series run from fra 00:00 to til 00:00, both included."""
    krev(svar.get("Theme") == tema, "answer is for another theme")
    enhet = svar.get("Unit")
    krev(enhet == GTS_TEMA[tema][0] or (tema.startswith("tm") and enhet == "Celsius"), f"{tema}: unexpected unit")
    krev(_gts_dato(svar["StartDate"]) == fra and _gts_dato(svar["EndDate"]) == til, f"{tema}: answer covers other dates than asked for")
    tretimer = tema.endswith("3h")
    krev(svar.get("TimeResolution") == (180 if tretimer else 1440), f"{tema}: unexpected time resolution")
    antall = (til - fra).days * 8 + 1 if tretimer else (til - fra).days + 1
    ingen = 255 if tema in GTS_BYTE else 65535
    krev(svar.get("NoDataValue") == ingen, f"{tema}: unexpected no-data value")
    ut = {}
    for s in svar["CellTimeSeries"]:
        krev(len(s["Data"]) == antall, f"{tema}: {len(s['Data'])} values, expected {antall}")
        ut[int(s["CellIndex"])] = (s["Altitude"], [None if v is None or v >= ingen else v for v in s["Data"]])
    krev(set(celler) <= set(ut), f"{tema}: {len(set(celler) - set(ut))} cells missing from the answer")
    return ut


def rens_gts(verdier: list, tema: str) -> tuple[list, int]:
    """Values outside the limits become None; also returns how many there were (NVE has sent -55.9 C)."""
    _, lav, hoy = GTS_TEMA[tema]
    ute = [v for v in verdier if v is not None and not lav <= v <= hoy]
    return [v if v is None or lav <= v <= hoy else None for v in verdier], len(ute)


def rekkevidde(verdier: list, fra: dt.date, tema: str = "rr") -> dt.date | None:
    """Label date of the last real value, not the length of the array."""
    sist = next((i for i in range(len(verdier) - 1, -1, -1) if verdier[i] is not None), None)
    if sist is None:
        return None
    return fra + dt.timedelta(hours=3 * sist) if tema.endswith("3h") else fra + dt.timedelta(days=sist)


def gts_blokk() -> list[int]:
    """2 000 inland cells (rows 1015-1054, cols 274-323: Trollheimen and Oppdal). index = row*1195 + col."""
    return [rad * 1195 + kol for rad in range(1015, 1055) for kol in range(274, 324)]


def gts_hent(http: Http, tema: str, celler: list[int], fra: dt.date, til: dt.date) -> dict:
    """Splits the batch only on the sea-cell error. Time-outs and other errors back off and then fail."""
    r = http.request("POST", GTS_URL, navn=f"NVE {tema}", timeout=120, ikke_prov_igjen=lambda r: er_sjocelle(r.status_code, r.text),
                     json={"Theme": tema, "StartDate": str(fra), "EndDate": str(til), "Format": "json",
                           "CellIndexCsv": ",".join(map(str, celler))})
    if er_sjocelle(r.status_code, r.text):
        if len(celler) == 1:
            return {}
        m = len(celler) // 2
        return gts_hent(http, tema, celler[:m], fra, til) | gts_hent(http, tema, celler[m:], fra, til)
    krev(r.status_code == 200, f"NVE {tema}: HTTP {r.status_code}")
    svar = r.json()
    med = {int(s["CellIndex"]) for s in svar.get("CellTimeSeries", [])}
    return tolk_gts(svar, tema, [c for c in celler if c in med], fra, til)


def kilde_nve(http: Http, rapport: Rapport) -> None:
    i_dag = dt.datetime.now(OSLO).date()
    fra, til = i_dag - dt.timedelta(3), i_dag + dt.timedelta(12)
    rapport.fakta["i_dag"] = str(i_dag)
    rekker: dict[str, str | None] = {}
    rapport.fakta["rekker_til"] = rekker
    for tema in GTS_TEMA:
        with rapport.steg(f"tema {tema}") as m:
            svar = gts_hent(http, tema, GTS_CELLER, fra, til)
            krev(set(svar) == set(GTS_CELLER), "a land cell came back without data")
            slutt, ute = [], 0
            for _, verdier in svar.values():
                rene, n = rens_gts(verdier, tema)
                ute += n
                slutt.append(rekkevidde(rene, fra, tema))
            krev(not ute, f"{ute} values outside the limits")
            sist = None if None in slutt else min(slutt)
            rekker[tema] = None if sist is None else str(sist)
            if tema in ("rr", "tm", "sd"):
                krev(sist is not None and sist >= i_dag + dt.timedelta(8), f"reaches only {sist}, needs today + 8")
            m.append(f"to {sist}")

    with rapport.steg("sea cell: batch is split and the land cell survives") as m:
        foer = http.calls
        svar = gts_hent(http, "sd", [GTS_CELLER[0], 0], fra, til)
        krev(list(svar) == [GTS_CELLER[0]], "expected exactly the land cell")
        krev(http.calls - foer >= 3, "the batch did not fail, so the split was not exercised")
        m.append(f"{http.calls - foer} calls")

    with rapport.steg("load: 2000 cells x rr tm sd x 10 days, 6 in parallel") as m:
        celler = gts_blokk()
        start, slutt_ = i_dag - dt.timedelta(1), i_dag + dt.timedelta(8)
        jobber = [(t, celler[i:i + 200]) for t in ("rr", "tm", "sd") for i in range(0, len(celler), 200)]
        foer_kall, foer_byte, t0 = http.calls, http.bytes, time.monotonic()
        fikk, ute = 0, 0
        with ThreadPoolExecutor(6) as ex:
            framtid = {ex.submit(gts_hent, http, t, c, start, slutt_): t for t, c in jobber}
            try:
                for f in as_completed(framtid):
                    for _, verdier in f.result().values():
                        fikk += 1
                        ute += rens_gts(verdier, framtid[f])[1]
            except BaseException:
                ex.shutdown(cancel_futures=True)  # don't keep hammering a source that is failing
                raise
        sek = round(time.monotonic() - t0, 1)
        rapport.fakta["last"] = {"sekunder": sek, "kall": http.calls - foer_kall, "byte": http.bytes - foer_byte,
                                 "celleserier": fikk, "verdier_utenfor_grenser": ute}
        krev(fikk == 3 * len(celler), f"{fikk} of {3 * len(celler)} cell series came back")
        m.append(f"{sek} s, {http.calls - foer_kall} calls, {ute} values outside limits")


# ───────────────────────── ECMWF open data ─────────────────────────

EC_S3 = "https://ecmwf-forecasts.s3.eu-central-1.amazonaws.com"
EC_DATA = "https://data.ecmwf.int/forecasts"
EC_NIVAA = ("925", "850", "700")
EC_FELT = [(p, n) for n in EC_NIVAA for p in ("u", "v", "t", "gh")] + [(p, None) for p in ("tcc", "lcc", "mcc", "sf", "tp", "2t")]
EC_LANG = 240          # a run that reaches this far covers today + 8
EC_GRENSER = {         # (param, level): accepted units, low, high
    **{("u", n): (("m s**-1",), -120, 120) for n in EC_NIVAA}, **{("v", n): (("m s**-1",), -120, 120) for n in EC_NIVAA},
    **{("t", n): (("K",), 200, 310) for n in EC_NIVAA},
    # Low limits leave room for a deep winter low (surface 950 hPa or less).
    ("gh", "925"): (("gpm",), 0, 1100), ("gh", "850"): (("gpm",), 700, 1900), ("gh", "700"): (("gpm",), 2100, 3400),
    ("tcc", None): (("(0 - 1)",), 0, 1), ("lcc", None): (("(0 - 1)",), 0, 1), ("mcc", None): (("(0 - 1)",), 0, 1),
    ("sf", None): (("m of water equivalent",), -0.001, 1), ("tp", None): (("m",), -0.001, 1), ("2t", None): (("K",), 220, 320),
}


def ec_navn(kjoring: dt.datetime, steg: int, strom: str, art: str = "fc") -> str:
    return f"{kjoring:%Y%m%d}/{kjoring:%H}z/ifs/0p25/{strom}/{kjoring:%Y%m%d%H}0000-{steg}h-{strom}-{art}"


def tolk_s3_liste(xml: str) -> set[int]:
    """Forecast steps that have both the index and the GRIB file."""
    rot = ET.fromstring(xml)
    noekler = [e.text for e in rot.iter() if e.tag.endswith("}Key") or e.tag == "Key"]
    par = {}
    for k in noekler:
        m = re.search(r"-(\d+)h-(?:oper|scda)-fc\.(index|grib2)$", k)
        if m:
            par.setdefault(int(m[1]), set()).add(m[2])
    return {s for s, f in par.items() if len(f) == 2}


def tolk_indeks(tekst: str) -> list[dict]:
    linjer = [json.loads(x) for x in tekst.splitlines() if x.strip()]
    krev(linjer and all("param" in j and "_offset" in j and "_length" in j for j in linjer), "not an ECMWF index")
    return linjer


def velg_felt(indeks: list[dict], felt: list[tuple]) -> dict[tuple, tuple[int, int]]:
    ut = {}
    for p, n in felt:
        j = next((j for j in indeks if j["param"] == p and (j.get("levelist") == n if n else j["levtype"] == "sfc")), None)
        krev(j, f"{p}{n or ''} is not in the index")
        ut[p, n] = (j["_offset"], j["_length"])
    return ut


def sjekk_grib(melding: bytes, felt: tuple, kjoring: dt.datetime, steg: int, punkt: tuple[float, float]) -> float:
    """Decodes one message and returns the value nearest `punkt`, after checking that it is the field we asked for."""
    import eccodes  # lazy: a missing library must only fail this source

    navn = f"{felt[0]}{felt[1] or ''}"
    krev(melding[:4] == b"GRIB" and melding[-4:] == b"7777", f"{navn}: truncated or not GRIB")
    h = eccodes.codes_new_from_message(melding)
    try:
        les = lambda k: eccodes.codes_get(h, k)  # noqa: E731
        krev(les("shortName") == felt[0] and (felt[1] is None or les("level") == int(felt[1])), f"{navn}: another field")
        krev(les("dataDate") == int(f"{kjoring:%Y%m%d}") and les("dataTime") == kjoring.hour * 100 and les("endStep") == steg,
             f"{navn}: another run or step")
        enheter, lav, hoy = EC_GRENSER[felt]
        krev(les("units") in enheter, f"{navn}: unexpected unit")
        verdi = eccodes.codes_grib_find_nearest(h, *punkt)[0].value
        krev(lav <= verdi <= hoy, f"{navn}: implausible value over Trondheim")
        return verdi
    finally:
        eccodes.codes_release(h)


def ec_kjoringer(http: Http, na: dt.datetime) -> tuple[tuple, tuple]:
    """(newest run with step 24, newest run that reaches EC_LANG), each as (run, stream, steps)."""
    syklus = na.astimezone(UTC).replace(hour=na.astimezone(UTC).hour // 6 * 6, minute=0, second=0, microsecond=0)
    nyeste = lang = None
    for k in range(9):
        kjoring = syklus - dt.timedelta(hours=6 * k)
        for strom in ("oper", "scda") if kjoring.hour in (6, 18) else ("oper",):
            r = http.get(f"{EC_S3}/", navn="ECMWF list", tries=6,
                         params={"list-type": "2", "prefix": f"{kjoring:%Y%m%d}/{kjoring:%H}z/ifs/0p25/{strom}/"})
            steg = tolk_s3_liste(r.text)
            if 24 in steg:
                nyeste = nyeste or (kjoring, strom, steg)
                if max(steg) >= EC_LANG:
                    lang = lang or (kjoring, strom, steg)
                break
        if lang:
            break
    krev(nyeste, "no run found in the last 48 hours")
    krev(lang, f"no run reaching {EC_LANG} h in the last 48 hours")
    return nyeste, lang


def ec_melding(http: Http, url: str, offset: int, lengde: int, navn: str) -> bytes:
    """One field by byte range. The bucket throttles, sometimes with short answers: check and retry."""
    for k in range(3):
        r = http.request("GET", url, navn=navn, tries=6, timeout=90, headers={"Range": f"bytes={offset}-{offset + lengde - 1}"})
        if r.status_code == 206 and len(r.content) == lengde and r.content[-4:] == b"7777":
            return r.content
        time.sleep(http.pause * (k + 1))
    raise Feil(f"{navn}: no complete message after 3 rounds")


def ec_meldinger(http: Http, url: str, steder: dict) -> dict:
    """A few in parallel (the bucket answers 503 SlowDown), then whatever failed once more, one at a time."""
    def hent(felt):
        try:
            return ec_melding(http, url, *steder[felt], f"{felt[0]}{felt[1] or ''}")
        except Feil:
            return None

    with ThreadPoolExecutor(3) as ex:
        ut = dict(zip(steder, ex.map(hent, steder)))
    for felt in [f for f, m in ut.items() if m is None]:
        ut[felt] = ec_melding(http, url, *steder[felt], f"{felt[0]}{felt[1] or ''}")
    return ut


def ec_ensemble(http: Http, kjoring: dt.datetime) -> tuple[dt.datetime, list[dict]]:
    """The ensemble files are published after the deterministic ones: fall back to the run 12 hours earlier."""
    for k in (kjoring, kjoring - dt.timedelta(hours=12)):
        r = http.request("GET", f"{EC_S3}/{ec_navn(k, 240, 'enfo', 'ep')}.index", navn="ECMWF enfo index", tries=6)
        if r.status_code != 404:
            krev(r.status_code == 200, f"ECMWF enfo index: HTTP {r.status_code}")
            return k, tolk_indeks(r.text)
    raise Feil("no ensemble statistics for the chosen run or the one before")


def ec_data_kjoring(http: Http, na: dt.datetime) -> tuple[dt.datetime, str]:
    """Newest long run found on data.ecmwf.int itself (no listing there, and it must not depend on S3)."""
    syklus = na.astimezone(UTC).replace(hour=na.astimezone(UTC).hour // 12 * 12, minute=0, second=0, microsecond=0)
    for i in range(5):
        kjoring = syklus - dt.timedelta(hours=12 * i)
        stamme = f"{EC_DATA}/{ec_navn(kjoring, EC_LANG, 'oper')}"
        r = http.request("GET", f"{stamme}.index", navn="data.ecmwf.int index", tries=5)
        if r.status_code == 200:
            return kjoring, "oper"
        krev(r.status_code == 404, f"data.ecmwf.int index: HTTP {r.status_code}")
    raise Feil(f"no run reaching {EC_LANG} h on data.ecmwf.int")


def kilde_ecmwf(http: Http, rapport: Rapport) -> None:
    na = dt.datetime.now(UTC)
    funnet = None
    with rapport.steg("newest run") as m:
        nyeste, funnet = ec_kjoringer(http, na)
        for navn, (kjoring, strom, steg) in (("nyeste", nyeste), ("nyeste_lang", funnet)):
            rapport.fakta[navn] = {"kjoring": iso(kjoring), "strom": strom, "maks_steg": max(steg),
                                   "alder_timer": round((na - kjoring).total_seconds() / 3600, 1)}
        krev(na - funnet[0] < dt.timedelta(hours=36), "the newest long run is more than 36 hours old")
        m.append(f"{nyeste[0]:%d %H}z to {max(nyeste[2])} h; long {funnet[0]:%d %H}z to {max(funnet[2])} h")
    if not funnet:
        return
    kjoring, strom, _ = funnet
    stamme = f"{EC_S3}/{ec_navn(kjoring, 24, strom)}"
    with rapport.steg("18 fields decode and are plausible over Trondheim") as m:
        indeks = tolk_indeks(http.get(f"{stamme}.index", navn="ECMWF index", tries=6).text)
        steder = velg_felt(indeks, EC_FELT)
        meldinger = ec_meldinger(http, f"{stamme}.grib2", steder)
        daarlige = []
        for felt, melding in meldinger.items():
            try:
                sjekk_grib(melding, felt, kjoring, 24, TRONDHEIM)
            except Feil as e:
                daarlige.append(str(e))
        krev(not daarlige, "; ".join(daarlige))
        m.append(f"step 24 of {kjoring:%d %H}z")
    with rapport.steg("enfo index has em and es") as m:
        brukt, ens = ec_ensemble(http, kjoring)
        rapport.fakta["ensemble_kjoring"] = iso(brukt)
        med = {a: sorted({j["param"] + j.get("levelist", "") for j in ens if j["type"] == a}) for a in ("em", "es")}
        rapport.fakta["ensemble"] = med
        krev(med["em"] and med["es"], "mean or spread missing")
        m.append(f"{brukt:%d %H}z, spread for " + " ".join(med["es"]))


def kilde_ecmwf_data(http: Http, rapport: Rapport) -> None:
    na = dt.datetime.now(UTC)
    with rapport.steg("same run on data.ecmwf.int") as m:
        kjoring, strom = ec_data_kjoring(http, na)
        stamme = f"{EC_DATA}/{ec_navn(kjoring, 24, strom)}"
        indeks = tolk_indeks(http.get(f"{stamme}.index", navn="data.ecmwf.int index", tries=5).text)
        felt = ("2t", None)
        melding = ec_melding(http, f"{stamme}.grib2", *velg_felt(indeks, [felt])[felt], "data.ecmwf.int 2t")
        sjekk_grib(melding, felt, kjoring, 24, TRONDHEIM)
        m.append(f"{kjoring:%d %H}z")


# ───────────────────────── MET Norway ─────────────────────────
# netCDF-C (4.10) ignores HTTP.USERAGENT and calls itself "oc4.x", so OPeNDAP slices are fetched with requests (our
# User-Agent, our back-off and time-out) as DAP2 binary and unpacked here.

THREDDS = "https://thredds.met.no/thredds"
METPP = "metpplatest/met_forecast_1_0km_nordic_latest.nc"
DAP_TYPER = {"Float32": (">f4", 4), "Float64": (">f8", 8), "Int32": (">i4", 4), "UInt32": (">u4", 4), "Int16": (">i4", 4), "UInt16": (">u4", 4)}


def tolk_dods(svar: bytes) -> dict:
    """DAP2 .dods: a text header describing the variables, then "Data:" and XDR values in that order."""
    import numpy as np

    hode, skille, data = svar.partition(b"\nData:\n")
    krev(skille and hode.lstrip().startswith(b"Dataset"), "not a DAP2 answer")
    ut, pos = {}, 0
    for typ, navn, dim in re.findall(r"(\w+) (\w+)((?:\[\w+ = \d+\])*);", hode.decode()):
        krev(typ in DAP_TYPER, f"unsupported DAP type for {navn}")
        fmt, br = DAP_TYPER[typ]
        form = [int(n) for n in re.findall(r"= (\d+)", dim)]
        antall = math.prod(form)
        if form:
            krev(pos + 8 <= len(data) and struct.unpack(">II", data[pos:pos + 8]) == (antall, antall), f"{navn}: wrong length")
            pos += 8
        krev(pos + antall * br <= len(data), f"{navn}: answer is cut short")
        verdier = np.frombuffer(data, fmt, antall, pos).reshape(form or ())
        pos += antall * br
        ut.setdefault(navn, verdier)
    krev(ut, "no variables in the answer")
    return ut


def tolk_lcc(das: str) -> str:
    """The grid's Lambert projection, from the file's own attributes."""
    def tall(n):
        m = re.search(rf"{n} ([-\d.eE+]+)", das)
        krev(m, f"projection attribute {n} missing")
        return float(m[1])
    lat1, lat0, lon0, r = (tall(n) for n in ("standard_parallel", "latitude_of_projection_origin",
                                             "longitude_of_central_meridian", "earth_radius"))
    return f"+proj=lcc +lat_0={lat0} +lon_0={lon0} +lat_1={lat1} +lat_2={lat1} +no_defs +R={r}"


def dap(http: Http, sti: str, uttrykk: str) -> dict:
    return tolk_dods(http.get(f"{THREDDS}/dodsC/{sti}.dods?{requests.utils.quote(uttrykk, safe=',')}", navn="THREDDS", timeout=90).content)


def dap_vindu(http: Http, sti: str, punkt: tuple[float, float], halv: int = 1) -> tuple[str, str]:
    """(y slice, x slice) as DAP index ranges around a point. Checks that the grid covers it."""
    import numpy as np
    from pyproj import Proj

    proj = Proj(tolk_lcc(http.get(f"{THREDDS}/dodsC/{sti}.das", navn="THREDDS attributes", timeout=90).text))
    akser = dap(http, sti, "x,y")
    px, py = proj(punkt[1], punkt[0])
    ut = []
    for akse, p in ((akser["y"], py), (akser["x"], px)):
        i = int(np.abs(akse - p).argmin())
        krev(abs(akse[i] - p) < 3000, "the grid does not cover the point")
        ut.append(f"[{i - halv}:{i + halv}]")
    return ut[0], ut[1]


def innenfor(verdier, lav: float, hoy: float, navn: str):
    import numpy as np

    ekte = verdier[verdier < 1e30]
    krev(ekte.size == verdier.size and np.isfinite(ekte).all(), f"{navn}: missing values")
    krev(ekte.min() >= lav and ekte.max() <= hoy, f"{navn}: implausible values")
    return ekte


def kilde_met(http: Http, rapport: Rapport) -> None:
    na = dt.datetime.now(UTC)
    with rapport.steg("metpplatest slice: temperature and wind") as m:
        y, x = dap_vindu(http, METPP, TRONDHEIM)
        tid = dap(http, METPP, "time,forecast_reference_time")
        n = tid["time"].size
        d = dap(http, METPP, ",".join(f"{v}[0:{n - 1}]{y}{x}" for v in ("air_temperature_2m", "wind_speed_10m")))
        krev(d["air_temperature_2m"].shape == (n, 3, 3), "another shape than asked for")
        innenfor(d["air_temperature_2m"], 220, 320, "temperature (K)")
        innenfor(d["wind_speed_10m"], 0, 80, "wind (m/s)")
        foerste, siste = (dt.datetime.fromtimestamp(float(tid["time"][i]), UTC) for i in (0, -1))
        utgitt = dt.datetime.fromtimestamp(float(tid["forecast_reference_time"]), UTC)
        krev(foerste <= na + dt.timedelta(hours=3) and siste >= na + dt.timedelta(hours=24), "the forecast does not cover the next day")
        rapport.fakta["metpp"] = {"utgitt": iso(utgitt), "til": iso(siste), "timer": n}
        m.append(f"{n} hours to {siste:%d %H}z")

    with rapport.steg("MEPS: newest run, wind on pressure levels") as m:
        katalog = http.get(f"{THREDDS}/catalog/mepslatest/catalog.xml", navn="THREDDS catalogue").text
        kjoringer = re.findall(r'urlPath="mepslatest/meps_det_2_5km_(\d{8}T\d{2})Z\.ncml"', katalog)
        krev(kjoringer, "no MEPS run in the catalogue")
        ny = max(kjoringer)
        sti = f"mepslatest/meps_det_2_5km_{ny}Z.ncml"
        alder = (na - dt.datetime.strptime(ny, "%Y%m%dT%H").replace(tzinfo=UTC)).total_seconds() / 3600
        krev(alder < 24, "the newest MEPS run is more than a day old")
        y, x = dap_vindu(http, sti, SNOTA)
        nivaaer = [float(p) for p in dap(http, sti, "pressure")["pressure"]]
        k = nivaaer.index(850.0)
        d = dap(http, sti, f"x_wind_pl[0:6:12][{k}]{y}{x},y_wind_pl[0:6:12][{k}]{y}{x}")
        innenfor(d["x_wind_pl"], -120, 120, "x wind")
        innenfor(d["y_wind_pl"], -120, 120, "y wind")
        rapport.fakta["meps"] = {"kjoring": ny + "Z", "alder_timer": round(alder, 1), "trykkflater": nivaaer}
        m.append(f"{ny}Z, 850 hPa")

    with rapport.steg("metpparchive: one file") as m:
        dag = na - dt.timedelta(1)
        katalog = http.get(f"{THREDDS}/catalog/metpparchive/{dag:%Y/%m/%d}/catalog.xml", navn="THREDDS archive catalogue").text
        filer = sorted(re.findall(r'urlPath="(metpparchive/[^"]+\.nc)"', katalog))
        krev(filer, "no archive file for yesterday")
        y, x = dap_vindu(http, filer[0], TRONDHEIM)
        d = dap(http, filer[0], f"air_temperature_2m[0]{y}{x}")
        innenfor(d["air_temperature_2m"], 220, 320, "temperature (K)")
        m.append(f"{dag:%Y-%m-%d}")


def tolk_punkt(svar: dict) -> dict:
    """Locationforecast compact: checks units, returns the first hour."""
    enheter = svar["properties"]["meta"]["units"]
    krev(enheter.get("air_temperature") == "celsius" and enheter.get("wind_speed") == "m/s", "unexpected units")
    serie = svar["properties"]["timeseries"]
    krev(len(serie) > 40, "too few time steps")
    d = serie[0]["data"]["instant"]["details"]
    krev(-50 <= d["air_temperature"] <= 40 and 0 <= d["wind_speed"] <= 80 and 0 <= d["cloud_area_fraction"] <= 100, "implausible values")
    return {"tid": serie[0]["time"], "temp": d["air_temperature"], "vind": d["wind_speed"], "steg": len(serie)}


def kilde_met_punkt(http: Http, rapport: Rapport) -> None:
    with rapport.steg("Locationforecast for one point") as m:
        svar = http.json("GET", "https://api.met.no/weatherapi/locationforecast/2.0/compact", navn="Locationforecast",
                         params={"lat": f"{SNOTA[0]:.4f}", "lon": f"{SNOTA[1]:.4f}"})
        m.append(f"{tolk_punkt(svar)['steg']} time steps")


# ───────────────────────── Varsom ─────────────────────────

VARSOM_URL = "https://api01.nve.no/hydrology/forecast/avalanche/v6.3.2/api/AvalancheWarningByRegion/Detail"


def tolk_varsom(svar: list, region: int, fra: dt.date, til: dt.date) -> list[dict]:
    """One entry per day. niva 0 = not assessed (NOT low): its PublishTime is invented, so publisert is None."""
    krev(isinstance(svar, list) and len(svar) == (til - fra).days + 1, "wrong number of days")
    ut = []
    for i, v in enumerate(svar):
        dato = fra + dt.timedelta(i)
        krev(v.get("RegionId") == region, "another region than asked for")
        krev(str(v.get("ValidFrom", ""))[:10] == str(dato), "days are missing, repeated or shifted")
        krev(v.get("DangerLevel") in ("0", "1", "2", "3", "4", "5"), "DangerLevel is not text 0-5")
        niva = int(v["DangerLevel"])
        krev(isinstance(v.get("IsTendency"), bool), "IsTendency missing")
        publisert = None
        if niva:
            krev(isinstance(v.get("MainText"), str) and v["MainText"].strip(), "MainText missing")
            publisert = oslo_til_utc(v["PublishTime"])
        else:
            krev("MainText" in v, "MainText missing")
        problemer = v.get("AvalancheProblems") or []
        for p in problemer:
            krev(re.fullmatch(r"[01]{8}", p.get("ValidExpositions") or ""), "ValidExpositions is not 8 characters")
            krev(all(isinstance(p.get(k), int) for k in ("ExposedHeight1", "ExposedHeight2", "ExposedHeightFill")), "heights missing")
            krev(0 <= p["ExposedHeightFill"] <= 4, "unknown height fill code")
        ut.append({"dato": dato, "niva": niva, "tendens": v["IsTendency"], "publisert": publisert, "problemer": len(problemer)})
    return ut


def kilde_varsom(http: Http, rapport: Rapport) -> None:
    i_dag = dt.datetime.now(OSLO).date()
    fra, til = i_dag - dt.timedelta(1), i_dag + dt.timedelta(2)
    nyeste = []
    for region in (3022, 3020):
        for spraak, nr in (("nb", 1), ("en", 2)):
            with rapport.steg(f"region {region} {spraak}, yesterday to +2") as m:
                svar = http.json("GET", f"{VARSOM_URL}/{region}/{nr}/{fra}/{til}", navn="Varsom")
                dager = tolk_varsom(svar, region, fra, til)
                nyeste += [d["publisert"] for d in dager if d["publisert"]]
                nivaaer = " ".join(f"{d['niva']}{'t' if d['tendens'] else ''}" for d in dager)
                rapport.fakta[f"{region}_{spraak}"] = nivaaer
                m.append(f"levels {nivaaer}")
    rapport.fakta["utgitt"] = iso(max(nyeste)) if nyeste else None


# ───────────────────────── Regobs ─────────────────────────

REGIONER = [3018, 3019, 3020, 3021, 3022, 3023, 3024, 3025, 3028, 3043]


def tolk_regobs(svar: list) -> list[dict]:
    """Only rating, surface, depth, height, time and position leave this function. No names, text or photos."""
    krev(isinstance(svar, list), "not a list")
    ut = []
    for o in svar:
        s = o.get("SnowSurfaceObservation")
        if not s:
            continue
        sted = o["ObsLocation"]
        tid = dt.datetime.fromisoformat(o["DtObsTime"])
        krev(isinstance(o["RegId"], int) and tid.tzinfo, "id or time zone missing")
        krev(55 <= sted["Latitude"] <= 72 and 3 <= sted["Longitude"] <= 32, "position outside Norway")
        fore = s.get("SkiConditionsTID")
        krev(fore in (None, 0, 10, 20, 30, 40, 50), "unknown ski conditions code")
        dybde = [s.get(k) for k in ("SnowDepth", "NewSnowDepth24")]
        krev(all(x is None or 0 <= x <= 20 for x in dybde), "depth is not in metres")
        ut.append({"id": o["RegId"], "tid": tid, "lat": sted["Latitude"], "lon": sted["Longitude"], "hoyde": sted.get("Height"),
                   "fore": fore // 10 if fore else None, "overflate": s.get("SnowSurfaceName") if s.get("SnowSurfaceTID") else None,
                   "snodybde_cm": None if dybde[0] is None else round(dybde[0] * 100),
                   "nysno24_cm": None if dybde[1] is None else round(dybde[1] * 100)})
    return ut


def regobs_soek(fra: dt.date, til: dt.date) -> dict:
    return {"LangKey": 1, "FromDtObsTime": f"{fra}T00:00:00", "ToDtObsTime": f"{til}T23:59:59", "SelectedGeoHazards": [10],
            "SelectedRegions": REGIONER, "SelectedRegistrationTypes": [{"Id": 22, "SubTypes": []}], "NumberOfRecords": 500,
            "Offset": 0, "OrderBy": "DtObsTime"}


def kilde_regobs(http: Http, rapport: Rapport) -> None:
    i_dag = dt.datetime.now(OSLO).date()
    with rapport.steg("14 days of snow surface observations") as m:
        svar = http.json("POST", "https://api.regobs.no/v5/Search", navn="Regobs", timeout=90,
                         json=regobs_soek(i_dag - dt.timedelta(13), i_dag))
        obs = tolk_regobs(svar)
        krev(obs, "no SnowSurfaceObservation")
        vurdert = sum(o["fore"] is not None for o in obs)
        rapport.fakta.update(antall=len(obs), med_foere=vurdert, nyeste=iso(max(o["tid"] for o in obs)))
        m.append(f"{len(obs)} observations, {vurdert} with a rating")


# ───────────────────────── One-off sources and tiles ─────────────────────────

def tolk_stedsnavn(svar: dict, navn: str, punkt: tuple[float, float]) -> float:
    """Distance in km from `punkt` to the closest mountain with this name. Names repeat (there are several Snota)."""
    avstander = [avstand_km(punkt, (n["representasjonspunkt"]["nord"], n["representasjonspunkt"]["øst"]))
                 for n in svar["navn"] if n.get("skrivemåte") == navn and n.get("navneobjekttype") == "Fjell"]
    krev(avstander, "no mountain with that name")
    return min(avstander)


def kilde_stedsnavn(http: Http, rapport: Rapport) -> None:
    with rapport.steg("Snota in the name register") as m:
        svar = http.json("GET", "https://ws.geonorge.no/stedsnavn/v1/navn", navn="stedsnavn",
                         params={"sok": "Snota", "utkoordsys": "4258"})
        km = tolk_stedsnavn(svar, "Snota", SNOTA)
        krev(km < 0.5, "found, but not where expected")
        m.append(f"{km:.2f} km from the expected point")


def kilde_dem(http: Http, rapport: Rapport) -> None:
    with rapport.steg("one Copernicus GLO-30 window") as m:
        os.environ.update(GDAL_DISABLE_READDIR_ON_OPEN="EMPTY_DIR", CPL_VSIL_CURL_ALLOWED_EXTENSIONS=".tif",
                          GDAL_HTTP_USERAGENT=UA, GDAL_HTTP_TIMEOUT="60", GDAL_HTTP_MAX_RETRY="3")
        import rasterio
        from rasterio.windows import from_bounds

        navn = f"Copernicus_DSM_COG_10_N{int(SNOTA[0]):02d}_00_E{int(SNOTA[1]):03d}_00_DEM"
        with rasterio.open(f"/vsicurl/https://copernicus-dem-30m.s3.amazonaws.com/{navn}/{navn}.tif") as s:
            v = s.read(1, window=from_bounds(SNOTA[1] - .01, SNOTA[0] - .005, SNOTA[1] + .01, SNOTA[0] + .005, s.transform))
        topp = float(v.max())
        krev(1300 < topp < 1800, "implausible height at Snota")
        m.append(f"highest point {topp:.0f} m")


def kilde_wcs(http: Http, rapport: Rapport) -> None:
    with rapport.steg("Kartverket WCS answers") as m:
        r = http.get("https://wcs.geonorge.no/skwms1/wcs.hoyde-dtm-nhm-25833", navn="WCS",
                     params={"service": "WCS", "version": "1.0.0", "request": "GetCapabilities"})
        rot = ET.fromstring(r.content)
        lag = [e for e in rot.iter() if e.tag.endswith("CoverageOfferingBrief")]
        krev(rot.tag.endswith("WCS_Capabilities") and lag, "not a WCS capabilities document with coverages")
        m.append(f"{len(lag)} coverages")


def kilde_osrm(http: Http, rapport: Rapport) -> None:
    with rapport.steg("driving time Trondheim - Oppdal") as m:
        a, b = TRONDHEIM, OPPDAL
        svar = http.json("GET", f"https://router.project-osrm.org/route/v1/driving/{a[1]},{a[0]};{b[1]},{b[0]}",
                         navn="OSRM", params={"overview": "false"})
        krev(svar.get("code") == "Ok", "no route")
        timer = svar["routes"][0]["duration"] / 3600
        krev(1 < timer < 3.5, "implausible driving time")
        m.append(f"{timer:.1f} h")


def kilde_wikidata(http: Http, rapport: Rapport) -> None:
    with rapport.steg("one Swedish peak (Åreskutan)") as m:
        sporring = 'SELECT ?c WHERE { ?p rdfs:label "Åreskutan"@sv ; wdt:P625 ?c } LIMIT 5'
        svar = http.json("GET", "https://query.wikidata.org/sparql", navn="Wikidata", params={"query": sporring, "format": "json"})
        km = []
        for b in svar["results"]["bindings"]:
            p = re.fullmatch(r"Point\(([-\d.]+) ([-\d.]+)\)", b["c"]["value"])
            if p:
                km.append(avstand_km(ARESKUTAN, (float(p[2]), float(p[1]))))
        krev(km and min(km) < 1, "no coordinate near the expected point")
        m.append(f"{min(km):.2f} km from the expected point")


def sjekk_png(data: bytes) -> tuple[int, int]:
    """(width, height), after checking every chunk's CRC and that the image data decompresses."""
    krev(data[:8] == b"\x89PNG\r\n\x1a\n", "not a PNG")
    pos, idat, stoerrelse, slutt = 8, b"", None, False
    while pos + 12 <= len(data) and not slutt:
        n = struct.unpack(">I", data[pos:pos + 4])[0]
        type_, innhold = data[pos + 4:pos + 8], data[pos + 8:pos + 8 + n]
        krev(pos + 12 + n <= len(data) and zlib.crc32(type_ + innhold) == struct.unpack(">I", data[pos + 8 + n:pos + 12 + n])[0],
             "PNG is cut short or damaged")
        if type_ == b"IHDR":
            stoerrelse = struct.unpack(">II", innhold[:8])
        idat += innhold if type_ == b"IDAT" else b""
        slutt = type_ == b"IEND"
        pos += 12 + n
    krev(stoerrelse and idat and slutt, "PNG has no image")
    zlib.decompress(idat)
    return stoerrelse


def flis(punkt: tuple[float, float], z: int) -> tuple[int, int]:
    """Web-mercator tile (x, y) that holds the point."""
    n = 2 ** z
    return int((punkt[1] + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(punkt[0]))) / math.pi) / 2 * n)


def _fliser(http: Http, rapport: Rapport, navn: str, mal: str) -> None:
    x, y = flis(SNOTA, 12)  # steep terrain, so the steepness layer has something to draw
    with rapport.steg(f"{navn}: PNG decodes and CORS allows our page") as m:
        r = http.get(mal.format(z=12, y=y, x=x), navn=navn, headers={"Origin": ORIGIN})
        bredde, hoyde = sjekk_png(r.content)
        krev(r.headers.get("Access-Control-Allow-Origin") in ("*", ORIGIN), "no Access-Control-Allow-Origin for our page")
        m.append(f"{bredde} x {hoyde}")


def kilde_fliser_kartverket(http: Http, rapport: Rapport) -> None:
    _fliser(http, rapport, "Kartverket topo", "https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png")


def kilde_fliser_nve(http: Http, rapport: Rapport) -> None:
    _fliser(http, rapport, "NVE steepness",
            "https://gis3.nve.no/arcgis/rest/services/wmts/Bratthet_med_utlop_2024/MapServer/tile/{z}/{y}/{x}")


# ───────────────────────── Running ─────────────────────────

KILDER = {  # id: (function, critical, time limit in seconds)
    "nve-gts": (kilde_nve, True, 600), "ecmwf": (kilde_ecmwf, True, 600), "varsom": (kilde_varsom, True, 180),
    "ecmwf-data": (kilde_ecmwf_data, False, 180), "met": (kilde_met, False, 300), "met-punkt": (kilde_met_punkt, False, 60),
    "regobs": (kilde_regobs, False, 200), "stedsnavn": (kilde_stedsnavn, False, 90), "dem": (kilde_dem, False, 150),
    "wcs": (kilde_wcs, False, 90), "osrm": (kilde_osrm, False, 90), "wikidata": (kilde_wikidata, False, 90),
    "fliser-kartverket": (kilde_fliser_kartverket, False, 90), "fliser-nve": (kilde_fliser_nve, False, 90),
}


def kjor_en(kilde: str) -> dict:
    """Runs one source in this process. Never raises."""
    funksjon, kritisk, _ = KILDER[kilde]
    http, rapport, t0 = Http(), Rapport(), time.monotonic()
    feil = None
    try:
        funksjon(http, rapport)
    except Exception as e:  # noqa: BLE001
        feil = str(e) if isinstance(e, Feil) else type(e).__name__
    ok = feil is None and rapport.ok
    if feil is None and not ok:
        feil = "; ".join(f"{s['navn']}: {s['tekst']}" for s in rapport.sjekker if s["krevd"] and not s["ok"]) or "no checks ran"
    return {"id": kilde, "kritisk": kritisk, "ok": ok, "sekunder": round(time.monotonic() - t0, 1), "kall": http.calls or None,
            "byte": http.bytes if http.calls else None, "feil": feil, "sjekker": rapport.sjekker, "fakta": rapport.fakta}


def mislykket(kilde: str, grunn: str, sekunder: float) -> dict:
    return {"id": kilde, "kritisk": KILDER[kilde][1], "ok": False, "sekunder": round(sekunder, 1), "kall": None, "byte": None,
            "feil": grunn, "sjekker": [], "fakta": {}}


def kjor_isolert(kilde: str, kommando: list[str] | None = None, grense: float | None = None) -> dict:
    """Runs one source in a child process that can be killed, whatever it is stuck in."""
    grense = grense or KILDER[kilde][2]
    t0 = time.monotonic()
    with tempfile.TemporaryDirectory() as mappe:
        ut = Path(mappe) / "svar.json"
        kommando = kommando or [sys.executable, "-m", "pipeline.kilder.sonde", "--barn", kilde]
        try:
            p = subprocess.run([*kommando, "--ut", str(ut)], cwd=Path(__file__).resolve().parents[2], timeout=grense,
                               capture_output=True)  # output is discarded: libraries may quote answers
        except subprocess.TimeoutExpired:
            return mislykket(kilde, f"time-out after {grense:.0f} s", time.monotonic() - t0)
        try:
            return json.loads(ut.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return mislykket(kilde, f"the process ended with code {p.returncode} and no result", time.monotonic() - t0)


def logg(r: dict) -> None:
    merke = "OK  " if r["ok"] else "FAIL"
    kb = "-" if r["byte"] is None else f"{r['byte'] / 1000:.0f} kB"
    print(f"{merke} {r['id']:18s}{'critical' if r['kritisk'] else '':9s}{r['sekunder']:7.1f} s  {kb:>10s}", flush=True)
    for s in r["sjekker"]:
        print(f"       {'ok  ' if s['ok'] else 'FAIL'} {s['navn']}{': ' + s['tekst'] if s['tekst'] else ''}", flush=True)
    if not r["sjekker"] and r["feil"]:
        print(f"       FAIL {r['feil']}", flush=True)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--ut", required=True, help="result file (JSON)")
    ap.add_argument("--kilde", action="append", choices=list(KILDER), help="only this source (repeatable)")
    ap.add_argument("--barn", choices=list(KILDER), help=argparse.SUPPRESS)
    a = ap.parse_args(argv)
    if a.barn:
        Path(a.ut).write_text(json.dumps(kjor_en(a.barn), ensure_ascii=False), encoding="utf-8")
        return 0
    start, t0 = dt.datetime.now(UTC), time.monotonic()
    resultater = []
    for kilde in a.kilde or KILDER:
        r = kjor_isolert(kilde)
        resultater.append(r)
        logg(r)
        feilet = [x["id"] for x in resultater if x["kritisk"] and not x["ok"]]
        Path(a.ut).write_text(json.dumps({  # written after every source, so a killed run still leaves a file
            "sonde": 1, "startet": iso(start), "sekunder": round(time.monotonic() - t0, 1),
            "github": os.environ.get("GITHUB_ACTIONS") == "true", "ok": not feilet and len(resultater) == len(a.kilde or KILDER),
            "kritiske_feil": feilet, "kilder": resultater}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{sum(r['ok'] for r in resultater)} of {len(resultater)} sources passed; critical failures: {', '.join(feilet) or 'none'}")
    return 1 if feilet else 0


if __name__ == "__main__":
    sys.exit(main())
