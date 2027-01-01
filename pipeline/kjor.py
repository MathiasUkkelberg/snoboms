"""The pipeline: sources -> model -> the site's data files -> the archive.

    python -m pipeline.kjor --ut data                          live
    python -m pipeline.kjor --ut data --opptak tests/fixtures/pipeline --na 2026-12-31T15:45:00Z     offline, fixed clock

The sources are fetched at the same time, one thread each, and one that fails, in whatever way, never stops another.
A dead source never stops a run: its last good answer is used and meta.json says how old it is. The run stops with
exit code 1, and leaves --ut untouched, only when NVE has no usable data at all or the ranking table is broken.

The snow profiles (profil/<id>.json) and the areas (omrader.json) can't stop anything either: a crash prints a line and
leaves out the file(s).

The terrain cells (data-static/celler.npz) come after the places and can't stop anything: whatever goes wrong with them
prints a line and leaves out celler.json and celler/. --cellefrist <seconds> is their NVE budget (default 330).

"Treffer vi?" (treff.json) also reads earlier archive files, from the folder in the environment variable SNOBOMS_LES_ARKIV
(a read-only copy of branch arkiv, never the folder this run writes to; an offline run defaults to <opptak>/arkiv). Without
it, or if anything about the real hits fails, the file holds the back-test alone.

A day's archive file is never rewritten. It needs up-to-date NVE data, and before 15:00 Oslo time also complete ECMWF data;
from 15:00 it is written with what there is, so that an ECMWF outage can't lose the day.

Options for tests and the drill: --brudd nve-gts=500 (or SNOBOMS_BRUDD="nve-gts=500,varsom=tom"; kinds 500,
tidsavbrudd, soppel, tom), --cache <dir>, --arkiv <dir>, --steder <dir>. An offline run uses a temporary cache and
writes no archive unless those are given.
"""
from __future__ import annotations

import argparse
import datetime as dt
import importlib
import inspect
import json
import os
import shutil
import sys
import tempfile
import time
import traceback
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np

from pipeline import arkiv
from pipeline import modell as m
from pipeline.kilder import ecmwf, nve, nve_celler, regobs, varsom
from pipeline.kilder.nett import Nett

ROT = Path(__file__).resolve().parents[1]
CACHE = ROT / ".cache" / "kilder"
ARKIV = ROT / ".arkiv"
OSLO, UTC = ZoneInfo("Europe/Oslo"), dt.timezone.utc
KONTRAKT = 1
SISTE_SJANSE = 15        # Oslo hour from which the archive is written whatever ECMWF data is lost
# The fields of the contract (contracts.ts). Anything else in the place files, `merknad` first of all, stays out.
FAKTA = ("id", "navn", "type", "omrade", "land", "lat", "lon", "status", "parkering", "omtale", "anlegg", "vinterstengt",
         "hensyn", "stengt", "kilder", "kontrollert")
TERRENG = ("topp", "skiHoyde", "heng", "kjoretid", "varsomRegion")
TERRENG_VALGFRI = ("ferje", "skog")      # passed on when the row has them
SVERIGE = 9001                           # contracts.ts: the "region" of Sweden (cells and areas), which has no Varsom warning
SVERIGE_NAVN = "Sverige"
CELLE_MANGLER, CELLE_VENT = 127, 128     # contracts.ts


class Stopp(Exception):
    """This run must not be published."""


# ───────────────────────── Places ─────────────────────────

def les_steder(mappe: Path) -> tuple[list[dict], list[str]]:
    """Every place that isn't `avvist` and has a terrain row, merged on id, plus what was left out and why."""
    fakta = json.loads((mappe / "steder.json").read_text(encoding="utf-8"))
    terreng = {t["id"]: t for t in json.loads((mappe / "steder-terreng.json").read_text(encoding="utf-8"))}
    if len({f["id"] for f in fakta}) != len(fakta):
        raise Stopp("steder.json has the same id twice")
    ut, utelatt = [], []
    for f in fakta:
        if f["status"] == "avvist":
            continue
        t = terreng.get(f["id"])
        if t is None:
            utelatt.append(f"{f['id']}: no terrain row")
        elif f["land"] == "NO" and t["varsomRegion"] is None:
            utelatt.append(f"{f['id']}: a Norwegian place without a Varsom region")
        else:
            s = {k: f[k] for k in FAKTA if k in f} | {k: t[k] for k in TERRENG} | {k: t[k] for k in TERRENG_VALGFRI if k in t}
            if s["land"] != "NO":
                s["varsomRegion"] = None
            ut.append(s)
    return ut, utelatt


