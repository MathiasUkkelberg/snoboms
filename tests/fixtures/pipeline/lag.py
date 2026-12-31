"""Builds tests/fixtures/pipeline/ (the recordings an offline run uses) from the freeze of 31 December 2026, the
recorded Varsom answers and the two place files in data-static/.

    .venv/bin/python tests/fixtures/pipeline/lag.py                  rebuild, keeping the recorded ensemble fields
    .venv/bin/python tests/fixtures/pipeline/lag.py --hent-ensemble  also fetch those again (live, ECMWF)

Needs ../inputs (outside the repo). The place files are frozen copies: a new approval must not change a test.
The freeze has no ensemble statistics, so spread and precipitation probabilities of the same run (31 December 00z)
were recorded from ECMWF's open data.
"""
import argparse
import datetime as dt
import gzip
import json
import sys
from pathlib import Path

import numpy as np

sys.dont_write_bytecode = True
UT = Path(__file__).resolve().parent
ROT = UT.parents[2]                       # site/
sys.path.insert(0, str(ROT))

from pipeline.kilder import ecmwf, nve  # noqa: E402
from pipeline.kilder.nett import Nett  # noqa: E402
from pipeline.kilder.opptak import les_ecmwf, skriv_ecmwf  # noqa: E402

FRYS = ROT.parent / "inputs" / "data" / "raw_2026-12-31"
UTC = dt.timezone.utc
I_DAG = dt.date(2026, 12, 31)
KJORING = dt.datetime(2026, 12, 31, tzinfo=UTC)
TEMAER = nve.TEMAER
FELT_VARSOM = ("RegId", "RegionId", "RegionName", "RegionTypeName", "DangerLevel", "DangerLevelName", "IsTendency", "ValidFrom",
               "PublishTime", "NextWarningTime", "MainText", "EmergencyWarning", "AvalancheAdvices", "AvalancheProblems")


def les(p: Path):
    opener = gzip.open if p.suffix == ".gz" else open
    with opener(p, "rt", encoding="utf-8") as f:
        return json.load(f)


def skriv_gz(p: Path, obj):
    tekst = json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode()
    p.write_bytes(gzip.compress(tekst, 9, mtime=0))


def steder():
    """Places that are both in the freeze (NVE cells and weather) and in the place files. The files are copied as they
    are, but for `merknad` (working notes, never published)."""
    celler = set(les(FRYS / "nve_spots_ranking.json.gz")["themes"]["rr"])
    spots = {s["id"] for s in les(FRYS / "spots.json")}
    terreng_na = {t["id"]: t for t in les(ROT / "data-static" / "steder-terreng.json")}
    fakta, terreng = [], []
    for f in les(ROT / "data-static" / "steder.json"):
        if f["status"] == "avvist" or f["id"] not in spots or f["id"] not in terreng_na:
            continue
        if any(str(c) not in celler for c in nve.blokk(f["lat"], f["lon"])):
            print(f"left out, moved away from the frozen cells: {f['id']}")
            continue
        f.pop("merknad", None)
        fakta.append(f)
        terreng.append(terreng_na[f["id"]])
    return fakta, terreng


def lag_nve(celler: set[str]):
    frys = [les(FRYS / "nve_spots_ranking.json.gz"), les(FRYS / "nve_spots_extra.json.gz")]
    themes, hoyde = {}, {}
    for t in TEMAER:
        kilde = next(k["themes"][t] for k in frys if t in k["themes"])
        themes[t] = {c: v[1] for c, v in sorted(kilde.items()) if c in celler}
        hoyde.update({c: v[0] for c, v in kilde.items() if c in celler})
    skriv_gz(UT / "nve.json.gz", {"start": frys[0]["start"], "hoyde": dict(sorted(hoyde.items())), "themes": themes})


