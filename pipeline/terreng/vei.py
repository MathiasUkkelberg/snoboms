"""Driving time Trondheim -> parking place, computed once and stored.

First source:  the public OSRM server (OpenStreetMap roads and speeds). This is the number we store.
Second source: the public Valhalla server. SAME road data, so it checks the speeds, not whether a road exists.
Closed roads:  every road object in NVDB with a yearly winter closure (type 107 "Vaerutsatt veg": Trollstigen,
               Sognefjellet, Valdresflye and the rest), plus Aursjoevegen from OpenStreetMap, which NVDB doesn't
               list (a private toll road). The route's geometry is tested against them, not its road names.
Both routers give ferry crossing time without waiting. No key, no account.
"""
from __future__ import annotations

import json
import time

import numpy as np
import requests
import shapely
from shapely import wkt
from shapely.geometry import LineString

from pipeline.kilder.nett import UA

from pipeline.terreng.dem import FRA_UTM, TIL_UTM, hent

# Kartverket's place name register: Torvet (Torg) in Trondheim, stedsnummer 414718
START = (63.43029, 10.39562)
OSRM = "https://router.project-osrm.org/route/v1/driving/"
VALHALLA = "https://valhalla1.openstreetmap.de/route"
NVDB = "https://nvdbapiles.atlas.vegvesen.no/vegobjekter/api/v4/vegobjekter/107"
OVERPASS = "https://overpass-api.de/api/interpreter"
MAKS_AVVIK = 0.15          # the two sources further apart than this: no number
MAKS_SNAPP = 500.0         # metres from the parking to the nearest road the router knows: further is not the parking
MIN_OVERLAPP = 150.0       # metres along a closed road before it counts as used (less is a junction)


def _til_utm(geom):
    """(lon, lat) geometry to UTM33."""
    return shapely.transform(geom, lambda p: np.column_stack(TIL_UTM.transform(p[:, 0], p[:, 1])))


def stengte_veier() -> list[tuple[str, object]]:
    """[(name, line in UTM33)] for every road that is closed through parts of the winter."""
    s_url, params = NVDB, {"inkluder": "egenskaper,geometri", "srid": "4326", "antall": 1000}
    ut = []
    while s_url:
        r = requests.get(s_url, params=params, timeout=90, headers={"User-Agent": UA, "X-Client": "snoboms", "Accept": "application/json"})
        r.raise_for_status()
        j, params = r.json(), None
        for o in j["objekter"]:
            e = {x["navn"]: x.get("verdi") for x in o.get("egenskaper", [])}
            if "Vinterstengt, fra dato" in e and "geometri" in o:
                navn = e.get("Navn") or f"NVDB 107/{o['id']}"
                # NVDB writes WGS84 as "latitude longitude"
                geom = shapely.force_2d(wkt.loads(o["geometri"]["wkt"]))
                geom = shapely.transform(geom, lambda p: p[:, ::-1])
                assert 4 < geom.bounds[0] < 32 and 57 < geom.bounds[1] < 72, "NVDB coordinate order has changed"
                ut.append((navn, _til_utm(geom)))
        neste = j["metadata"].get("neste")
        s_url = neste["href"] if neste and j["metadata"]["returnert"] else None
    assert any(n == "Trollstigen" for n, _ in ut) and any(n == "Valdresflye" for n, _ in ut), "NVDB list looks incomplete"

    q = '[out:json][timeout:60];way["highway"]["name"~"Aursjøveg",i](62.3,8.0,63.0,9.2);out geom qt;'
    veier = hent(OVERPASS, data={"data": q}).json()["elements"]
    assert veier, "Overpass gave no Aursjøvegen"
    ut += [("Aursjøvegen", _til_utm(LineString([(p["lon"], p["lat"]) for p in v["geometry"]]))) for v in veier]
    return ut


