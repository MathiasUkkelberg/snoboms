"""Builds web/, ulovlig/, prototype/ and historikk/ from the freeze of 31 December 2026 and the recorded warnings.

    .venv/bin/python tests/fixtures/lag_web.py

Needs ../inputs (outside the repo), so it runs on the build machine only; the output is committed. Every file is
validated against schema/kontrakt.schema.json, and every file in ulovlig/ must be rejected.
THIS IS NOT THE MODEL. web/normal/ repeats the prototype's numbers with simple stand-ins for reasons and layers.
"""
import contextlib
import copy
import datetime as dt
import gzip
import hashlib
import json
import math
import shutil
import struct
import sys
from pathlib import Path
from urllib.parse import quote
from zoneinfo import ZoneInfo

import numpy as np
from jsonschema import Draft7Validator
from pyproj import Transformer

sys.dont_write_bytecode = True
FX = Path(__file__).resolve().parent
ROT = FX.parents[1]                       # site/
INN = ROT.parent / "inputs"
FRYS = INN / "data" / "raw_2026-12-31"
sys.path.insert(0, str(INN / "reference"))
import model  # noqa: E402  the prototype's pure model, only for the profile strip

OSLO, UTC = ZoneInfo("Europe/Oslo"), dt.timezone.utc
RETNINGER = ["N", "NØ", "Ø", "SØ", "S", "SV", "V", "NV"]
I_DAG = dt.date(2026, 12, 31)
DAGER = [I_DAG + dt.timedelta(i) for i in range(9)]
KREDIT = "Varsler fra Snøskredvarslingen i Norge og www.varsom.no"
# When the answers were fetched (freeze: its own stamp; Regobs: recorded for these fixtures, Varsom: normal_hentet.json).
HENTET_FRYS = "2026-12-31T14:42:05Z"
HENTET_REGOBS = "2026-12-31T15:01:04Z"   # when the recorded answer was written to disk
# Looked up 2026-12-31 (Kartverket stedsnavn: Snota; Wikidata: Åreskutan). Synthetic places borrow these.
SNOTA, ARESKUTAN = (62.85798, 9.09577), (63.43083, 13.09306)
# Placeholder for synthetic places. Kept in one spot so nobody mistakes them for real ones.
SYNT_LENKE = "https://www.varsom.no/"


def les(p):
    opener = gzip.open if str(p).endswith(".gz") else open
    with opener(p, "rt", encoding="utf-8") as f:
        return json.load(f)


def skriv(p: Path, obj):
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def z(t: dt.datetime) -> str:
    return t.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def oslo(tekst: str) -> str:
    return z(dt.datetime.fromisoformat(tekst).replace(tzinfo=OSLO))


def heltall(x):
    return None if x is None else int(round(x))


def avrund(x, n=1):
    return None if x is None else round(float(x), n)


# ───────── Regions ─────────

REG_RAA = les(INN / "data" / "varsom_regioner.json")
REG_NAVN = {r["Id"]: (r["Name"], r["TypeName"]) for r in REG_RAA}


def region_av(lat, lon):
    for r in REG_RAA:
        for ring in r["Polygon"]:
            p = [tuple(map(float, s.split(","))) for s in ring.split()]          # "lat,lon"
            inne = False
            for (a, b), (c, d) in zip(p, p[-1:] + p[:-1]):
                if (a > lat) != (c > lat) and lon < (d - b) * (lat - a) / (c - a) + b:
                    inne = not inne
            if inne:
                return r["Id"]
    return None


# ───────── Warnings ─────────

def lenke_varsom(region, dato):
    return f"https://www.varsom.no/snoskred/varsling/varsel/{quote(REG_NAVN[region][0])}/{dato}"


def hoydeband(p):
    kode, a, b = p.get("ExposedHeightFill"), p.get("ExposedHeight1"), p.get("ExposedHeight2")
    if kode == 1:
        return {"type": "over", "fra": a}
    if kode == 2:
        return {"type": "under", "til": a}
    if kode == 3:
        return {"type": "over-og-under", "over": a, "under": b}
    if kode == 4:
        return {"type": "mellom", "fra": b, "til": a}
    return None


def varsom_tekst(w):
    def t(x):
        x = (x or "").strip()
        return x or None

    problemer = []
    for p in w.get("AvalancheProblems") or []:
        himmel = [r for r, bit in zip(RETNINGER, p.get("ValidExpositions") or "") if bit == "1"]
        problemer.append({"type": p["AvalancheProblemTypeName"].strip(), "arsak": t(p.get("AvalCauseName")),
                          "sannsynlighet": t(p.get("AvalProbabilityName")), "utloser": t(p.get("AvalTriggerSimpleName")),
                          "storrelse": t(p.get("DestructiveSizeExtName")), "utbredelse": t(p.get("AvalPropagationName")),
                          "himmelretninger": himmel or None, "hoyde": hoydeband(p)})
    nod = t(w.get("EmergencyWarning"))
    return {"nivaNavn": t(w.get("DangerLevelName")), "hovedbudskap": w["MainText"],
            "nodvarsel": None if nod in ("Ikke gitt", "Not given") else nod,
            "rad": [a["Text"] for a in w.get("AvalancheAdvices") or [] if a.get("Text")], "problemer": problemer}


