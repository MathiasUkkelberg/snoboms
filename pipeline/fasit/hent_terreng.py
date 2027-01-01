"""Terrain at the rated observations, for dommer.py: which way the slope faces, how high the ridge is, and if it is forest.

    python -m pipeline.fasit.hent_terreng        # writes terreng_obs.json.gz

GLO-30 at 25 m and ESA WorldCover, through pipeline/terreng (which owns the download). Only derived numbers are kept. Never run by the
pipeline. The definitions were fixed before they were compared with any rating (1 January 2027); changing one means a new round.
"""
import gzip
import json
import os
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np

os.environ.setdefault("CPL_VSIL_CURL_CACHE_SIZE", "400000000")     # neighbours share blocks: read each one once

from pipeline.fasit.check_modell import les_historikk  # noqa: E402
from pipeline.fasit.hent_met import LAGER, vurderte  # noqa: E402
from pipeline.terreng import dem, helning, skog  # noqa: E402

UTDRAG = Path(__file__).with_name("terreng_obs.json.gz")
R = 25.0
FLATE = 2                 # the slope is the mean of (2·FLATE+1)² cells = 125 × 125 m: a GPS point is not more exact than that
RYGG = 1000.0             # m: the ridge is the highest point this near
SKOG_TIL = 1100.0         # m: no forest to look up above this


def terreng(z, r, avvik, x0, y1, x, y):
    """{helning, retning, klarhet, rygg, hoyde}. retning: the way the slope faces, degrees from true north. klarhet 0–1: length of the mean
    gradient over the mean length. 1 = every cell faces the same way, near 0 = a summit, a hollow or flat and bumpy ground."""
    gs, go = np.gradient(z.astype(float), r)
    rad, kol = int((y1 - y) // r), int((x - x0) // r)
    rute = np.s_[rad - FLATE:rad + FLATE + 1, kol - FLATE:kol + FLATE + 1]
    ms, mo = gs[rute].mean(), go[rute].mean()
    lengde = np.hypot(gs[rute], go[rute]).mean()
    yy, xx = np.ogrid[:z.shape[0], :z.shape[1]]
    naer = np.hypot((xx - kol) * r, (yy - rad) * r) <= RYGG
    return {"helning": round(float(np.degrees(np.arctan(np.hypot(ms, mo)))), 1), "retning": round(float((np.degrees(np.arctan2(-mo, ms)) - avvik) % 360), 1),
            "klarhet": round(float(np.hypot(ms, mo) / lengde), 3) if lengde else 0.0, "rygg": int(round(float(z[naer].max()))),
            "hoyde": int(round(float(z[rad, kol])))}


def en(o, finnes):
    lager = LAGER.parent / "terreng_obs" / f"{o['id']}.json"
    if lager.exists():
        return json.loads(lager.read_text())
    rute = dem.glo30(o["x"], o["y"], RYGG + 200, R, finnes)
    ut = terreng(rute.z, rute.r, float(helning.nordavvik(o["lat"], o["lon"])), rute.x0, rute.y1, o["x"], o["y"])
    if o["z"] <= SKOG_TIL:
        # share of tree cover in the same 125 × 125 m
        rad, kol = rute.celle(o["x"], o["y"])
        liten = dem.Rute(rute.z[rad - FLATE:rad + FLATE + 1, kol - FLATE:kol + FLATE + 1], rute.x0 + (kol - FLATE) * R, rute.y1 - (rad - FLATE) * R, R)
        ut["tre"] = round(float(skog.treandel(liten).mean()), 2)
    lager.write_text(json.dumps(ut))
    return ut


def main(argv):
    (LAGER.parent / "terreng_obs").mkdir(parents=True, exist_ok=True)
    obs = sorted((o for o, _ in vurderte(les_historikk())), key=lambda o: (int(o["lat"] * 3.5), int(o["lon"] * 1.75), o["lat"]))
    if "--antall" in argv:
        obs = obs[:int(argv[argv.index("--antall") + 1])]
    finnes = dem.glo30_ruter()
    with ThreadPoolExecutor(4) as p:
        svar = list(p.map(lambda o: en(o, finnes), obs))
    if "--antall" in argv:
        print(svar[:5])
        return 0
    ut = {str(o["id"]): s for o, s in sorted(zip(obs, svar), key=lambda p: p[0]["id"])}
    tekst = json.dumps({"kilde": "Derived values only. Heights: produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and "
                                 "Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved. Forest: © ESA "
                                 "WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) processed by ESA WorldCover consortium, CC BY 4.0.", "obs": ut}, separators=(",", ":"))
    UTDRAG.write_bytes(gzip.compress(tekst.encode(), 9, mtime=0))
    print(f"wrote {UTDRAG.name}: {len(ut)} points, {UTDRAG.stat().st_size / 1e3:.0f} kB")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