def brukte_stengte(koordinater: list, stengte: list) -> list[str]:
    """Names of closed roads the route (list of [lon, lat]) runs along."""
    rute = _til_utm(LineString(koordinater))
    lengde: dict[str, float] = {}
    for navn, linje in stengte:
        if not linje.envelope.buffer(100).intersects(rute.envelope):
            continue
        felles = rute.intersection(linje.buffer(20))
        if not felles.is_empty:
            lengde[navn] = lengde.get(navn, 0.0) + felles.length
    return sorted(n for n, m in lengde.items() if m >= MIN_OVERLAPP)


def osrm(lat: float, lon: float, gjennom: list = ()) -> dict:
    """gjennom: [(lat, lon)] the route must pass."""
    time.sleep(1.1)                                            # the demo server asks for at most one call a second
    punkter = [START, *gjennom, (lat, lon)]
    url = OSRM + ";".join(f"{o},{a}" for a, o in punkter)
    params = {"overview": "full", "geometries": "geojson", "steps": "true"}
    if gjennom:
        params["continue_straight"] = "true"
    j = hent(url, params=params).json()
    r = j["routes"][0]
    return {"timer": r["duration"] / 3600, "km": r["distance"] / 1000, "snapp_m": j["waypoints"][-1]["distance"],
            "ferge": any(s.get("mode") == "ferry" for leg in r["legs"] for s in leg["steps"]), "linje": r["geometry"]["coordinates"]}


def _polylinje6(s: str) -> list[list[float]]:
    """Valhalla's encoded line (precision 6) to [[lon, lat]]."""
    ut, i, verdi = [], 0, [0, 0]
    while i < len(s):
        for k in (0, 1):
            skift = r = 0
            while True:
                b = ord(s[i]) - 63
                i += 1
                r |= (b & 31) << skift
                skift += 5
                if b < 32:
                    break
            verdi[k] += ~(r >> 1) if r & 1 else r >> 1
        ut.append([verdi[1] / 1e6, verdi[0] / 1e6])
    return ut


def valhalla(lat: float, lon: float, gjennom: list = (), utelat: list = ()) -> dict:
    """gjennom: points the route must pass. utelat: points whose road may not be used (the winter route)."""
    time.sleep(1.1)
    punkter = [{"lat": START[0], "lon": START[1]}, *({"lat": a, "lon": o, "type": "through"} for a, o in gjennom), {"lat": lat, "lon": lon}]
    spm = {"locations": punkter, "costing": "auto"}
    if utelat:
        spm["exclude_locations"] = [{"lat": a, "lon": o} for a, o in utelat]
    t = hent(VALHALLA, params={"json": json.dumps(spm, separators=(",", ":"))}).json()["trip"]
    return {"timer": t["summary"]["time"] / 3600, "km": t["summary"]["length"],
            "linje": [p for leg in t["legs"] for p in _polylinje6(leg["shape"])]}


def punkter_pa(linje: list, stengte: list, navn: list[str]) -> list[tuple[float, float]]:
    """A few points (lat, lon) where the route runs on the named closed roads, to tell Valhalla what to avoid."""
    rute = _til_utm(LineString(linje))
    ut = []
    for n in navn:
        veg = shapely.union_all([g for m, g in stengte if m == n])
        felles = rute.intersection(veg.buffer(20))
        for del_ in getattr(felles, "geoms", [felles]):
            if del_.geom_type == "LineString" and del_.length >= 100:
                p = del_.interpolate(0.5, normalized=True)
                lon, lat = FRA_UTM.transform(p.x, p.y)
                ut.append((round(lat, 5), round(lon, 5)))
    return ut[:20]


def langs(linje: list, n: int = 7) -> list[tuple[float, float]]:
    """n points (lat, lon) evenly spaced by distance along a route of [lon, lat]."""
    utm = _til_utm(LineString(linje))
    ut = []
    for k in range(1, n + 1):
        p = utm.interpolate(k / (n + 1), normalized=True)
        lon, lat = FRA_UTM.transform(p.x, p.y)
        ut.append((round(lat, 5), round(lon, 5)))
    return ut


