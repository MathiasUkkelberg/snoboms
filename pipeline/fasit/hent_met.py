"""Weather from MET's MEPS archive at the rated observations. One extract for every question in dommer.py.

    python -m pipeline.fasit.hent_met            # fetches what is missing, then writes met_obs.json.gz
    python -m pipeline.fasit.hent_met --dager 2024-12-01,2026-05-10     # a pilot: fetches these days, writes nothing

One 00 UTC run per calendar day, lead times 0–21 h, 3-hourly: the closest to an analysis that the archive holds. Observation days and the
three days before. Every 4th grid point (10 km) for pressure levels, every 2nd (5 km) for the surface, interpolated to the point where
the skier stood. The boxes are thrown away at once; the values per day lie in .cache/met/ (ignored by git), so a stopped run goes on.
Never run by the pipeline. At most 3 requests at once.
"""
import datetime as dt
import gzip
import json
import math
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import requests

from pipeline.fasit.check_modell import OSLO, les_historikk
from pipeline.kilder.nett import UA

LAGER = Path(__file__).resolve().parents[2] / ".cache/met"
UTDRAG = Path(__file__).with_name("met_obs.json.gz")
URL = "https://thredds.met.no/thredds/dodsC/meps25epsarchive/{d:%Y/%m/%d}/meps_det_{f}_{d:%Y%m%d}T00Z.ncml"
NIVAA = (700, 800, 850, 925)                                  # hPa
TIMER = tuple(range(0, 24, 3))                                # UTC
SAMTIDIG, FOR = 3, 3                                          # requests at once · days before the observation
X0, Y0, STEG, NX, NY = -1060084.0, -1332517.9, 2500.0, 949, 1069
SENTRALMERIDIAN, KJEGLE = 15.0, math.sin(math.radians(63.3))
G = 9.80665


def grid_xy(lat, lon):
    """Position in the MEPS grid: metres in its Lambert projection (sphere, tangent at 63.3 N)."""
    r, n = 6371000.0, KJEGLE
    lat0 = math.radians(63.3)
    f = math.cos(lat0) * math.tan(math.pi / 4 + lat0 / 2) ** n / n
    rho = r * f / np.tan(np.pi / 4 + np.radians(lat) / 2) ** n
    rho0 = r * f / math.tan(math.pi / 4 + lat0 / 2) ** n
    t = n * np.radians(np.asarray(lon) - SENTRALMERIDIAN)
    return rho * np.sin(t), rho0 - rho * np.cos(t)


def til_nord(u, v, lon):
    """Wind along the grid's axes → true east and north. They differ by up to 8 degrees in our area. Tested against pyproj."""
    a = KJEGLE * np.radians(np.asarray(lon) - SENTRALMERIDIAN)
    return u * np.cos(a) + v * np.sin(a), v * np.cos(a) - u * np.sin(a)


def les_dods(b: bytes) -> dict:
    """{name: array} from a DAP2 answer that holds nothing but arrays of Float32 and Float64."""
    hode, _, data = b.partition(b"\nData:\n")
    if not data:
        raise ValueError("not a DAP2 answer")
    ut, i = {}, 0
    for type_, navn, dim in re.findall(r"(Float32|Float64) (\w+)((?:\[[^\]]+\])+);", hode.decode("ascii")):
        form = [int(x) for x in re.findall(r"= (\d+)\]", dim)]
        antall, d = math.prod(form), np.dtype(">f4" if type_ == "Float32" else ">f8")
        if int.from_bytes(data[i:i + 4], "big") != antall:
            raise ValueError(f"{navn}: wrong length")
        ut[navn] = np.frombuffer(data, d, antall, i + 8).reshape(form).astype(float)
        i += 8 + antall * d.itemsize
    if i != len(data):
        raise ValueError("bytes left over")
    return ut


def hent(d, fil, sporring):
    """The answer as arrays, or None when the archive doesn't have the file."""
    url = f"{URL.format(d=d, f=fil)}.dods?{sporring}".replace("[", "%5B").replace("]", "%5D")
    grunn = ""
    for k in range(4):
        try:
            r = requests.get(url, headers={"User-Agent": UA}, timeout=(10, 120))
            if r.status_code == 404:
                return None
            if r.status_code == 200:
                return les_dods(r.content)
            grunn = f"HTTP {r.status_code}"
        except (requests.RequestException, ValueError) as e:
            grunn = f"{type(e).__name__}: {str(e)[:80]}"
        time.sleep(5 * 2 ** k)
    raise RuntimeError(f"{d} {fil}: {grunn}")