# ───────────────────────── The ranking table (SAFETY rule 4) ─────────────────────────
# Its own copy on purpose: pipeline/modell implements it, this checks the real output of every run.

FAKTORER = {("varslet", 1): 1, ("varslet", 2): 1, ("varslet", 3): 0.7,
            ("tendens", 1): 0.9, ("tendens", 2): 0.9, ("tendens", 3): 0.7,
            ("ikke-vurdert", None): 0.9, ("utenfor-norge", None): 0.9}


def er_stengt(perioder: list[dict], dato: str) -> bool:
    md = dato[5:]
    for p in perioder:
        if (p["fra"] <= md <= p["til"]) if p["fra"] <= p["til"] else (md >= p["fra"] or md <= p["til"]):
            return True
    return False


def forventet(type_: str, fare: dict, stengt: bool, sjanse) -> dict:
    status, niva, bratt = fare["status"], fare["niva"], type_ == "bratt"
    if status in ("varslet", "tendens") and (niva >= 4 or (niva == 3 and bratt)):
        hvorfor = "faregrad"
    elif status == "mangler":
        hvorfor = "mangler-varsel"
    elif bratt and not (status == "varslet" and niva in (1, 2)):
        hvorfor = "bratt-uten-varsel"
    elif stengt:
        hvorfor = "stengt"
    elif sjanse is None:
        hvorfor = "mangler-data"
    else:
        return {"rangert": True, "faktor": FAKTORER[status, niva]}
    return {"rangert": False, "hvorforIkke": hvorfor}


def sjekk_rangering(sted: dict, prognose: dict, dager: list[str]) -> None:
    """Raises Stopp on any breach."""
    def krev(ok, tekst):
        if not ok:
            raise Stopp(f"{sted['id']}, {d['dato']}: {tekst}")

    if [d["dato"] for d in prognose["dager"]] != dager:
        raise Stopp(f"{sted['id']}: the days don't match")
    for q, d in enumerate(prognose["dager"]):
        fare, sjanse = d["fare"], d["sjanse"]
        utstedt = fare["status"] in ("varslet", "tendens")
        krev(utstedt == (fare["niva"] is not None) and (not utstedt or fare["niva"] in (1, 2, 3, 4, 5)), "level and status disagree")
        krev(sted["land"] == "NO" or fare["status"] == "utenfor-norge", "a warning status outside Norway")
        krev(fare["status"] != "mangler" or q <= 1, '"mangler" after tomorrow')
        krev(sjanse is None or (isinstance(sjanse, int) and 0 <= sjanse <= 95), "chance outside 0-95")
        krev(d["modus"]["pudder"] == sjanse, "modus.pudder differs from sjanse")
        try:
            ventet = forventet(sted["type"], fare, er_stengt(sted["stengt"], d["dato"]), sjanse)
        except (KeyError, TypeError):
            ventet = None
        krev(d["rangering"] == ventet, f"ranking table broken: {d['rangering']} where {ventet} is required")


# ───────────────────────── What the model gets, for places and cells ─────────────────────────

def kl12(vaer: ecmwf.Vaer, serie: dict, datoer: list[str]) -> np.ndarray:
    """ECMWF temperature at 12 UTC inside each label. Label D ends 06 UTC on date D, so that is 12 UTC on D-1."""
    ut = np.full((*serie["temp"].shape[:-1], len(datoer)), np.nan)
    for q, d in enumerate(datoer):
        i = vaer.plass.get(ecmwf.utc_kl(dt.date.fromisoformat(d) - dt.timedelta(1), 12))
        if i is not None:
            ut[..., q] = serie["temp"][..., i]
    return ut


def regn_paa_sno(vaer: ecmwf.Vaer, ved: dict, datoer: list[str], frem: int, serier: dict) -> np.ndarray:
    """NVE's rrl, with all of NVE's precipitation counted as rain where ECMWF thaws at the height of `ved` (SAFETY rule 5).
    No offset on the temperature. Only labels from `frem` (tomorrow) on are changed."""
    mildt = kl12(vaer, ved, datoer) >= 0
    mildt[..., :frem] = False
    return np.where(mildt, np.fmax(serier["rrl"], serier["rr"]), serier["rrl"])