def fare_for(region, dato, raa):
    if region is None:
        return {"status": "utenfor-norge", "niva": None, "region": None, "publisert": None, "lenke": "https://lavinprognoser.se/"}
    w = raa[region]["nb"].get(dato)
    lenke = lenke_varsom(region, dato)
    if w is None or w["DangerLevel"] == "0":
        return {"status": "ikke-vurdert", "niva": None, "region": region, "publisert": None, "lenke": lenke}
    return {"status": "tendens" if w["IsTendency"] else "varslet", "niva": int(w["DangerLevel"]), "region": region,
            "publisert": oslo(w["PublishTime"]), "lenke": lenke}


# The ranking table, written out (ops/specs/phase-0.md §10, "warning fetched ≤ 12 h ago").
def rangering(fare, type_, har_data, mangler_dag=True):
    status, niva = fare["status"], fare["niva"]
    bratt = type_ == "bratt"
    if status in ("varslet", "tendens") and (niva >= 4 or (niva == 3 and bratt)):
        return {"rangert": False, "hvorforIkke": "faregrad"}
    if status == "mangler" and mangler_dag:
        return {"rangert": False, "hvorforIkke": "mangler-varsel"}
    if bratt and status != "varslet":
        return {"rangert": False, "hvorforIkke": "bratt-uten-varsel"}
    if not har_data:
        return {"rangert": False, "hvorforIkke": "mangler-data"}
    if status == "varslet":
        return {"rangert": True, "faktor": 0.7 if niva == 3 else 1}
    if status == "tendens":
        return {"rangert": True, "faktor": 0.7 if niva == 3 else 0.9}
    return {"rangert": True, "faktor": 0.9}


def tom_dag(dato, fare, type_):
    return {"dato": str(dato), "fare": fare, "vent": None, "losSno": None, "sale": None, "nysno24": None, "nysno72": None,
            "nysnoDag": None, "temp": None, "vind": None, "vindFra": None, "sky": None, "sprik": None, "grunner": [],
            "sjanse": None, "modus": {"pudder": None, "blatur": None, "stormdag": None, "varfore": None},
            "rangering": rangering(fare, type_, False, dato <= I_DAG + dt.timedelta(1))}


# ───────── Weather at a height, 12 UTC ─────────

class Ecmwf:
    def __init__(self):
        self.g = np.load(FRYS / "ecmwf_grid.npz")
        self.x = np.load(FRYS / "ecmwf_extra_grid.npz")
        self.tider = {str(t)[:13]: i for i, t in enumerate(self.g["times"])}
        assert [str(t) for t in self.g["times"]] == [str(t) for t in self.x["times"]]
        self.la, self.lo = self.g["LA"], self.g["LO"]

    def ved(self, lat, lon, hoyde, dato):
        i = self.tider.get(f"{dato}T12")
        if i is None:
            return None
        a, b = (self.la[0] - lat) / 0.25, (lon - self.lo[0]) / 0.25
        r, c, fa, fb = int(a), int(b), a - int(a), b - int(b)

        def v(f, n):
            m = f[n][i, r:r + 2, c:c + 2]
            return float((m * np.outer([1 - fa, fa], [1 - fb, fb])).sum())

        gh = [v(self.x, f"gh{p}") for p in (925, 850, 700)]
        u = np.interp(hoyde, gh, [v(self.g, f"u{p}") for p in (925, 850, 700)])
        w = np.interp(hoyde, gh, [v(self.g, f"v{p}") for p in (925, 850, 700)])
        t = np.interp(hoyde, gh, [v(self.x, f"t{p}") for p in (925, 850, 700)]) - 273.15
        return {"temp": round(float(t), 1), "vind": round(float(math.hypot(u, w)), 1),
                "vindFra": int(round(math.degrees(math.atan2(-u, -w)))) % 360, "sky": int(round(min(1, max(0, v(self.g, "tcc"))) * 100))}


# ───────── web/normal ─────────