def lag_varsom(regioner: set[int]):
    ut = {}
    for r in sorted(regioner):
        for nr in (1, 2):
            poster = les(ROT / "tests" / "fixtures" / "kilder" / "varsom" / f"normal_{r}_{nr}.json")
            ut[f"{r}_{nr}"] = [{k: v[k] for k in FELT_VARSOM if k in v} for v in poster]
    skriv_gz(UT / "varsom.json.gz", ut)


def ensemble_live() -> dict:
    """{(run, stream, step, field): packed field on the pipeline's grid}."""
    klient = ecmwf.Klient(Nett())
    krav = [k for k in ecmwf.behov(KJORING, I_DAG)[0] if k[1] == "enfo"]
    ut = {}
    for k in krav:
        felt = klient.felt(*k)
        assert felt is not None, k
        ut[f"{k[0]:%Y%m%d%H}", k[1], k[2], k[3]] = felt
        print(f"ensemble {len(ut)}/{len(krav)}", end="\r", flush=True)
    print()
    return ut


def lag_ecmwf(lat: list, lon: list, hent_ensemble: bool):
    grid, ekstra = np.load(FRYS / "ecmwf_grid.npz"), np.load(FRYS / "ecmwf_extra_grid.npz")
    la, lo = grid["LA"], grid["LO"]
    # only what the places need, with one grid point to spare
    r = np.flatnonzero((la >= min(lat) - 0.5) & (la <= max(lat) + 0.5))
    k = np.flatnonzero((lo >= min(lon) - 0.5) & (lo <= max(lon) + 0.5))
    tider = {dt.datetime.fromisoformat(str(t)).replace(tzinfo=UTC): i for i, t in enumerate(grid["times"])}

    r0 = int(np.abs(ecmwf.LA - la[r[0]]).argmin())
    k0 = int(np.abs(ecmwf.LO - lo[k[0]]).argmin())
    ferdig = UT / "ecmwf.bin.gz"
    if hent_ensemble or not ferdig.exists():
        enfo = {n: f[r0:r0 + len(r), k0:k0 + len(k)] for n, f in ensemble_live().items()}
    else:
        gla, glo, gammel = les_ecmwf(ferdig)
        assert np.array_equal(gla, la[r]) and np.array_equal(glo, lo[k]), "the grid changed: run --hent-ensemble"
        enfo = {n: f for n, f in gammel.items() if n[1] == "enfo"}

    ut = dict(enfo)
    for t, i in sorted(tider.items()):
        kjoring = KJORING if t >= KJORING else ecmwf.tolvte(t)
        navn = list(ecmwf.UVG)
        if t >= KJORING and t.hour == 12 and t < KJORING + dt.timedelta(9):
            navn += ecmwf.TT
        for n in navn:
            kilde = ekstra if n.startswith(("gh", "t9", "t8", "t7")) else grid
            verdier = kilde[n][i][np.ix_(r, k)].astype("float64")
            ut[f"{kjoring:%Y%m%d%H}", "oper", str(ecmwf.timer(t, kjoring)), n] = ecmwf.pakk(verdier, n)
    skriv_ecmwf(ferdig, la[r], lo[k], ut)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--hent-ensemble", action="store_true")
    a = ap.parse_args()
    fakta, terreng = steder()
    celler = {str(c) for f in fakta for c in nve.blokk(f["lat"], f["lon"])}
    (UT / "steder.json").write_text(json.dumps(fakta, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    (UT / "steder-terreng.json").write_text(json.dumps(terreng, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    lag_nve(celler)
    lag_varsom({t["varsomRegion"] for t in terreng if t["varsomRegion"]})
    lag_ecmwf([f["lat"] for f in fakta], [f["lon"] for f in fakta], a.hent_ensemble)
    stoerrelse = {f.name: f.stat().st_size for f in sorted(UT.iterdir()) if f.is_file()}
    print(f"{len(fakta)} places, {sum(f['status'] == 'godkjent' for f in fakta)} approved, {len(celler)} cells")
    print(stoerrelse, f"total {sum(stoerrelse.values()) / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