def vaer_inn(vaer: ecmwf.Vaer, datoer: list[str], dager: list[str], lat, lon, z_celle, z, topp, serier: dict) -> tuple[dict, np.ndarray]:
    """(`inn` for n rows, forecast temperatures replaced per row). All places at once and a block of cells go through here
    and nowhere else, so the map and the list can't be given different weather.

    lat, lon: (n,). z_celle: NVE's cell altitude. z: the height the numbers are for. topp: the summit.
    serier: {NVE theme: (n, dates)}.
    """
    frem = datoer.index(dager[0]) + 1                              # the first label after today
    ved = vaer.ved(lat, lon, z)                                    # the skiing height
    tm, byttet = nve.rett_tm(serier["tm"], kl12(vaer, vaer.ved(lat, lon, z_celle), datoer), frem)
    rrl = regn_paa_sno(vaer, ved, datoer, frem, serier)            # the model uses rrl for rule 5 only, so no chance changes
    middel, _ = vaer.doegn(ved, datoer)
    oppe = vaer.ved(lat, lon, topp)                                # rule 5 means ridge wind: at the summit
    _, maks = vaer.doegn(oppe, datoer)
    return ({"datoer": datoer, "rr": serier["rr"], "rrl": rrl, "tm": tm, "sd": serier["sd"],
             "nve_vind": serier["windSpeed10m24h06"], "z_celle": z_celle, "ec_vind": middel, "ec_vind_maks": maks,
             "dagvaer": vaer.dagvaer(ved, dager) | {"vindTopp": vaer.dagvaer(oppe, dager)["vind"]},
             "spredning": vaer.spredning(lat, lon, dager)}, byttet)


def lag_alle_inn(steder: list[dict], data: nve.NveData, blokker: dict, vaer: ecmwf.Vaer, dager: list[str]) -> list[tuple[dict, int]]:
    """(`inn` for modell.lag_sted, forecast temperatures replaced) for each place. A place with `skog` also gets
    inn["rrl_skog"]: rrl by the same rule at the height of the forest, for Stormdag."""
    datoer = data.datoer()
    valg = [nve.velg_celle(data, blokker[s["id"]]) for s in steder]
    z_celle = np.array([z for _, z, _ in valg])
    topp = np.array([s["topp"] for s in steder], float)
    lat, lon = np.array([s["lat"] for s in steder]), np.array([s["lon"] for s in steder])
    serier = {t: np.stack([serie[t] for _, _, serie in valg]) for t in nve.TEMAER}
    inn, byttet = vaer_inn(vaer, datoer, dager, lat, lon, z_celle, m.hoyde(z_celle, topp), topp, serier)
    skog_z = np.array([s["skog"]["hoyde"] if s.get("skog") else np.nan for s in steder], float)
    rrl_skog = regn_paa_sno(vaer, vaer.ved(lat, lon, skog_z), datoer, datoer.index(dager[0]) + 1, serier)
    ut = []
    for i, (celle, z, _) in enumerate(valg):
        en = {k: inn[k][i] for k in ("rr", "rrl", "tm", "sd", "nve_vind", "ec_vind", "ec_vind_maks")}
        en |= {k: {navn: v[i] for navn, v in inn[k].items()} for k in ("dagvaer", "spredning")}
        if steder[i].get("skog"):
            en["rrl_skog"] = rrl_skog[i]
        ut.append((en | {"datoer": datoer, "z_celle": None if celle is None else z}, int(byttet[i])))
    return ut


def lag_inn(sted: dict, data: nve.NveData, blokk: list[int], vaer: ecmwf.Vaer, dager: list[str]) -> tuple[dict, int]:
    """One place of lag_alle_inn."""
    return lag_alle_inn([sted], data, {sted["id"]: blokk}, vaer, dager)[0]


