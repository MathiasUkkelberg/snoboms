"""Gate check:treff (spec phase-3 WP9): the real forecast hits on "Treffer vi?", counted again with code of their own.

    python scripts/check_treff.py [--data <dir>] [--modul <treff.py>] [--regobs <regobs.py>]

1. The offline run's treff.json (.check/data). Its ratings are read from the recorded Regobs answer, its archive from the recorded
   folder, and hits and misses are counted here. kjor.py falls back to the back-test alone if anything fails, so the gate demands
   that real ratings WERE counted.
2. Built cases against pipeline/fasit/treff.py: 49 and 50 ratings, the limits of 2 km and 250 m, the cell where no place is near,
   midnight in Oslo, the same rating twice, what is a miss, which forecast a miss names, and that no name gets into the file.

Nothing from pipeline/ decides what is expected. --data checks other output, --modul an altered treff.py and --regobs an altered
reading of the Regobs answer: they prove it fails.
"""
import argparse
import datetime as dt
import gzip
import importlib.util
import json
import math
import struct
import sys
import tempfile
from pathlib import Path
from zoneinfo import ZoneInfo

from pyproj import Transformer

ROT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROT))
sys.dont_write_bytecode = True
OSLO = ZoneInfo("Europe/Oslo")
NA = dt.datetime(2026, 12, 31, 15, 45, tzinfo=dt.timezone.utc)          # the clock of the offline run (lag-utdata.mjs)
FORSTE = dt.date(2026, 12, 31)                                           # ratings count from the first archive day
REGIONER = {3018, 3019, 3020, 3021, 3022, 3023, 3024, 3025, 3028, 3043}
UTM = Transformer.from_crs(4326, 25833, always_xy=True)

feil: list[str] = []
testet = 0


def sjekk(ok: bool, hva: str) -> None:
    global testet
    testet += 1
    if not ok:
        feil.append(hva)


def km(a, b, c, d):
    """Great-circle distance, by the spherical law of cosines."""
    a, b, c, d = map(math.radians, (a, b, c, d))
    return 6371.0 * math.acos(min(1.0, math.sin(a) * math.sin(c) + math.cos(a) * math.cos(c) * math.cos(d - b)))


def gts(lat, lon):
    x, y = UTM.transform(lon, lat)
    return math.floor((8_000_000 - y) / 1000) * 1195 + math.floor((x + 75_000) / 1000)


def oslo_dato(tid):
    return dt.datetime.fromisoformat(tid).astimezone(OSLO).date()


# ───────────────────────── 1. The offline run, counted again ─────────────────────────

def innspilte():
    """The ratings of the recorded Regobs answer: our regions, a rating, from the first archive day, nothing from the future."""
    with gzip.open(ROT / "tests/fixtures/pipeline/regobs.json.gz", "rt", encoding="utf-8") as f:
        raa = json.load(f)
    ut = {}
    for o in raa:
        s, sted = o.get("SnowSurfaceObservation") or {}, o.get("ObsLocation") or {}
        kode, tid = s.get("SkiConditionsTID"), dt.datetime.fromisoformat(o["DtObsTime"])
        if kode not in (10, 20, 30, 40, 50) or sted.get("ForecastRegionTID") not in REGIONER:
            continue
        if not (FORSTE <= tid.astimezone(OSLO).date() and tid <= NA + dt.timedelta(hours=1)):
            continue
        h = sted.get("Height")
        ut[o["RegId"]] = {"id": o["RegId"], "tid": tid, "lat": sted["Latitude"], "lon": sted["Longitude"], "fore": kode // 10,
                          "region": sted["ForecastRegionTID"], "hoyde": h if isinstance(h, (int, float)) and 0 < h <= 2500 else None}
    return list(ut.values())


def arkivet(mappe):
    ut = {}
    for fil in sorted(mappe.glob("????/????-??-??.json")):
        celler = None
        for c in sorted(fil.parent.glob(f"{fil.stem}.celler.*.bin"))[:1]:
            celler = (c.name.split(".")[-2], c.read_bytes())
        ut[fil.stem] = (json.loads(fil.read_text(encoding="utf-8")), celler)
    return ut


def indeks(versjon):
    for mappe in ("web/public/terreng", "tests/fixtures/pipeline"):
        fil = ROT / mappe / f"celler-index.{versjon}.bin"
        if fil.exists():
            b = fil.read_bytes()
            n = len(b) // 9
            return {g: (i, h) for i, (g, h) in enumerate(zip(struct.unpack_from(f"<{n}I", b, 0), struct.unpack_from(f"<{n}H", b, 4 * n)))}
    return None


