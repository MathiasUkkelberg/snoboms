"""The pipeline: sources -> model -> the site's data files -> the archive.

    python -m pipeline.kjor --ut data                          live
    python -m pipeline.kjor --ut data --opptak tests/fixtures/pipeline --na 2026-12-31T15:45:00Z     offline, fixed clock

A dead source never stops a run: its last good answer is used and meta.json says how old it is. The run stops with
exit code 1, and leaves --ut untouched, only when NVE has no usable data at all or the ranking table is broken.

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
import json
import os
import shutil
import sys
import tempfile
import time
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np

from pipeline import arkiv
from pipeline import modell as m
from pipeline.kilder import ecmwf, nve, varsom
from pipeline.kilder.nett import Nett

ROT = Path(__file__).resolve().parents[1]
CACHE = ROT / ".cache" / "kilder"
ARKIV = ROT / ".arkiv"
OSLO, UTC = ZoneInfo("Europe/Oslo"), dt.timezone.utc
KONTRAKT = 1
SISTE_SJANSE = 15        # Oslo hour from which the archive no longer waits for complete ECMWF data
# The fields of the contract (contracts.ts). Anything else in the place files, `merknad` first of all, stays out.
FAKTA = ("id", "navn", "type", "omrade", "land", "lat", "lon", "status", "parkering", "omtale", "anlegg", "vinterstengt",
         "hensyn", "stengt", "kilder", "kontrollert")
TERRENG = ("topp", "skiHoyde", "heng", "kjoretid", "varsomRegion")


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
            s = {k: f[k] for k in FAKTA if k in f} | {k: t[k] for k in TERRENG}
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


# ───────────────────────── What the model gets for one place ─────────────────────────

def kl12(vaer: ecmwf.Vaer, serie: dict, datoer: list[str]) -> np.ndarray:
    """ECMWF temperature at 12 UTC inside each label. Label D ends 06 UTC on date D, so that is 12 UTC on D-1."""
    ut = np.full(len(datoer), np.nan)
    for q, d in enumerate(datoer):
        i = vaer.plass.get(ecmwf.utc_kl(dt.date.fromisoformat(d) - dt.timedelta(1), 12))
        if i is not None:
            ut[q] = serie["temp"][i]
    return ut


def lag_inn(sted: dict, data: nve.NveData, blokk: list[int], vaer: ecmwf.Vaer, dager: list[str]) -> tuple[dict, int]:
    """(`inn` for modell.lag_sted, forecast temperatures replaced)."""
    datoer = data.datoer()
    frem = datoer.index(dager[0]) + 1                              # the first label after today
    celle, z_celle, serie = nve.velg_celle(data, blokk)
    lat, lon = sted["lat"], sted["lon"]
    ved = vaer.ved(lat, lon, m.hoyde(z_celle, sted["topp"]))       # the skiing height
    tm, byttet = nve.rett_tm(serie["tm"], kl12(vaer, vaer.ved(lat, lon, z_celle), datoer), frem)
    # Rain on snow (SAFETY rule 5): ECMWF thawing at the skiing height, without any offset, makes NVE's precipitation
    # rain. The model uses rrl for that rule only, so no chance changes.
    mildt = kl12(vaer, ved, datoer) >= 0
    mildt[:frem] = False
    rrl = np.where(mildt, np.fmax(serie["rrl"], serie["rr"]), serie["rrl"])
    middel, _ = vaer.doegn(ved, datoer)
    _, maks = vaer.doegn(vaer.ved(lat, lon, sted["topp"]), datoer)  # rule 5 means ridge wind: at the summit
    inn = {"datoer": datoer, "rr": serie["rr"], "rrl": rrl, "tm": tm, "sd": serie["sd"],
           "nve_vind": serie["windSpeed10m24h06"], "z_celle": None if celle is None else z_celle,
           "ec_vind": middel, "ec_vind_maks": maks, "dagvaer": vaer.dagvaer(ved, dager),
           "spredning": vaer.spredning(lat, lon, dager)}
    return inn, byttet


# ───────────────────────── The run ─────────────────────────

def lag_treff(kjort: str, modell: dict) -> dict | None:
    """treff.json comes from pipeline/fasit/treff.py: treff(kjort, modell) -> Treff. Not delivered yet: no file."""
    try:
        funksjon = importlib.import_module("pipeline.fasit.treff").treff
    except (ImportError, AttributeError):
        return None
    return funksjon(kjort, modell)


def kjor(nett: Nett, na: dt.datetime, cache: Path, steder: list[dict], fixture: bool) -> tuple[dict, dict, dict, bool]:
    """(files for --ut, ArkivDag, {source: status}, ECMWF data is complete). Raises Stopp."""
    kjort = na.strftime("%Y-%m-%dT%H:%M:%SZ")
    i_dag = na.astimezone(OSLO).date()
    dager = [str(i_dag + dt.timedelta(q)) for q in range(9)]
    blokker = {s["id"]: nve.blokk(s["lat"], s["lon"]) for s in steder}
    regioner = [s["varsomRegion"] for s in steder if s["varsomRegion"] is not None]

    t0 = time.monotonic()
    data, st_nve = nve.hent(nett, cache, [c for b in blokker.values() for c in b], i_dag, kjort)
    t1 = time.monotonic()
    varsler, st_varsom = varsom.hent(nett, cache, regioner, i_dag, kjort)
    t2 = time.monotonic()
    vaer, st_ec = ecmwf.hent(nett, cache, na, i_dag)
    t3 = time.monotonic()
    for navn, sek in (("nve-gts", t1 - t0), ("varsom", t2 - t1), ("ecmwf", t3 - t2)):
        print(f"{navn}: {sek:.1f} s, {nett.kall[navn]} calls, {nett.byte[navn] / 1e6:.1f} MB", flush=True)

    modell = m.les_modell()
    i = data.datoer().index(dager[0])
    rader, med_data, byttet = {}, 0, []
    for sted in steder:
        inn, n = lag_inn(sted, data, blokker[sted["id"]], vaer, dager)
        med_data += all(inn[t][i:i + 2].size == 2 and not any(x != x for x in inn[t][i:i + 2]) for t in nve.BAERENDE)
        if n and sted["status"] == "godkjent":
            byttet.append(n)
        fare =[varsom.fare(varsler, sted["varsomRegion"], d, i_dag) for d in dager]
        prognose, score = m.lag_sted(sted, inn, dager, fare, modell)
        sjekk_rangering(sted, prognose, dager)
        rader[sted["id"]] = (prognose, score, sted["status"] == "godkjent")
    if not med_data:
        raise Stopp(f"NVE has no usable data for today and tomorrow ({st_nve['feil']})")
    print(f"places: {len(steder)}, with NVE data for today: {med_data}", flush=True)

    publisert = [s for s in steder if s["status"] == "godkjent"]
    if byttet:                                      # said also when ok
        tekst = (f"{sum(byttet)} of {len(publisert) * nve.FRAM} forecast temperatures at {len(byttet)} of {len(publisert)} "
                 f"published places replaced by ECMWF (NVE more than {nve.EC_AVVIK:.0f} K off)")
        st_nve["feil"] = "; ".join(x for x in (st_nve["feil"], tekst) if x)
    i_bruk = {s["varsomRegion"] for s in publisert if s["varsomRegion"] is not None}
    meta = {"kontrakt": KONTRAKT, "kjort": kjort, "modell": modell["versjon"], "kilder": [st_nve, st_ec, st_varsom]}
    if fixture:
        meta["fixture"] = True
    filer = {
        "meta.json": meta,
        "steder.json": publisert,
        "prognose.json": {"kjort": kjort, "modell": modell["versjon"], "dager": dager,
                          "steder": {s["id"]: rader[s["id"]][0] for s in publisert}},
        "varsom.json": varsom.fil({r: v for r, v in varsler.items() if r in i_bruk}, dager, i_dag, kjort),
    }
    treff = lag_treff(kjort, modell)
    if treff is not None:
        filer["treff.json"] = treff
    dag = arkiv.lag_dag(KONTRAKT, kjort, modell["versjon"], dager, rader)
    return filer, dag, {s["id"]: s for s in meta["kilder"]}, vaer.komplett


def skriv_ut(ut: Path, filer: dict) -> None:
    """All files or none: built beside `ut`, then swapped in. Only replaces a folder that is a data folder."""
    if ut.exists() and (not ut.is_dir() or (any(ut.iterdir()) and not (ut / "meta.json").exists())):
        raise Stopp(f"{ut} is not a data folder: it has files but no meta.json")
    ut.parent.mkdir(parents=True, exist_ok=True)
    ny = Path(tempfile.mkdtemp(prefix=f".{ut.name}-", dir=ut.parent))
    try:
        for navn, innhold in filer.items():
            (ny / navn).write_text(json.dumps(innhold, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8")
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
    try:
        nett = Nett(transport, dict(x.split("=", 1) for x in brudd))
        steder, utelatt = les_steder(steder_mappe)
        for linje in utelatt:
            print(f"left out: {linje}", file=sys.stderr)
        filer, dag, status, ec_komplett = kjor(nett, na, cache, steder, fixture=a.opptak is not None)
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
        if not status["nve-gts"]["ok"]:
            print("archive: not written, NVE is not up to date (a later run can still write today's file)")
        elif not ec_komplett and na.astimezone(OSLO).hour < SISTE_SJANSE:
            print("archive: not written, ECMWF data is incomplete (a later run can still write today's file)")
        else:
            fil = arkiv.skriv(arkiv_mappe, dag)
            print(f"archive: {f'{len(dag['steder'])} places to {fil}' if fil else 'today already has a file'}")
    print(f"done in {time.monotonic() - start:.1f} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