def lag_skann(celler: dict, sett: nve_celler.Sett, vaer: ecmwf.Vaer, datoer: list[str], dager: list[str], modell: dict,
              kjort: str) -> tuple[dict, bytes] | None:
    """({celler.json and the nine celler/<date>.bin}, the nine chance blocks for the archive), or None: no cell has a number."""
    n, K = len(celler["gts"]), len(dager)
    sjanse, grunner = np.empty((K, n), "uint8"), np.empty((K, n), "uint8")
    for a in range(0, n, 4000):                                    # a block at a time, for memory
        s = slice(a, a + 4000)
        hoyde = celler["hoyde"][s].astype(float)
        inn, _ = vaer_inn(vaer, datoer, dager, celler["lat"][s].astype(float), celler["lon"][s].astype(float), sett.z[s], hoyde,
                          celler["topp"][s].astype(float), {t: sett.serier[t][s] for t in nve.TEMAER})
        dagvaer, spredning = inn.pop("dagvaer"), inn.pop("spredning")
        r = m.lag_celler(inn | {"z": hoyde, "temp_ski": dagvaer["temp"], "spredning": {
            k: v if k in ("t850", "ws850") else v[..., None] for k, v in spredning.items()}}, dager, modell)
        kjent = (r["sjanse"] >= 0) & (r["sjanse"] <= 95)
        byte = np.where(kjent, r["sjanse"], CELLE_MANGLER) | np.where(r["vent"], CELLE_VENT, 0)
        sjanse[:, s] = byte.T
        grunner[:, s] = (r["for_"] | (r["mot"] << 4)).T
    if not ((sjanse & 127) != CELLE_MANGLER).any():
        return None
    meta = {"kjort": kjort, "hentet": sett.hentet, "versjon": celler["versjon"], "antall": n, "dager": dager}
    filer = {"celler.json": meta} | {f"celler/{d}.bin": sjanse[q].tobytes() + grunner[q].tobytes() for q, d in enumerate(dager)}
    per = {d: (int(((sjanse[q] & 127) != 127).sum()), int((sjanse[q] >= 128).sum())) for q, d in enumerate(dager)}
    print("cells, per day (with a number / without / rule 5): " + ", ".join(f"{d[5:]} {k}/{n - k}/{v}" for d, (k, v) in per.items()), flush=True)
    return filer, sjanse.tobytes()


# ───────────────────────── The place page and the areas ─────────────────────────

def lag_profiler(rader: list[tuple[dict, dict, dict]], dager: list[str], modell: dict, kjort: str) -> dict:
    """{profil/<id>.json} for the places on the site, or {} if the model crashes. rader: (sted, inn, StedPrognose)."""
    try:
        return {f"profil/{s['id']}.json": {"id": s["id"], "kjort": kjort, "dager": m.lag_profil(s, inn, dager, modell)}
                for s, inn, _ in rader}
    except Exception as e:  # noqa: BLE001
        si_feil("snow profiles left out", e)
        return {}


def lag_omraader(rader: list[tuple[dict, dict, list]], varsler: dict, dager: list[str], modell: dict) -> list[dict] | None:
    """Omrade[] from every place that isn't `avvist`, or None if the model crashes. rader: (sted, StedPrognose, score).
    An area is a Varsom region, under Varsom's own name, or all of Sweden."""
    try:
        inn = []
        for sted, prognose, score in rader:
            region = sted["varsomRegion"]
            navn = SVERIGE_NAVN if region is None else varsom.regionnavn(varsler, region, dager[0])[0]
            inn.append({"region": SVERIGE if region is None else region, "navn": navn, "prognose": prognose, "score": score})
        return m.lag_omrader(inn, modell)
    except Exception as e:  # noqa: BLE001
        si_feil("omrader.json left out", e)
        return None


# ───────────────────────── The sources ─────────────────────────

def hent_kilde(kilde: str, hent, nett: Nett, tom):
    """(data, status, seconds) of one source. `hent(nett) -> (data, status)` handles a failing source itself. If it
    raises all the same (a bug, or an answer nobody thought of), the source is treated as dead: asked again broken on
    purpose, which takes the cached path, and if that fails too, `tom()` and nothing fetched."""
    t0 = time.monotonic()
    try:
        data, status = hent(nett)
    except Exception as e:  # noqa: BLE001
        sist = traceback.extract_tb(e.__traceback__)[-1]
        grunn = f"crashed: {type(e).__name__} in {Path(sist.filename).name}:{sist.lineno}"   # never the message: it may quote the answer
        print(f"{kilde} {grunn}", file=sys.stderr, flush=True)
        try:
            data, status = hent(Nett(brudd={kilde: "500"}))
        except Exception:  # noqa: BLE001
            data, status = tom(), {"id": kilde, "ok": False, "hentet": None, "utgitt": None, "feil": None}
        status = status | {"ok": False, "feil": grunn}
    return data, status, time.monotonic() - t0


def si_feil(hva: str, e: Exception) -> None:
    sist = traceback.extract_tb(e.__traceback__)[-1]
    print(f"{hva}: {type(e).__name__} in {Path(sist.filename).name}:{sist.lineno}", file=sys.stderr, flush=True)