def boks(x, y, hvert):
    """Index ranges (first, last) on multiples of `hvert` that hold all points with one grid step to spare."""
    def akse(v, null, antall):
        i = (np.asarray(v) - null) / STEG / hvert
        a, b = math.floor(i.min()) * hvert, (math.floor(i.max()) + 1) * hvert
        if a < 0 or b >= antall:
            raise ValueError("outside the grid")
        return a, b
    return akse(y, Y0, NY), akse(x, X0, NX)


def punkt(felt, rute, hvert, x, y):
    """Bilinear: (…, rows, columns) → (…, points)."""
    (y0, _), (x0, _) = rute
    fy, fx = ((y - Y0) / STEG - y0) / hvert, ((x - X0) / STEG - x0) / hvert
    j, i = np.floor(fy).astype(int), np.floor(fx).astype(int)
    a, b = fy - j, fx - i
    return (felt[..., j, i] * (1 - a) * (1 - b) + felt[..., j, i + 1] * (1 - a) * b
            + felt[..., j + 1, i] * a * (1 - b) + felt[..., j + 1, i + 1] * a * b)


def plasser(akse, verdier):
    """Where each wanted value lies. The archive changed from 39 to 67 times in 2025/26, so nothing is found by number."""
    ut = [int(np.argmin(np.abs(akse - v))) for v in verdier]
    if any(abs(akse[i] - v) > 1e-6 * abs(v) for i, v in zip(ut, verdier)):
        raise ValueError("a time or level is missing")
    return ut


def fyll_800(felt, nivaa):
    """(hours, levels, points) with all of NIVAA. A missing 800 hPa becomes the straight line between 700 and 850, the same share for wind and
    height, so that interpolating to a height gives what it would have given without the level."""
    if len(nivaa) == len(NIVAA):
        return felt
    v = math.log(800 / 700) / math.log(850 / 700)
    return np.insert(felt, 1, (1 - v) * felt[:, 0] + v * felt[:, 1], axis=1)


def en_dag(d, obs):
    """{id: {u v z (hours, levels), t sky (hours), flate}} for the observations that need day d. None = not in the archive."""
    lat, lon = (np.array([o[k] for o in obs], dtype=float) for k in ("lat", "lon"))
    x, y = grid_xy(lat, lon)
    null = dt.datetime(d.year, d.month, d.day, tzinfo=dt.UTC).timestamp()
    tider = [null + 3600 * t for t in TIMER]

    def omraade(rute, hvert):
        return "".join(f"[{a}:{hvert}:{b}]" for a, b in rute)

    akser = hent(d, "pl", "time,pressure"), hent(d, "sfc", "time")
    if None in akser:
        return None
    nivaa = [p for p in NIVAA if p != 800 or 800 in akser[0]["pressure"]]      # 31 January 2026 has no 800 hPa; any other hole stops the day
    it, ip = plasser(akser[0]["time"], tider), plasser(akser[0]["pressure"], nivaa)
    st = plasser(akser[1]["time"], tider)
    if len({b - a for a, b in zip(it, it[1:])}) != 1 or len({b - a for a, b in zip(st, st[1:])}) != 1:
        raise ValueError(f"{d}: uneven hours")
    rute = boks(x, y, 4)
    # The levels lie side by side on the axis, so one range holds them and nothing else
    if {b - a for a, b in zip(ip, ip[1:])} != {1}:
        raise ValueError(f"{d}: other levels than expected")
    t_pl = f"[{it[0]}:{it[1] - it[0]}:{it[-1]}][{ip[0]}:1:{ip[-1]}]" + omraade(rute, 4)
    pl = hent(d, "pl", ",".join(f"{v}.{v}{t_pl}" for v in ("x_wind_pl", "y_wind_pl", "geopotential_pl")))
    rute2 = boks(x, y, 2)
    t_s = f"[{st[0]}:{st[1] - st[0]}:{st[-1]}][0:1:0]" + omraade(rute2, 2)
    sfc = hent(d, "sfc", f"air_temperature_2m.air_temperature_2m{t_s},cloud_area_fraction.cloud_area_fraction{t_s},"
                         f"surface_geopotential.surface_geopotential[0:1:0][0:1:0]{omraade(rute2, 2)}")
    if pl is None or sfc is None:
        return None
    for navn, v in (pl | sfc).items():
        if not (np.isfinite(v).all() and np.abs(v).max() < 1e6):
            raise ValueError(f"{d}: {navn} has holes")
    gu, gv, gz = (fyll_800(punkt(pl[k], rute, 4, x, y), nivaa) for k in ("x_wind_pl", "y_wind_pl", "geopotential_pl"))
    u, v = til_nord(gu, gv, lon)
    t, sky, flate = (punkt(sfc[k], rute2, 2, x, y)[:, 0] for k in ("air_temperature_2m", "cloud_area_fraction", "surface_geopotential"))
    return {str(o["id"]): {"u": np.rint(10 * u[:, :, n]).astype(int).tolist(), "v": np.rint(10 * v[:, :, n]).astype(int).tolist(),
                           "z": np.rint(gz[:, :, n] / G).astype(int).tolist(), "t": np.rint(10 * (t[:, n] - 273.15)).astype(int).tolist(),
                           "sky": np.rint(100 * sky[:, n]).astype(int).tolist(), "flate": int(round(flate[0, n] / G))} for n, o in enumerate(obs)}


