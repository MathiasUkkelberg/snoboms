"""Builds web/sikkerhet, web/rart, ulovlig/, prototype/ and historikk/.

    .venv/bin/python tests/fixtures/lag_web.py

Needs ../inputs (outside the repo), so it runs on the build machine only; the output is committed. Every file is
validated against schema/kontrakt.schema.json, and every file in ulovlig/ must be rejected.
web/normal/ is NOT built here: it is the pipeline's own offline output,
    .venv/bin/python -m pipeline.kjor --ut tests/fixtures/web/normal --opptak tests/fixtures/pipeline --na 2026-12-31T15:45:00Z
"""
import contextlib
import copy
import datetime as dt
import gzip
import hashlib
import json
import shutil
import sys
from pathlib import Path

from jsonschema import Draft7Validator

sys.dont_write_bytecode = True
FX = Path(__file__).resolve().parent
ROT = FX.parents[1]                       # site/
INN = ROT.parent / "inputs"
FRYS = INN / "data" / "raw_2026-12-31"

UTC = dt.timezone.utc
I_DAG = dt.date(2026, 12, 31)
DAGER = [I_DAG + dt.timedelta(i) for i in range(9)]
KREDIT = "Varsler fra Snøskredvarslingen i Norge og www.varsom.no"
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
             "omrader": "OmraderFil", "steder": "Sted"}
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
    sikkerhet()
    rart()
    n = valider(skjema)
    ulovlige(skjema)
    kopier()
    print(f"{n} web files valid, {len(list((FX / 'ulovlig').glob('*.json')))} illegal files rejected")


if __name__ == "__main__":
    main()