def hent_skann(nve_svar, nett: Nett, cache: Path, na: dt.datetime, i_dag: dt.date, skann: dict) -> nve_celler.Sett | None:
    """The cells' NVE series, or None. Waits for the places (NVE serves them first) and never raises."""
    try:
        frisk = nve_svar.result()[1]["ok"]
        t0 = time.monotonic()
        sett, melding = nve_celler.hent(nett, cache, skann, i_dag, na, hent_ny=frisk)
        print(f"nve-celler: {time.monotonic() - t0:.1f} s, {nett.kall['nve-celler']} calls, {nett.byte['nve-celler'] / 1e6:.1f} MB: {melding}",
              flush=True)
        return sett
    except Exception as e:  # noqa: BLE001
        si_feil("terrain scan left out, nve-celler crashed", e)
        return None


def hent_vurderinger(regobs_svar, nett: Nett, cache: Path, na: dt.datetime, i_dag: dt.date) -> list[dict] | None:
    """The season's ratings, or None. Asked right after the 5-day query, in the same time budget, and never raises."""
    try:
        frisk = regobs_svar.result()[1]["ok"]
        vurderinger, melding = regobs.hent_vurderinger(nett, cache, na, i_dag, hent_ny=frisk)
        print(f"regobs ratings: {melding}", flush=True)
        return vurderinger
    except Exception as e:  # noqa: BLE001
        si_feil("treff.json without the real hits, the ratings fetch crashed", e)
        return None


def hent_alle(nett: Nett, cache: Path, na: dt.datetime, i_dag: dt.date, celler: list[int], regioner: list[int],
              skann: dict | None = None, vurdert: bool = False) -> tuple[list, nve_celler.Sett | None, list[dict] | None]:
    """([NVE, ECMWF, Varsom, Regobs], each as (data, status), fetched at the same time, the cells' NVE series, and with
    `vurdert` the season's ratings)."""
    kjort = na.strftime("%Y-%m-%dT%H:%M:%SZ")
    jobber = {
        "nve-gts": (lambda n: nve.hent(n, cache, celler, i_dag, kjort), lambda: nve.NveData(i_dag - dt.timedelta(nve.TILBAKE))),
        "ecmwf": (lambda n: ecmwf.hent(n, cache, na, i_dag), lambda: ecmwf.Vaer(None, {}, {})),
        "varsom": (lambda n: varsom.hent(n, cache, regioner, i_dag, kjort),
                   lambda: {r: {"hentet": None, "nb": {}, "en": {}} for r in sorted(set(regioner))}),
        "regobs": (lambda n: regobs.hent(n, cache, na, i_dag), lambda: []),
    }
    with ThreadPoolExecutor(len(jobber) + 2) as ex:       # the two follow-ups wait inside a thread: one each
        framtid = {k: ex.submit(hent_kilde, k, hent, nett, tom) for k, (hent, tom) in jobber.items()}
        sett = None if skann is None else ex.submit(hent_skann, framtid["nve-gts"], nett, cache, na, i_dag, skann)
        vurd = ex.submit(hent_vurderinger, framtid["regobs"], nett, cache, na, i_dag) if vurdert else None
        svar = {k: f.result() for k, f in framtid.items()}
        vurderinger = None if vurd is None else vurd.result()
    for k, (_, _, sek) in svar.items():
        print(f"{k}: {sek:.1f} s, {nett.kall[k]} calls, {nett.byte[k] / 1e6:.1f} MB", flush=True)
    return [(data, status) for data, status, _ in svar.values()], None if sett is None else sett.result(), vurderinger


# ───────────────────────── The run ─────────────────────────

def les_arkiv(mappe: Path | None) -> dict | None:
    """treff()'s `arkiv` from <mappe>/<YYYY>/: {date: {"dag": ArkivDag, "celler": (versjon, bytes) | None}}. None = nothing to
    read. A day that can't be read is left out and named: its file is never rewritten, so giving up on all days because of
    one would end the real hits for good."""
    if mappe is None or not mappe.is_dir():
        print("treff.json: back-test only, no archive to read (SNOBOMS_LES_ARKIV)", flush=True)
        return None
    ut = {}
    for fil in sorted(mappe.glob("[0-9][0-9][0-9][0-9]/*.json")):
        dato = fil.stem
        try:
            dag = json.loads(fil.read_text(encoding="utf-8"))
            if dag["dager"][0] != dato or not isinstance(dag["steder"], dict) or not isinstance(dag["modell"], str):
                raise ValueError
            celler = None
            for cellefil in sorted(fil.parent.glob(f"{dato}.celler.*.bin"))[:1]:
                try:
                    byte = cellefil.read_bytes()
                except OSError:
                    byte = b""
                if byte and len(byte) % len(dag["dager"]) == 0:
                    celler = (cellefil.name.split(".")[-2], byte)
                else:
                    print(f"treff.json: {cellefil.name} is unreadable or has the wrong length and is left out", flush=True)
        except (OSError, ValueError, KeyError, TypeError, IndexError):
            print(f"treff.json: {fil.name} in the archive is unreadable and left out", flush=True)
            continue
        ut[dato] = {"dag": dag, "celler": celler}
    if not ut:
        print("treff.json: back-test only, the archive folder has no readable day", flush=True)
    return ut or None