def vinterrute(lat: float, lon: float, a: dict, stengte: list) -> tuple[dict | None, list, list]:
    """(OSRM's fastest way without closed roads or None, the points Valhalla must avoid, the closed roads OSRM wanted).

    The public OSRM can't be told to leave a road out. So Valhalla, which can, proposes a way, and OSRM is asked
    for it through one point of that proposal at a time."""
    unngatt = brukte_stengte(a["linje"], stengte)
    utelat = punkter_pa(a["linje"], stengte, unngatt)
    b = valhalla(lat, lon, utelat=utelat)
    for _ in range(3):
        paa = brukte_stengte(b["linje"], stengte)
        if not paa:
            break
        unngatt = sorted(set(unngatt) | set(paa))
        utelat += punkter_pa(b["linje"], stengte, paa)
        b = valhalla(lat, lon, utelat=utelat)
    forslag = [osrm(lat, lon, [punkt]) for punkt in langs(b["linje"], 9)]
    apne = [f for f in forslag if not brukte_stengte(f["linje"], stengte)]
    return min(apne, key=lambda f: f["timer"], default=None), utelat, unngatt


def kjoretid(lat: float, lon: float, stengte: list) -> dict:
    """{"kjoretid": hours | None, "hvorfor_null": text | None, ...both sources...}

    OSRM's fastest route is stored, unless it uses a winter-closed road: then its fastest way around (vinterrute).
    No number if there is none, if the two disagree on the same road, or if Valhalla's OWN open route is more than
    15 % faster: then OSRM has probably missed a way (a ferry), and a filter on driving time would drop the place."""
    a = osrm(lat, lon)
    fri, unngatt, utelat = None, [], []
    if brukte_stengte(a["linje"], stengte):
        rundt, utelat, unngatt = vinterrute(lat, lon, a, stengte)
        a = rundt or a
    treff = brukte_stengte(a["linje"], stengte)
    b = valhalla(lat, lon, utelat=utelat)
    if abs(a["km"] - b["km"]) > 0.05 * a["km"]:
        # Valhalla chose another way (typically ferries, whose waiting neither counts). Compare like with like.
        fri, b = b, valhalla(lat, lon, langs(a["linje"]), utelat)
    avvik = abs(a["timer"] - b["timer"]) / min(a["timer"], b["timer"])
    lik_veg = abs(a["km"] - b["km"]) <= 0.05 * a["km"]
    hvorfor = None
    if treff:
        hvorfor = "fant ingen rute utenom vinterstengt veg: " + ", ".join(treff)
    elif a["snapp_m"] > MAKS_SNAPP:
        hvorfor = f"nærmeste veg i rutetjenesten er {a['snapp_m']:.0f} m fra parkeringen"
    elif not lik_veg:
        hvorfor = f"kildene fant ulike veger ({a['km']:.0f} og {b['km']:.0f} km)"
    elif avvik > MAKS_AVVIK:
        hvorfor = f"kildene spriker {avvik:.0%} på samme veg"
    elif fri is not None and not brukte_stengte(fri["linje"], stengte) and a["timer"] > (1 + MAKS_AVVIK) * fri["timer"]:
        hvorfor = (f"OSRM sin veg er {a['timer'] / fri['timer'] - 1:.0%} tregere enn Valhallas egen "
                   f"({a['km']:.0f} mot {fri['km']:.0f} km): kildene er uenige om hvilken veg som går")
    return {"kjoretid": None if hvorfor else round(a["timer"], 1), "hvorfor_null": hvorfor,
            "osrm_t": round(a["timer"], 2), "osrm_km": round(a["km"]), "valhalla_t": round(b["timer"], 2), "valhalla_km": round(b["km"]),
            "snapp_m": round(a["snapp_m"]), "ferge": a["ferge"], "unngatt": unngatt,
            "valhalla_egen_veg": None if fri is None else {"t": round(fri["timer"], 2), "km": round(fri["km"])}}