def vurderte(h):
    """[(observation, date in Oslo)], rated and inside a season: the same rows as check_modell.lag_rader."""
    ut = []
    for start, slutt in h["seasons"]:
        for o in h["observations"]:
            d = dt.datetime.fromisoformat(o["t"]).astimezone(OSLO).date()
            if o["ski"] and start <= d.isoformat() <= slutt:
                ut.append((o, d))
    return ut


def main(argv):
    LAGER.mkdir(parents=True, exist_ok=True)
    obs = vurderte(les_historikk())
    if len({o["id"] for o, _ in obs}) != len(obs):
        raise ValueError("observation ids aren't unique")
    trengs = {}
    for o, d in obs:
        for k in range(FOR + 1):
            trengs.setdefault(d - dt.timedelta(k), []).append(o)
    pilot = argv[argv.index("--dager") + 1].split(",") if "--dager" in argv else None
    dager = [dt.date.fromisoformat(x) for x in pilot] if pilot else sorted(trengs)
    mangler = [d for d in dager if not (LAGER / f"{d}.json").exists()]
    print(f"{len(obs)} ratings, {len(dager)} days, {len(mangler)} to fetch", flush=True)
    feil = []

    def jobb(d):
        try:
            svar = en_dag(d, trengs[d])
        except (RuntimeError, ValueError) as e:                # a broken day is reported and tried again next time
            feil.append(str(e))
            print(f"  {e}", flush=True)
            return
        midl = LAGER / f"{d}.tmp"
        midl.write_text(json.dumps(svar, separators=(",", ":")))
        midl.rename(LAGER / f"{d}.json")

    with ThreadPoolExecutor(SAMTIDIG) as p:
        for n, _ in enumerate(p.map(jobb, mangler), 1):
            if n % 50 == 0:
                print(f"  {n}", flush=True)
    if pilot or feil:
        return 1 if feil else 0
    ut, uten = {}, [str(d) for d in dager if json.loads((LAGER / f"{d}.json").read_text()) is None]
    lest = {d: json.loads((LAGER / f"{d}.json").read_text()) or {} for d in dager}
    for o, d in obs:
        i = str(o["id"])
        fire = [lest[d - dt.timedelta(k)].get(i) for k in range(FOR, -1, -1)]
        ut[i] = {"flate": next((x["flate"] for x in fire if x), None), "dager": [x and {k: x[k] for k in ("u", "v", "z", "t", "sky")} for x in fire]}
    innhold = {"kilde": "MET Norway, MEPS deterministic 00 UTC runs (meps25epsarchive), CC BY 4.0. Our interpolation to the observation points.",
               "enheter": "u v: 0.1 m/s towards true east and north · z: m above sea · t: 0.1 °C at 2 m above `flate` · sky: % · dager: D-3 … D",
               "nivaa": NIVAA, "timer": TIMER, "mangler": uten, "obs": ut}
    raa = json.dumps(innhold, separators=(",", ":"), ensure_ascii=False).encode()
    UTDRAG.write_bytes(gzip.compress(raa, 9, mtime=0))
    print(f"wrote {UTDRAG.name}: {UTDRAG.stat().st_size / 1e6:.2f} MB, {len(ut)} ratings, days not in the archive: {uten or 'none'}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