def lag_treff(kjort: str, modell: dict, arkivet: dict | None = None, vurderinger: list[dict] | None = None) -> dict | None:
    """treff.json comes from pipeline/fasit/treff.py: treff(kjort, modell, arkiv, vurderinger) -> Treff. With the real hits
    if both are there and it works, else with the back-test alone, else no file."""
    try:
        funksjon = importlib.import_module("pipeline.fasit.treff").treff
    except (ImportError, AttributeError):
        return None
    forsok = [("treff.json left out", (kjort, modell))]
    if arkivet is not None and vurderinger is not None:
        forsok.insert(0, ("treff.json without the real hits", (kjort, modell, arkivet, vurderinger)))
    for hva, argumenter in forsok:
        try:
            inspect.signature(funksjon).bind(*argumenter)
        except TypeError:                            # a treff() from before the real hits
            print("treff.json: back-test only, treff() takes no archive", flush=True)
            continue
        try:
            ut = funksjon(*argumenter)
            json.dumps(ut, allow_nan=False)          # a NaN found only by skriv_ut would stop the whole run
            return ut
        except Exception as e:  # noqa: BLE001
            si_feil(hva, e)
    return None


def kjor(nett: Nett, na: dt.datetime, cache: Path, steder: list[dict], fixture: bool,
         skann: dict | None = None, les_fra: Path | None = None) -> tuple[dict, dict, dict, tuple[str, bytes] | None]:
    """(files for --ut, ArkivDag, {source: status}, (versjon, cell chances) for the archive).
    Raises Stopp. A value of the files is JSON, or bytes."""
    kjort = na.strftime("%Y-%m-%dT%H:%M:%SZ")
    i_dag = na.astimezone(OSLO).date()
    dager = [str(i_dag + dt.timedelta(q)) for q in range(9)]
    blokker = {s["id"]: nve.blokk(s["lat"], s["lon"]) for s in steder}
    regioner = [s["varsomRegion"] for s in steder if s["varsomRegion"] is not None]
    # Every region with cells gets its warning, also when the cells themselves can't be fetched.
    celle_regioner = set() if skann is None else {int(r) for r in np.unique(skann["region"])} - {SVERIGE}

    try:
        arkivet = les_arkiv(les_fra)               # first: without it, Regobs isn't asked for the season's ratings
    except Exception as e:  # noqa: BLE001
        si_feil("treff.json without the real hits, the archive can't be read", e)
        arkivet = None
    kilder, sett, vurderinger = hent_alle(nett, cache, na, i_dag, [c for b in blokker.values() for c in b],
                                          regioner + sorted(celle_regioner), skann, vurdert=arkivet is not None)
    (data, st_nve), (vaer, st_ec), (varsler, st_varsom), (obs, st_regobs) = kilder

    modell = m.les_modell()
    i = data.datoer().index(dager[0])
    rader, med_data, byttet = {}, 0, []
    sider, i_omrader = [], []                    # for the place pages (approved only) and the areas (all)
    for sted, (inn, n) in zip(steder, lag_alle_inn(steder, data, blokker, vaer, dager)):
        med_data += all(inn[t][i:i + 2].size == 2 and not any(x != x for x in inn[t][i:i + 2]) for t in nve.BAERENDE)
        if n and sted["status"] == "godkjent":
            byttet.append(n)
        fare =[varsom.fare(varsler, sted["varsomRegion"], d, i_dag) for d in dager]
        prognose, score = m.lag_sted(sted, inn, dager, fare, modell)
        sjekk_rangering(sted, prognose, dager)
        vind_topp = [round(float(x), 1) if np.isfinite(x) else None for x in inn["dagvaer"]["vindTopp"]]
        rader[sted["id"]] = (prognose, score, sted["status"] == "godkjent", vind_topp)
        i_omrader.append((sted, prognose, score))
        if sted["status"] == "godkjent":
            sider.append((sted, inn, prognose))
    if not med_data:
        raise Stopp(f"NVE has no usable data for today and tomorrow ({st_nve['feil']})")
    print(f"places: {len(steder)}, with NVE data for today: {med_data}", flush=True)

    publisert = [s for s in steder if s["status"] == "godkjent"]
    if byttet:                                      # said also when ok
        tekst = (f"{sum(byttet)} of {len(publisert) * nve.FRAM} forecast temperatures at {len(byttet)} of {len(publisert)} "
                 f"published places replaced by ECMWF (NVE more than {nve.EC_AVVIK:.0f} K off)")
        st_nve["feil"] = "; ".join(x for x in (st_nve["feil"], tekst) if x)
    omrader = lag_omraader(i_omrader, varsler, dager, modell)
    i_bruk = {s["varsomRegion"] for s in publisert if s["varsomRegion"] is not None} | celle_regioner
    i_bruk |= {o["region"] for o in omrader or []} - {SVERIGE}      # an area's best day is shown with its danger beside it
    meta = {"kontrakt": KONTRAKT, "kjort": kjort, "modell": modell["versjon"], "kilder": [st_nve, st_ec, st_varsom, st_regobs]}
    if fixture:
        meta["fixture"] = True
    filer = {
        "meta.json": meta,
        "steder.json": publisert,
        "prognose.json": {"kjort": kjort, "modell": modell["versjon"], "dager": dager,
                          "steder": {s["id"]: rader[s["id"]][0] for s in publisert}},
        "varsom.json": varsom.fil({r: v for r, v in varsler.items() if r in i_bruk}, dager, i_dag, kjort),
        "obs.json": regobs.fil(obs, publisert, kjort),
    }
    filer |= lag_profiler(sider, dager, modell, kjort)
    if omrader is not None:
        filer["omrader.json"] = {"kjort": kjort, "omrader": omrader}
    treff = lag_treff(kjort, modell, arkivet, vurderinger)
    if treff is not None:
        filer["treff.json"] = treff
    celle_arkiv = None
    if sett is not None:
        try:
            if (skannet := lag_skann(skann, sett, vaer, data.datoer(), dager, modell, kjort)) is not None:
                filer |= skannet[0]
                celle_arkiv = (skann["versjon"], skannet[1])
        except Exception as e:  # noqa: BLE001
            si_feil("terrain scan left out", e)
    mangler = vaer.mangler if vaer.kjoring is not None else ecmwf.tapt(None, None, i_dag)      # also after a crash
    dag = arkiv.lag_dag(KONTRAKT, kjort, modell["versjon"], dager, mangler, rader)
    return filer, dag, {s["id"]: s for s in meta["kilder"]}, celle_arkiv