def par_av(vurderinger, arkiv, steder):
    """(rating, date shown, lead time, chance shown) for every rating and every archive file that has a number for it."""
    ut = []
    for o in vurderinger:
        if o["hoyde"] is None:
            continue
        dato = o["tid"].astimezone(OSLO).date().isoformat()
        naere = sorted((km(o["lat"], o["lon"], s["lat"], s["lon"]), s["id"], s["navn"]) for s in steder)
        for varslet, (dag, celler) in arkiv.items():
            if dato not in dag["dager"]:
                continue
            frem, sagt, navn = dag["dager"].index(dato), None, None
            for avstand, i, n in naere:
                s = dag["steder"].get(i)
                if avstand <= 2 and s and abs(s["hoyde"] - o["hoyde"]) <= 250 and s["sjanse"][frem] is not None:
                    sagt, navn = s["sjanse"][frem], n
                    break
            if sagt is None and celler and (ix := indeks(celler[0])):
                treff = ix.get(gts(o["lat"], o["lon"]))
                if treff and abs(treff[1] - o["hoyde"]) <= 250:
                    b = celler[1][frem * len(ix) + treff[0]] % 128
                    sagt = b if b <= 95 else None
            if sagt is not None:
                ut.append((o, varslet, frem, sagt, navn))
    return ut


def hele_kjoringen(data):
    treff = json.loads((data / "treff.json").read_text(encoding="utf-8"))
    steder = [s for s in json.loads((ROT / "data-static/steder.json").read_text(encoding="utf-8")) if s["status"] == "godkjent"]
    vurderinger = innspilte()
    par = par_av(vurderinger, arkivet(ROT / "tests/fixtures/pipeline/arkiv"), steder)
    sjekk(len(vurderinger) > 0, "no recorded rating in the offline run's days, so nothing real can be counted")
    sjekk(len(par) > 0, "no recorded rating matches the recorded archive, so nothing real can be counted")
    ventet = {}
    for o, _, frem, sagt, _ in par:
        ventet.setdefault(frem, []).append((sagt >= 50) == (o["fore"] >= 3))
    har = {r["dagerFrem"]: r for r in treff["varsler"]}
    sjekk(sorted(k for k, r in har.items() if r["n"]) == sorted(ventet),
          f"treff.json counts ratings for lead times {sorted(k for k, r in har.items() if r['n'])}, counted here {sorted(ventet)}")
    for frem, rett in ventet.items():
        r = har.get(frem)
        andel = round(100 * sum(rett) / len(rett), 1) if len(rett) >= 50 else None
        sjekk(r is not None and r["n"] == len(rett), f"lead {frem}: n {r and r['n']}, counted {len(rett)}")
        sjekk(r is not None and r["andelRett"] == andel, f"lead {frem}: andelRett {r and r['andelRett']}, counted {andel}")
    bom = {o["id"] for o, _, _, sagt, _ in par if (sagt >= 65 and o["fore"] <= 2) or (sagt <= 35 and o["fore"] >= 4)}
    sjekk(len(treff["bom"]) == min(10, len(bom)), f"{len(treff['bom'])} misses in the file, counted {len(bom)}")
    print(f"offline run: {len(vurderinger)} ratings, {len({p[0]['id'] for p in par})} matched, {len(bom)} clear misses")


# ───────────────────────── 2. Built cases ─────────────────────────

P = {"id": "prove", "navn": "Prøvetoppen", "lat": 62.5, "lon": 9.0, "status": "godkjent"}
D1 = dt.date(2027, 1, 10)
HEMMELIG = ("Kari Hemmelig", "skikari77", "Bak hytta til Ola", "Ring meg på 99999999")


def last(sti):
    spek = importlib.util.spec_from_file_location(f"{sti.stem}_under_prove", sti)
    modul = importlib.util.module_from_spec(spek)
    spek.loader.exec_module(modul)
    return modul


def arkivdag(dato, sjanse, modell, los=10, hoyde=1000, steder=None):
    rad = {"hoyde": hoyde, "sjanse": sjanse if isinstance(sjanse, list) else [sjanse] * 9, "losSno": [los] * 9}
    return {"dag": {"modell": modell, "dager": [str(dato + dt.timedelta(i)) for i in range(9)], "steder": steder or {"prove": rad}},
            "celler": None}


def vurdering(i, fore=3, dato=D1, kl="12:00:00", nord=0.0, hoyde=1000, lat=P["lat"], lon=P["lon"]):
    """`nord`: km north of the point. 1 degree of latitude is 111.195 km on the sphere used."""
    return {"id": i, "tid": f"{dato}T{kl}Z", "lat": lat + nord / 111.195, "lon": lon, "hoyde": hoyde, "region": 3022, "fore": fore,
            "overflate": None, "nysno24": None, "snodybde": None, "lenke": f"https://www.regobs.no/Registration/{i}"}