def grunner(d, rrl):
    """Thresholds chosen for the fixture, not taken from the model."""
    ut = []
    def g(kode, retning, tall=None, **kw):
        ut.append({"kode": kode, "retning": retning, **({} if tall is None else {"tall": tall}), **kw})
    if rrl is not None and rrl >= 1 and (d["sale"] or 0) > 0:
        g("REGN", "mot", round(rrl, 1))
    if d["vind"] is not None and d["vind"] > 10:
        g("VINDSKADE", "mot", d["vind"], vindFra=RETNINGER[int((d["vindFra"] + 22.5) // 45) % 8])
    if (d["nysno72"] or 0) >= 10:
        g("NYSNO", "for", d["nysno72"])
    if d["sale"] is not None and d["sale"] < 30:
        g("TYNT_DEKKE", "mot", d["sale"])
    if d["losSno"] is not None and d["losSno"] < 5:
        g("LITE_LOSSNO", "mot", d["losSno"])
    if d["temp"] is not None and d["temp"] <= -15:
        g("STERK_KULDE", "mot", d["temp"])
    elif d["temp"] is not None and d["temp"] <= -5:
        g("KALDT_TORT", "for", d["temp"])
    if d["vind"] is not None and d["vind"] < 5:
        g("LITE_VIND", "for", d["vind"])
    return ut


def normal():
    spots = les(FRYS / "spots.json")
    rank = {(r["navn"], r["omrade"]): r for r in les(FRYS / "ranking.json")}
    inn = {(s["navn"], s["omrade"]): s for s in les(FRYS / "model_inputs.json.gz")["spots"]}
    assert len({(s["navn"], s["omrade"]) for s in spots}) == len(spots), "join key is not unique"
    start = dt.date.fromisoformat(les(FRYS / "model_inputs.json.gz")["start"])
    i0 = (I_DAG - start).days
    nve = les(FRYS / "nve_spots_ranking.json.gz")["themes"]
    extra = les(FRYS / "nve_spots_extra.json.gz")["themes"]
    params = les(FRYS / "params.json")
    ec = Ecmwf()

    land = {s["id"]: "SE" if region_av(s["lat"], s["lon"]) is None else "NO" for s in spots}
    region = {s["id"]: region_av(s["lat"], s["lon"]) for s in spots}

    # warnings, as published: all regions with a place or a cell
    hentet = les(FX / "kilder/varsom/normal_hentet.json")
    raa = {}
    for r in sorted({int(k.split("_")[0]) for k in hentet}):
        raa[r] = {lang: {dt.date.fromisoformat(w["ValidFrom"][:10]): w for w in les(FX / f"kilder/varsom/normal_{r}_{n}.json")}
                  for lang, n in (("nb", 1), ("en", 2))}

    steder, prognose, profiler, celler, publisert = [], {}, {}, {}, []
    for s in spots:
        key = (s["navn"], s["omrade"])
        r, m = rank.get(key), inn.get(key)
        hs = [v["z"] for v in s["heng"].values() if v["ha"] and v["z"] is not None]
        steder.append({"id": s["id"], "navn": s["navn"], "type": s["type"], "omrade": s["omrade"], "land": land[s["id"]],
                       "lat": s["lat"], "lon": s["lon"], "status": "sjekkes",
                       **({"merknad": s["sjekk"]} if s["sjekk"] else {}), "parkering": None, "omtale": None, "anlegg": None,
                       "vinterstengt": None, "hensyn": [], "stengt": [], "kilder": [], "kontrollert": None,
                       "topp": s["topp_dem"], "skiHoyde": [min(hs), max(hs)] if hs else [s["topp_dem"], s["topp_dem"]],
                       "heng": {k: v["ha"] for k, v in s["heng"].items()}, "kjoretid": None, "varsomRegion": region[s["id"]]})
        hoyde = r["z"] if r else s["topp_dem"]
        dager = []
        for q, dato in enumerate(DAGER):
            fare = fare_for(region[s["id"]], dato, raa)
            if not r:
                dager.append(tom_dag(dato, fare, s["type"]))
                continue
            i, cell = i0 + q, str(m["cell"])
            ny = extra["sdfsw"][cell][1]
            rrl = extra["rrl"][cell][1]
            vaer = ec.ved(s["lat"], s["lon"], hoyde, dato) or {"temp": None, "vind": None, "vindFra": None, "sky": None}
            sd = nve["sd"][cell][1][i]
            sjanse = int(round(r["p"][q] * 100))
            d = {"dato": str(dato), "fare": fare, "vent": None, "losSno": r["pool"][q],
                 "sale": heltall(None if sd is None else sd * (1 + 0.0006 * (m["z"] - m["z_cell"]))),
                 "nysno24": avrund(ny[i]), "nysno72": None if None in ny[i - 2:i + 1] else avrund(sum(ny[i - 2:i + 1])),
                 "nysnoDag": avrund(ny[i + 1]) if i + 1 < len(ny) else None, **vaer, "sprik": None}
            mest = max((x for x in (ny[i], ny[i + 1] if i + 1 < len(ny) else None) if x is not None), default=0)
            regn = max((x for x in (rrl[i], rrl[i + 1] if i + 1 < len(rrl) else None) if x is not None), default=0)
            if mest >= 30:                                                            # SAFETY rule 5
                d["vent"] = "mye-nysno"
            elif mest >= 20 and (vaer["vind"] is None or vaer["vind"] > 10):
                d["vent"] = "nysno-og-vind"
            elif regn >= 1 and (sd or 0) > 0:
                d["vent"] = "regn-pa-sno"
            d["grunner"] = grunner(d, rrl[i])
            d.update(sjanse=sjanse, modus={"pudder": sjanse, "blatur": None, "stormdag": None, "varfore": None},
                     rangering=rangering(fare, s["type"], True, q <= 1))
            dager.append(d)
        prognose[s["id"]] = {"hoyde": hoyde, "dager": dager}
        publisert += [x["fare"]["publisert"] for x in dager if x["fare"]["publisert"]]
        if r:
            assert dager[0]["sale"] == r["base"], (s["id"], dager[0]["sale"], r["base"])
            celler.setdefault(m["cell"], {"p": [d["sjanse"] for d in dager], "z": m["z_cell"]})

        # profile strip: 6 days back, today, 8 ahead
        lag_dager = []
        states = model.run(m["rr"], m["tm"], m["sd"], m["wind"], m["z_cell"], m["z"], params) if m else None
        for q in range(-6, 9):
            lag = None
            if states:
                st, ny = states[i0 + q], extra["sdfsw"][str(m["cell"])][1][i0 + q]
                total = int(round(st["base"]))
                los = min(total, int(round(st["pool"])))
                nysno = min(los, int(round(ny or 0)))
                lag = [{"type": t, "cm": c} for t, c in (("gammel", total - los), ("los", los - nysno), ("nysno", nysno)) if c > 0]
            lag_dager.append({"dato": str(I_DAG + dt.timedelta(q)), "prognose": q > 0, "lag": lag, "spenn": None})
        profiler[s["id"]] = lag_dager

    # observations: last 5 days
    obs = []
    for o in les(FX / "kilder/regobs/sok_14_dogn.json"):
        x, sted, tid = o["SnowSurfaceObservation"], o["ObsLocation"], dt.datetime.fromisoformat(o["DtObsTime"])
        if not x or tid.astimezone(OSLO).date() < I_DAG - dt.timedelta(4) or tid.astimezone(OSLO).date() > I_DAG:
            continue
        naer = []
        for s in spots:
            km = math.hypot((s["lat"] - sted["Latitude"]) * 111.2,
                            (s["lon"] - sted["Longitude"]) * 111.2 * math.cos(math.radians(sted["Latitude"])))
            if km <= 10:
                naer.append({"sted": s["id"], "km": round(km, 1)})
        obs.append({"id": o["RegId"], "tid": z(tid), "lat": round(sted["Latitude"], 5), "lon": round(sted["Longitude"], 5),
                    "hoyde": sted["Height"], "region": sted["ForecastRegionTID"] or None,
                    "fore": x["SkiConditionsTID"] // 10 if x["SkiConditionsTID"] else None,
                    "overflate": x["SnowSurfaceName"] if x["SnowSurfaceTID"] else None,
                    "nysno24": None if x["NewSnowDepth24"] is None else round(x["NewSnowDepth24"] * 100),
                    "snodybde": None if x["SnowDepth"] is None else round(x["SnowDepth"] * 100),
                    "lenke": f"https://regobs.no/Registration/{o['RegId']}", "naer": sorted(naer, key=lambda n: n["km"])})

    # terrain cells: only the cells the prototype ranked a place in; value = that place's chance
    bak = Transformer.from_crs(25833, 4326, always_xy=True)
    gts = sorted(celler)
    creg = []
    for c in gts:
        lon, lat = bak.transform((c % 1195) * 1000 - 74500, 7999500 - (c // 1195) * 1000)
        creg.append(region_av(lat, lon) or 9001)

    regioner = sorted(set(raa) & ({v for v in region.values() if v} | set(creg)))
    varsom_regioner = []
    for r in regioner:
        dager = []
        for dato in DAGER:
            nb, en = raa[r]["nb"].get(dato), raa[r]["en"].get(dato)
            vurdert = nb is not None and nb["DangerLevel"] != "0"
            dager.append({"dato": str(dato), "fare": fare_for(r, dato, raa), "varselId": nb["RegId"] if vurdert else None,
                          "nesteVarsel": oslo(nb["NextWarningTime"]) if vurdert else None,
                          "nb": varsom_tekst(nb) if vurdert else None, "en": varsom_tekst(en) if vurdert and en else None})
        varsom_regioner.append({"id": r, "navn": REG_NAVN[r][0], "type": REG_NAVN[r][1], "hentet": hentet[f"{r}_1"], "dager": dager})

    varsom_hentet = min(x["hentet"] for x in varsom_regioner)
    siste = max([HENTET_FRYS, HENTET_REGOBS, *hentet.values()])
    kjort = z(dt.datetime.fromisoformat(siste).replace(second=0) + dt.timedelta(minutes=1))
    modell = "fixture-prototype-v0"

    def kilde(i, h, utgitt=None, feil=None):
        return {"id": i, "ok": h is not None, "hentet": h, "utgitt": utgitt, "feil": feil}

    ut = FX / "web/normal"
    shutil.rmtree(ut, ignore_errors=True)
    skriv(ut / "meta.json", {"kontrakt": 1, "kjort": kjort, "modell": modell, "fixture": True, "kilder": [
        kilde("nve-gts", HENTET_FRYS), kilde("ecmwf", HENTET_FRYS, "2026-12-31T00:00:00Z"),
        kilde("met", None, feil="not in the frozen inputs"), kilde("varsom", varsom_hentet, max(publisert)),
        kilde("regobs", HENTET_REGOBS)]})
    skriv(ut / "steder.json", steder)
    skriv(ut / "prognose.json", {"kjort": kjort, "modell": modell, "dager": [str(d) for d in DAGER], "steder": prognose})
    skriv(ut / "varsom.json", {"kjort": kjort, "kreditering": KREDIT, "regioner": varsom_regioner})
    skriv(ut / "obs.json", {"kjort": kjort, "observasjoner": sorted(obs, key=lambda o: o["tid"], reverse=True)})
    skriv(ut / "treff.json", {"oppdatert": kjort, "modell": modell, "bakprove": [], "regioner": [], "varsler": [], "bom": [], "pastander": []})
    for i, lag in profiler.items():
        skriv(ut / "profil" / f"{i}.json", {"id": i, "kjort": kjort, "dager": lag})
    versjon = "fixture-2026-12-31"
    n = len(gts)
    skriv(ut / "celler.json", {"kjort": kjort, "versjon": versjon, "antall": n, "dager": [str(d) for d in DAGER]})
    (ut / "celler.bin").write_bytes(bytes(celler[c]["p"][q] for q in range(len(DAGER)) for c in gts))
    (ut / f"celler-index.{versjon}.bin").write_bytes(
        struct.pack(f"<{n}I", *gts) + struct.pack(f"<{n}H", *(celler[c]["z"] for c in gts)) + struct.pack(f"<{n}H", *creg) + bytes(8 * n))


# ───────── Synthetic sets ─────────

KJORT = "2026-12-31T11:00:00Z"       # synthetic sets: tests use the clock 2026-12-31T12:00:00Z
NA = dt.datetime(2026, 12, 31, 12, tzinfo=UTC)
MODELL = "fixture-syntetisk"


def meta(kjort=KJORT, hentet=None, **overstyr):
    hentet = hentet or kjort
    kilder = []
    for i in ("nve-gts", "ecmwf", "met", "varsom", "regobs"):
        h = overstyr.get(i.replace("-", "_"), hentet)
        kilder.append({"id": i, "ok": h is not None, "hentet": h, "utgitt": None, "feil": None if h else "never fetched"})
    return {"kontrakt": 1, "kjort": kjort, "modell": MODELL, "fixture": True, "kilder": kilder}


def sted(i, navn, type_, region, punkt=SNOTA, land="NO", omrade="Syntetisk"):
    return {"id": i, "navn": navn, "type": type_, "omrade": omrade, "land": land, "lat": punkt[0], "lon": punkt[1], "status": "sjekkes",
            "merknad": "Synthetic test place, not a real one", "parkering": None, "omtale": None,
            "anlegg": SYNT_LENKE if type_ == "heis" else None, "vinterstengt": None, "hensyn": [], "stengt": [], "kilder": [],
            "kontrollert": None, "topp": 1500, "skiHoyde": [900, 1400], "heng": {"N": 40, "Ø": 25}, "kjoretid": None,
            "varsomRegion": region}


def synt_fare(status, niva, region, dato, kjort=KJORT):
    if status == "utenfor-norge":
        return {"status": status, "niva": None, "region": None, "publisert": None, "lenke": "https://lavinprognoser.se/"}
    pub = z(dt.datetime.fromisoformat(kjort) - dt.timedelta(hours=20)) if status in ("varslet", "tendens") else None
    return {"status": status, "niva": niva if pub else None, "region": region, "publisert": pub, "lenke": SYNT_LENKE}


def synt_dag(dato, fare, type_, mangler_dag=True, **over):
    d = {"dato": str(dato), "fare": fare, "vent": None, "losSno": 18, "sale": 110, "nysno24": 8, "nysno72": 21, "nysnoDag": 2,
         "temp": -7.0, "vind": 3.5, "vindFra": 220, "sky": 40, "sprik": "enig",
         "grunner": [{"kode": "NYSNO", "retning": "for", "tall": 21}], "sjanse": 70,
         "modus": {"pudder": 70, "blatur": 55, "stormdag": 30, "varfore": None}}
    d.update(over)
    d["rangering"] = rangering(fare, type_, d["sjanse"] is not None, mangler_dag)
    if d["sjanse"] is None:
        d["modus"] = {"pudder": None, "blatur": None, "stormdag": None, "varfore": None}
    else:
        d["modus"] = {**d["modus"], "pudder": d["sjanse"]}
    return d


def sett(mappe, steder, prognose, dager, regioner, m=None):
    """regioner: {id: (navn, type, [fare per day])}"""
    m = m or meta()
    kjort = m["kjort"]
    skriv(mappe / "meta.json", m)
    skriv(mappe / "steder.json", steder)
    skriv(mappe / "prognose.json", {"kjort": kjort, "modell": MODELL, "dager": [str(d) for d in dager], "steder": prognose})
    regs = []
    for r, (navn, type_, farer) in regioner.items():
        rd = []
        for dato, f in zip(dager, farer):
            tekst = None
            if f["status"] in ("varslet", "tendens"):
                problemer = [] if f["status"] == "tendens" else [
                    {"type": "Fokksnø (flakskred)", "arsak": None, "sannsynlighet": None, "utloser": None, "storrelse": None,
                     "utbredelse": None, "himmelretninger": ["N", "NØ", "Ø"], "hoyde": {"type": "over", "fra": 800}}]
                tekst = {"nivaNavn": None, "hovedbudskap": f"Syntetisk varseltekst, faregrad {f['niva']}.", "nodvarsel": None,
                         "rad": [], "problemer": problemer}
            rd.append({"dato": str(dato), "fare": f, "varselId": None, "nesteVarsel": None, "nb": tekst, "en": None})
        regs.append({"id": r, "navn": navn, "type": type_, "hentet": None if farer[0]["status"] == "mangler" else m["kilder"][3]["hentet"], "dager": rd})
    skriv(mappe / "varsom.json", {"kjort": kjort, "kreditering": KREDIT, "regioner": regs})
    skriv(mappe / "obs.json", {"kjort": kjort, "observasjoner": []})
    skriv(mappe / "treff.json", {"oppdatert": kjort, "modell": MODELL, "bakprove": [], "regioner": [], "varsler": [], "bom": [], "pastander": []})


TYPER = ("tur", "heis", "bratt")
# case id: (status for today and tomorrow, level, region type, extra day fields)
SAKER = {
    **{f"varslet-{n}": ("varslet", n, "A", {}) for n in range(1, 6)},
    **{f"tendens-{n}": ("tendens", n, "A", {}) for n in range(1, 6)},
    "ikke-vurdert": ("ikke-vurdert", None, "A", {}), "b-region": ("ikke-vurdert", None, "B", {}),
    "sverige": ("utenfor-norge", None, None, {}), "mangler": ("mangler", None, "A", {}),
    "vent-mye-nysno": ("varslet", 2, "A", {"vent": "mye-nysno", "nysno24": 35, "nysno72": 48, "nysnoDag": 10,
                                           "grunner": [{"kode": "NYSNO", "retning": "for", "tall": 48}]}),
    "vent-nysno-og-vind": ("varslet", 2, "A", {"vent": "nysno-og-vind", "nysno24": 22, "nysno72": 31, "vind": 12.5,
                                               "grunner": [{"kode": "NYSNO", "retning": "for", "tall": 31},
                                                           {"kode": "VINDSKADE", "retning": "mot", "tall": 12.5, "vindFra": "SV"}]}),
    "vent-regn-pa-sno": ("varslet", 2, "A", {"vent": "regn-pa-sno", "temp": 2.5, "grunner": [{"kode": "REGN", "retning": "mot", "tall": 9}]}),
}


def sikkerhet():
    """One place of each type per case. The rangering fields are the expected table (§10), written by rangering()."""
    ut = FX / "web/sikkerhet"
    shutil.rmtree(ut, ignore_errors=True)
    steder, prognose, regioner = [], {}, {}
    for n, (sak, (status, niva, rtype, extra)) in enumerate(SAKER.items()):
        region = None if status == "utenfor-norge" else 9101 + n       # synthetic region ids: one status each
        farer = []
        for q, dato in enumerate(DAGER):
            if status == "utenfor-norge":
                farer.append(synt_fare(status, None, None, dato))
            elif q == 0 or (q == 1 and status in ("varslet", "mangler", "ikke-vurdert", "tendens")):
                farer.append(synt_fare(status, niva, region, dato))
            else:                                                      # beyond the published warnings
                farer.append(synt_fare("ikke-vurdert", None, region, dato))
        if region:
            regioner[region] = (f"Syntetisk {sak}", rtype, farer)
        for type_ in TYPER:
            i = f"{sak}-{type_}"
            steder.append(sted(i, f"Syntetisk {sak} ({type_})", type_, region, ARESKUTAN if sak == "sverige" else SNOTA,
                               "SE" if sak == "sverige" else "NO"))
            prognose[i] = {"hoyde": 1300, "dager": [synt_dag(d, farer[q], type_, q <= 1, **extra) for q, d in enumerate(DAGER)]}
    sett(ut, steder, prognose, DAGER, regioner)
    # Age variants of the same run: swap in one of these for meta.json. Same kjort, older sources.
    for timer in (11, 13, 29, 31):
        gammel = z(NA - dt.timedelta(hours=timer))
        skriv(ut / "alder" / f"meta-{timer}t.json", meta(hentet=gammel))
        skriv(ut / "alder" / f"meta-bare-varsom-{timer}t.json", meta(varsom=gammel))
    skriv(ut / "alder" / "meta-varsom-aldri.json", meta(varsom=None))
    skriv(ut / "alder" / "meta-nve-aldri.json", meta(nve_gts=None))
    skriv(ut / "alder" / "meta-bare-met-og-regobs-31t.json", meta(met=z(NA - dt.timedelta(hours=31)), regobs=None))


def rart():
    ut = FX / "web/rart"
    shutil.rmtree(ut, ignore_errors=True)

    def enkel(navn, stedsnavn, dager=DAGER, m=None, dagfelt=lambda q, t: {}, omrade="Syntetisk",
              lag=(("gammel", 92), ("los", 10), ("nysno", 8))):
        steder, prognose = [], {}
        kjort = (m or meta())["kjort"]
        farer = [synt_fare("varslet" if q < 2 else "ikke-vurdert", 2, 9101, d, kjort) for q, d in enumerate(dager)]
        for n, sn in enumerate(stedsnavn):
            type_ = TYPER[n % 3]
            steder.append(sted(f"s{n}", sn, type_, 9101, omrade=omrade))
            prognose[f"s{n}"] = {"hoyde": 1300, "dager": [synt_dag(d, farer[q], type_, q <= 1, **dagfelt(q, type_))
                                                        for q, d in enumerate(dager)]}
        sett(ut / navn, steder, prognose, dager, {9101: ("Syntetisk region", "A", farer)}, m)
        # Profile strip: 6 days back, today, 8 ahead. [] = bare ground, None = missing data.
        rader = None if lag is None else [{"type": t, "cm": c} for t, c in lag]
        for i in prognose:
            skriv(ut / navn / "profil" / f"{i}.json", {"id": i, "kjort": kjort, "dager": [
                {"dato": str(dager[0] + dt.timedelta(q)), "prognose": q > 0, "lag": rader, "spenn": None} for q in range(-6, 9)]})

    tre = ["Syntetisk A", "Syntetisk B", "Syntetisk C"]
    enkel("daarlig-overalt", tre, dagfelt=lambda q, t: {"sjanse": 2, "losSno": 0, "nysno24": 0, "nysno72": 0, "temp": 3.0, "vind": 18.0,
                                                         "grunner": [{"kode": "MILDVAER", "retning": "mot", "tall": 3}],
                                                         "modus": {"pudder": 2, "blatur": 1, "stormdag": 5, "varfore": None}})
    enkel("ingen-sno", tre, lag=(), dagfelt=lambda q, t: {"sjanse": 0, "losSno": 0, "sale": 0, "nysno24": 0, "nysno72": 0, "nysnoDag": 0,
                                                           "grunner": [{"kode": "TYNT_DEKKE", "retning": "mot", "tall": 0}],
                                                           "modus": {"pudder": 0, "blatur": 0, "stormdag": 0, "varfore": None}})
    enkel("tre-meter", tre, lag=(("gammel", 180), ("los", 60), ("nysno", 60)),
          dagfelt=lambda q, t: {"sjanse": 95, "losSno": 120, "sale": 300, "nysno24": 60, "nysno72": 140, "vent": "mye-nysno",
                                "grunner": [{"kode": "NYSNO", "retning": "for", "tall": 140}]})
    ingen = {k: None for k in ("losSno", "sale", "nysno24", "nysno72", "nysnoDag", "temp", "vind", "vindFra", "sky", "sprik", "sjanse")}
    enkel("alt-null", tre, lag=None, dagfelt=lambda q, t: {**ingen, "grunner": []})
    # New Year: the run is 31 Dec 23:30 UTC, which is 1 January in Oslo, so "today" is NOT index 0.
    nytt = "2026-12-31T23:30:00Z"
    enkel("nyttaar", tre, m=meta(nytt), dagfelt=lambda q, t: {"sjanse": 40 + 5 * q})
    enkel("aeoaa", ["Ærøskåla", "Østre Åsnøse", "Blåbærhøa æøå ÆØÅ – et svært langt syntetisk navn på ett sted"], omrade="Ørnedalsfjøllå")
    enkel("ett-sted", ["Syntetisk A"])


# ───────── Illegal files ─────────

def ulovlige(skjema):
    """Each file is a valid one with exactly one thing wrong. The file name starts with the contract type."""
    base = FX / "web/sikkerhet"
    gyldig = {n: les(base / f"{n}.json") for n in ("meta", "prognose", "varsom", "steder", "treff")}
    gyldig["obs"] = {"kjort": KJORT, "observasjoner": [{"id": 1, "tid": KJORT, "lat": SNOTA[0], "lon": SNOTA[1], "hoyde": None,
                                                         "region": None, "fore": 3, "overflate": None, "nysno24": None,
                                                         "snodybde": None, "lenke": SYNT_LENKE, "naer": []}]}
    gyldig["celler"] = {"kjort": KJORT, "versjon": "fixture", "antall": 1, "dager": ["2026-12-31"]}
    typer = {"meta": "Meta", "prognose": "Prognose", "varsom": "VarsomFil", "obs": "ObsFil", "treff": "Treff", "celler": "CellerMeta",
             "steder": "Sted"}
    # Keep each file small: only what the mutations touch.
    gyldig["prognose"]["steder"] = {k: gyldig["prognose"]["steder"][k] for k in ("varslet-2-tur", "ikke-vurdert-tur", "sverige-tur")}
    gyldig["varsom"]["regioner"] = gyldig["varsom"]["regioner"][:1]
    gyldig["steder"] = gyldig["steder"][:1]
    gyldig["treff"]["pastander"] = [{"id": "p", "dom": "bevist", "tekst": {"nb": "x", "en": None}}]

    def dag(d, sak="varslet-2-tur", q=0):
        return d["steder"][sak]["dager"][q]

    feil = {
        "prognose-sjanse-97": lambda d: dag(d).update(sjanse=97),
        "prognose-ikke-vurdert-med-niva": lambda d: dag(d, "ikke-vurdert-tur")["fare"].update(niva=2),
        "prognose-rangert-uten-sjanse": lambda d: dag(d).update(sjanse=None, modus={k: None for k in dag(d)["modus"]}),
        "prognose-lokal-tid": lambda d: dag(d)["fare"].update(publisert="2026-12-30T16:00:00"),
        "prognose-mangler-felt": lambda d: dag(d).pop("sale"),
        "prognose-ukjent-felt": lambda d: dag(d).update(sikker=True),
        "prognose-utenfor-norge-med-region": lambda d: dag(d, "sverige-tur")["fare"].update(region=3022),
        "prognose-faktor-halv": lambda d: dag(d)["rangering"].update(faktor=0.5),
        "prognose-tall-som-tekst": lambda d: dag(d).update(temp="-7"),
        "meta-alder-i-fil": lambda d: d["kilder"][0].update(alder=3),
        "meta-fixture-usann": lambda d: d.update(fixture=False),
        "meta-ukjent-kilde": lambda d: d["kilder"][0].update(id="open-meteo"),
        "varsom-niva-6": lambda d: d["regioner"][0]["dager"][0]["fare"].update(niva=6),
        "varsom-niva-som-tekst": lambda d: d["regioner"][0]["dager"][0]["fare"].update(niva="2"),
        "obs-med-kallenavn": lambda d: d["observasjoner"][0].update(kallenavn="x"),
        "obs-fore-6": lambda d: d["observasjoner"][0].update(fore=6),
        "steder-ukjent-status": lambda d: d[0].update(status="kanskje"),
        "celler-uten-versjon": lambda d: d.pop("versjon"),
        "treff-ukjent-dom": lambda d: d["pastander"][0].update(dom="sikkert"),
    }
    ut = FX / "ulovlig"
    shutil.rmtree(ut, ignore_errors=True)
    for navn, odelegg in feil.items():
        t = navn.split("-")[0]
        v = validator(skjema, typer[t])
        assert v.is_valid(gyldig[t]), (navn, "base is not valid")
        d = copy.deepcopy(gyldig[t])
        odelegg(d)
        assert not v.is_valid(d), (navn, "was accepted")
        skriv(ut / f"{navn}.json", d)


# ───────── Validation and copies ─────────

def validator(skjema, type_):
    s = {"definitions": skjema["definitions"]}
    s.update({"type": "array", "items": {"$ref": "#/definitions/Sted"}} if type_ == "Sted" else {"$ref": f"#/definitions/{type_}"})
    return Draft7Validator(s)


def valider(skjema):
    typer = {"meta": "Meta", "prognose": "Prognose", "varsom": "VarsomFil", "obs": "ObsFil", "treff": "Treff", "celler": "CellerMeta",
             "steder": "Sted"}
    v = {t: validator(skjema, t) for t in [*typer.values(), "Profil"]}
    n = 0
    for f in sorted((FX / "web").rglob("*.json")):
        t = "Profil" if "profil" in f.parts else typer[f.stem.split("-")[0]]
        feil = next(v[t].iter_errors(les(f)), None)
        assert feil is None, (str(f.relative_to(FX)), list(feil.absolute_path), feil.message[:200])
        n += 1
    return n


def kopier():
    summer = dict(reversed(linje.split("  ./")) for linje in (FRYS / "SHA256SUMS").read_text().splitlines())
    for mappe, filer in (("prototype", ("model_inputs.json.gz", "ranking.json", "params.json", "calib.json")),
                         ("historikk", ("nve_history_obs.json.gz",))):
        (FX / mappe).mkdir(exist_ok=True)
        for f in filer:
            shutil.copyfile(FRYS / f, FX / mappe / f)
            assert hashlib.sha256((FX / mappe / f).read_bytes()).hexdigest() == summer[f], f


def main():
    skjema = les(ROT / "schema" / "kontrakt.schema.json")
    with contextlib.suppress(FileNotFoundError):
        (FX / ".DS_Store").unlink()
    normal()
    sikkerhet()
    rart()
    n = valider(skjema)
    ulovlige(skjema)
    kopier()
    print(f"{n} web files valid, {len(list((FX / 'ulovlig').glob('*.json')))} illegal files rejected")


if __name__ == "__main__":
    main()