def taper_for_mye(mangler: list[str], i_dag: str) -> bool:
    """Whether what ECMWF lacked changes the record enough that a run before SISTE_SJANSE leaves the day to a later one:
    a required field, today's wind, or more than four of the seven days of wind."""
    return "krav" in mangler or f"vind:{i_dag}" in mangler or sum(x.startswith("vind:") for x in mangler) > 4


def skriv_ut(ut: Path, filer: dict) -> None:
    """All files or none: built beside `ut`, then swapped in. Only replaces a folder that is a data folder."""
    if ut.exists() and (not ut.is_dir() or (any(ut.iterdir()) and not (ut / "meta.json").exists())):
        raise Stopp(f"{ut} is not a data folder: it has files but no meta.json")
    ut.parent.mkdir(parents=True, exist_ok=True)
    ny = Path(tempfile.mkdtemp(prefix=f".{ut.name}-", dir=ut.parent))
    try:
        for navn, innhold in filer.items():
            fil = ny / navn
            fil.parent.mkdir(exist_ok=True)
            if isinstance(innhold, bytes):
                fil.write_bytes(innhold)
            else:
                fil.write_text(json.dumps(innhold, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8")
        ny.chmod(0o755)
        if ut.exists():
            shutil.rmtree(ut)
        ny.rename(ut)
    finally:
        shutil.rmtree(ny, ignore_errors=True)


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--ut", required=True, type=Path)
    ap.add_argument("--cache", type=Path)
    ap.add_argument("--arkiv", type=Path)
    ap.add_argument("--steder", type=Path, help="folder with steder.json and steder-terreng.json")
    ap.add_argument("--opptak", type=Path, help="serve recorded answers from this folder, no network")
    ap.add_argument("--na", help="the clock, ISO 8601 UTC (only with --opptak)")
    ap.add_argument("--brudd", action="append", default=[], metavar="SOURCE=KIND", help="break one source on purpose")
    ap.add_argument("--cellefrist", type=float, help="seconds the terrain cells may spend on NVE (default 330)")
    a = ap.parse_args(argv)
    if bool(a.na) != bool(a.opptak):
        ap.error("--opptak and --na go together")
    brudd = a.brudd + [x for x in os.environ.get("SNOBOMS_BRUDD", "").split(",") if x]
    if any("=" not in x for x in brudd):
        ap.error("--brudd is SOURCE=KIND")

    start = time.monotonic()
    midlertidig = None
    transport = None
    if a.opptak:
        from pipeline.kilder.opptak import Opptak

        transport = Opptak(a.opptak)
        na = dt.datetime.fromisoformat(a.na)
        na = (na if na.tzinfo else na.replace(tzinfo=UTC)).astimezone(UTC)
        if a.cache and a.cache.resolve() == CACHE:
            ap.error("an offline run must not use the live cache")
        if a.arkiv and a.arkiv.resolve() == ARKIV:
            ap.error("an offline run must not write to the live archive")
        cache = a.cache or Path(midlertidig := tempfile.mkdtemp(prefix="snoboms-cache-"))
        steder_mappe, arkiv_mappe = a.steder or a.opptak, a.arkiv
    else:
        na = dt.datetime.now(UTC).replace(microsecond=0)
        cache, steder_mappe, arkiv_mappe = a.cache or CACHE, a.steder or ROT / "data-static", a.arkiv or ARKIV
    les = os.environ.get("SNOBOMS_LES_ARKIV")         # not a flag: older code must survive a newer workflow
    les_fra = Path(les) if les else a.opptak / "arkiv" if a.opptak else None
    try:
        nett = Nett(transport, dict(x.split("=", 1) for x in brudd), frist={} if a.cellefrist is None else {"nve-celler": a.cellefrist})
        steder, utelatt = les_steder(steder_mappe)
        for linje in utelatt:
            print(f"left out: {linje}", file=sys.stderr)
        try:
            skann = nve_celler.les_celler(steder_mappe / "celler.npz")
        except Exception as e:  # noqa: BLE001
            si_feil("terrain scan left out, celler.npz is unreadable", e)
            skann = None
        filer, dag, status, celle_arkiv = kjor(nett, na, cache, steder, fixture=a.opptak is not None, skann=skann,
                                              les_fra=les_fra)
        # The index is a static file of the web (terreng). A fixture set carries its own, small one.
        if a.opptak and "celler.json" in filer and (indeks := steder_mappe / f"celler-index.{skann['versjon']}.bin").exists():
            filer[indeks.name] = indeks.read_bytes()
        skriv_ut(a.ut, filer)
    except (Stopp, OSError, ValueError) as e:
        print(f"STOPPED, nothing written: {e}", file=sys.stderr)
        return 1
    finally:
        if midlertidig:
            shutil.rmtree(midlertidig, ignore_errors=True)

    for s in status.values():
        print(f"{'OK  ' if s['ok'] else 'FAIL'} {s['id']}: hentet {s['hentet']}, utgitt {s['utgitt']}{': ' + s['feil'] if s['feil'] else ''}")
    print(f"published: {len(filer['steder.json'])} approved places, {len(filer['varsom.json']['regioner'])} regions")
    if arkiv_mappe:
        tapt = f"ECMWF data is incomplete (lost {', '.join(dag['mangler'])})" if dag["mangler"] else None
        if not status["nve-gts"]["ok"]:
            print("archive: not written, NVE is not up to date (a later run can still write today's file)")
        elif taper_for_mye(dag["mangler"], dag["dager"][0]) and na.astimezone(OSLO).hour < SISTE_SJANSE:
            print(f"archive: not written, {tapt} (a later run can still write today's file)")
        else:
            fil = arkiv.skriv(arkiv_mappe, dag)
            if fil and celle_arkiv:                  # only in the run that creates the day's file
                try:
                    print(f"archive: cells to {arkiv.skriv_celler(fil, *celle_arkiv)}")
                except OSError as e:
                    si_feil("archive: cells not written", e)
            print(f"archive: {f'{len(dag['steder'])} places to {fil}' if fil else 'today already has a file'}"
                  + (f", {tapt}" if fil and tapt else ""))
    print(f"done in {time.monotonic() - start:.1f} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