def tilfeller(sti, regobs_sti):
    t, regobs = last(sti), last(regobs_sti)
    modell = json.loads((ROT / "pipeline/modell/params.json").read_text(encoding="utf-8"))
    ny = modell["versjon"]
    with tempfile.TemporaryDirectory(dir=ROT / ".check") as navn:
        mappe = Path(navn)
        (mappe / "steder.json").write_text(json.dumps([P, {**P, "id": "nabo", "navn": "Avvist", "status": "avvist"}]), encoding="utf-8")
        t.STEDER, t.INDEKSER = mappe / "steder.json", (mappe,)
        t.BAKPROVE, t.DOMMER = (ROT / "pipeline/fasit" / n for n in ("bakprove.json", "dommer.json"))
        t.REGIONER = ROT / "web/public/terreng/regioner.json"

        def kjor(arkiv, vurderinger):
            ut = t.treff("2027-02-01T12:00:00Z", modell, arkiv, vurderinger)
            return ut, {r["dagerFrem"]: r for r in ut["varsler"]}

        def antall(arkiv, vurderinger, frem=0):
            return kjor(arkiv, vurderinger)[1].get(frem, {}).get("n", 0)

        ark = {str(D1): arkivdag(D1, 70, ny)}
        # 49 give no number, 50 give one: 30 of the 50 were rated Bra or better where we said 70 %.
        _, r = kjor(ark, [vurdering(i, 3 if i < 30 else 2) for i in range(49)])
        sjekk(r[0]["n"] == 49 and r[0]["andelRett"] is None, f"49 ratings: {r[0]}")
        _, r = kjor(ark, [vurdering(i, 3 if i < 30 else 2) for i in range(50)])
        sjekk(r[0]["n"] == 50 and r[0]["andelRett"] == 60.0, f"50 ratings, 30 right: {r[0]}")
        # 50 % counts as a yes, 49 % as a no.
        for sagt, andel in ((50, 100.0), (49, 0.0)):
            _, r = kjor({str(D1): arkivdag(D1, sagt, ny)}, [vurdering(i, 3) for i in range(50)])
            sjekk(r[0]["andelRett"] == andel, f"said {sagt}, rated Bra: andelRett {r[0]['andelRett']}")

        for nord, n in ((1.98, 1), (2.02, 0)):
            sjekk(antall(ark, [vurdering(1, nord=nord)]) == n, f"{nord} km from the place: expected {n} counted")
        for hoyde, n in ((1250, 1), (750, 1), (1251, 0), (749, 0), (None, 0)):
            sjekk(antall(ark, [vurdering(1, hoyde=hoyde)]) == n, f"height {hoyde} against a place at 1000: expected {n} counted")
        sjekk(antall(ark, [vurdering(1), vurdering(1)]) == 1, "the same rating twice is not counted once")

        # 23:30 UTC on 10 January is the 11th in Oslo: one day further ahead, and not the 10th.
        _, r = kjor(ark, [vurdering(1, kl="23:30:00")])
        sjekk(r.get(1, {}).get("n") == 1 and r.get(0, {}).get("n", 0) == 0, f"23:30 UTC is the next day in Oslo: {r}")

        # No place near: the 1 km cell the rating lies in, from the archive's own cell file, with the same height limit.
        langt = {"lat": 63.4, "lon": 11.0}
        g = gts(langt["lat"], langt["lon"])
        (mappe / "celler-index.abcdef01.bin").write_bytes(struct.pack("<2I2H", g, g + 1, 600, 600) + bytes(6))
        for byte, hoyde, n, bom in ((80, 600, 1, 80), (80 + 128, 600, 1, 80), (127, 600, 0, None), (80, 851, 0, None), (80, 850, 1, 80)):
            celle = {str(D1): {**arkivdag(D1, 70, ny), "celler": ("abcdef01", bytes([byte, 0]) * 9)}}
            ut, r = kjor(celle, [vurdering(1, fore=1, hoyde=hoyde, **langt)])
            sagt = ut["bom"][0]["sagt"] if ut["bom"] else None
            sjekk(r.get(0, {}).get("n", 0) == n and sagt == bom, f"cell byte {byte}, height {hoyde}: n {r.get(0)}, said {sagt}")

        # What is a miss: said 65 or more and rated Greit or worse, or said 35 or less and rated Veldig bra or better.
        for sagt, fore, er in ((65, 2, True), (64, 2, False), (65, 3, False), (35, 4, True), (36, 4, False), (35, 3, False)):
            ut, _ = kjor({str(D1): arkivdag(D1, sagt, ny)}, [vurdering(1, fore)])
            sjekk(bool(ut["bom"]) == er, f"said {sagt}, rated {fore}: {'a' if er else 'no'} miss expected, got {ut['bom']}")
        # One rating, two forecasts: the miss names the one made closest to the day.
        for rekke in (1, -1):
            to = dict(list({str(D1 - dt.timedelta(1)): arkivdag(D1 - dt.timedelta(1), 90, ny), str(D1): arkivdag(D1, 75, ny)}.items())[::rekke])
            ut, r = kjor(to, [vurdering(1, fore=1)])
            sjekk(len(ut["bom"]) == 1 and ut["bom"][0]["sagt"] == 75 and ut["bom"][0]["varsletDato"] == str(D1), f"closest forecast: {ut['bom']}")
            sjekk(r[0]["n"] == 1 and r[1]["n"] == 1, f"one rating counts once for each lead time: {r}")
        # The ten newest.
        ut, _ = kjor(ark, [vurdering(i, fore=1, kl=f"{i:02d}:00:00") for i in range(12)])
        sjekk([b["lenke"].rsplit("/", 1)[1] for b in ut["bom"]] == [str(i) for i in range(11, 1, -1)], "not the ten newest misses, newest first")

        # Soft snow: a number only from seven days of comparison.
        for dager, cm in ((6, None), (7, 4.0)):
            flere = {str(D1 + dt.timedelta(i)): arkivdag(D1 + dt.timedelta(i), 60, ny, los=10 if i % 2 == 0 else 14) for i in range(dager + 1)}
            _, r = kjor(flere, [])
            sjekk(r[1]["losSnoDager"] == dager and r[1]["losSnoAvvikCm"] == cm, f"{dager} days of soft snow: {r[1]}")

        # "denne-vinteren" shows its result only from 50 ratings of the running model, same day.
        for versjon, n, vises in ((ny, 49, False), (ny, 50, True), ("1-gammel00", 50, False)):
            ut, _ = kjor({str(D1): arkivdag(D1, 70, versjon)}, [vurdering(i, 3) for i in range(n)])
            tekst = next(p["tekst"]["nb"] for p in ut["pastander"] if p["id"] == "denne-vinteren")
            sjekk((f"{n} vurderinger var" in tekst) == vises, f"{n} ratings of {versjon}: {tekst[:90]}")

        # Back-test only when either is missing.
        for a, v in ((None, [vurdering(1)]), (ark, None)):
            ut, _ = kjor(a, v)
            sjekk(ut["varsler"] == [] and ut["bom"] == [] and ut["bakprove"], "no archive or no ratings must give the back-test alone")

        # No name gets through: a raw Regobs answer full of them, through the pipeline's own reading of it, into the file.
        raa = {"RegId": 9, "DtObsTime": f"{D1}T12:00:00+01:00", "NickName": HEMMELIG[1], "Author": {"Name": HEMMELIG[0]},
               "ObsLocation": {"Latitude": P["lat"], "Longitude": P["lon"], "Height": 1000, "ForecastRegionTID": 3022,
                               "LocationName": HEMMELIG[2]},
               "SnowSurfaceObservation": {"SkiConditionsTID": 10, "SnowSurfaceTID": 102, "SnowSurfaceName": "Skare",
                                          "Comment": HEMMELIG[3]}}
        post = regobs.les_post(raa)
        ut, r = kjor(ark, [post])
        tekst = json.dumps([post, ut], ensure_ascii=False)
        sjekk(r[0]["n"] == 1 and len(ut["bom"]) == 1, "the raw answer with names was not counted, so it proves nothing")
        for h in HEMMELIG:
            sjekk(h not in tekst, f"a name or free text reached the ratings or treff.json: {h}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", type=Path, default=ROT / ".check/data")
    ap.add_argument("--modul", type=Path, default=ROT / "pipeline/fasit/treff.py")
    ap.add_argument("--regobs", type=Path, default=ROT / "pipeline/kilder/regobs.py")
    a = ap.parse_args()
    (ROT / ".check").mkdir(exist_ok=True)
    hele_kjoringen(a.data.resolve())
    tilfeller(a.modul.resolve(), a.regobs.resolve())
    print(f"TESTET: {testet}")
    if feil:
        print("\n".join(feil[:40]), file=sys.stderr)
        sys.exit(1)


if __name__ == "__main__":
    main()
