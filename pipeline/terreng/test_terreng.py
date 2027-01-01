"""North is north, and the small rules around it. No network.

    .venv/bin/python -m pipeline.terreng.test_terreng      fetch the DEM clips again (live: Copernicus)
"""
import gzip
import json
import math
from pathlib import Path

import numpy as np
import pytest
from pyproj import Geod
from shapely.geometry import LineString

from pipeline.terreng import dem, helning, skog, steder, vei

FIX = Path(__file__).resolve().parent / "fixtures"
ROT = Path(__file__).resolve().parents[2]

# Three real mountains whose faces are stated in words by somebody else (read 31 December 2026).
# Position: Kartverket's place name register.
FJELL = {
    # no.wikipedia.org/wiki/Store_Trolltind: "mot nordøst faller fjellet nesten loddrett ned i Romsdalen" (the Troll Wall)
    "store-trolltinden": (62.48612, 7.71837),
    # no.wikipedia.org/wiki/Bispen_(fjell): "Bispens bratte nordvegg"
    "bispen": (62.46194, 7.64986),
    # no.wikipedia.org/wiki/Venjetindan: "den bratte vestveggen på Store Venjetinden"
    "store-venjetinden": (62.50753, 7.83967),
}


def les_klipp(navn: str) -> dem.Rute:
    m = json.loads((FIX / "klipp.json").read_text(encoding="utf-8"))[navn]
    z = np.frombuffer(gzip.decompress((FIX / f"{navn}.i16.gz").read_bytes()), "<i2").reshape(m["form"]) / 10.0
    return dem.Rute(z, m["x0"], m["y1"], m["r"])


def sider(navn: str) -> dict:
    """For the four quarters around the summit (by TRUE bearing): drop to the lowest cell, and where the steep cells face."""
    lat, lon = FJELL[navn]
    rute = les_klipp(navn)
    avvik = helning.nordavvik(lat, lon)
    s, a = helning.helning_retning(rute.z, rute.r, avvik)
    gx, gy = rute.xy()
    x, y = dem.TIL_UTM.transform(lon, lat)
    i = np.unravel_index(np.argmax(np.where(np.hypot(gx - x, gy - y) <= 200, rute.z, -9)), rute.z.shape)
    sx, sy = gx[0, i[1]], gy[i[0], 0]
    d = np.hypot(gx - sx, gy - sy)
    peiling = (np.degrees(np.arctan2(gx - sx, gy - sy)) - avvik) % 360
    ut = {}
    for side, c in zip("NØSV", (0, 90, 180, 270)):
        m = (d >= 50) & (d <= 500) & (np.abs((peiling - c + 180) % 360 - 180) <= 45)
        antall = np.bincount(helning.sektor(a[m & (s >= 35)]), minlength=8)
        ut[side] = {"fall": float(rute.z[i] - rute.z[m].min()), "helning": float(s[m].mean()),
                    "andel": {n: k / max(1, antall.sum()) for n, k in zip(helning.RETNINGER, antall)}}
    return ut


def andel(side: dict, *retninger: str) -> float:
    return sum(side["andel"][r] for r in retninger)


def test_troll_wall_faces_east():
    s = sider("store-trolltinden")
    assert s["Ø"]["fall"] > 1.7 * s["V"]["fall"]
    assert s["Ø"]["helning"] > s["V"]["helning"] + 10
    assert andel(s["Ø"], "NØ", "Ø", "SØ") > 0.8


def test_bispen_north_wall_faces_north():
    s = sider("bispen")
    assert s["N"]["fall"] > 1.5 * s["S"]["fall"]
    assert s["N"]["helning"] > s["S"]["helning"] + 10
    assert andel(s["N"], "NV", "N", "NØ") > 0.7


def test_venjetinden_west_wall_faces_west():
    s = sider("store-venjetinden")
    assert s["V"]["helning"] > 40
    assert andel(s["V"], "SV", "V", "NV") > 0.7


@pytest.mark.parametrize("lat,lon", [(62.2, 6.1), (63.4, 10.4), (63.0, 15.0), (65.8, 13.9)])
def test_a_plane_falling_to_true_north_faces_north(lat, lon):
    """The truth comes from the ellipsoid (a geodesic due north), not from the projection code under test."""
    x0, y0 = dem.TIL_UTM.transform(lon, lat)
    lon1, lat1, _ = Geod(ellps="WGS84").fwd(lon, lat, 0, 100)
    x1, y1 = dem.TIL_UTM.transform(lon1, lat1)
    nx, ny = (x1 - x0) / math.hypot(x1 - x0, y1 - y0), (y1 - y0) / math.hypot(x1 - x0, y1 - y0)
    r = dem.Rute(np.zeros((21, 21)), -262.5, 262.5, 25.0)
    gx, gy = r.xy()
    r.z = 1000 - 0.5 * (gx * nx + gy * ny)
    _, a = helning.helning_retning(r.z, r.r, helning.nordavvik(lat, lon))
    assert abs((a[10, 10] + 180) % 360 - 180) < 0.2
    if lon < 14:
        assert helning.nordavvik(lat, lon) > 1          # west of the central meridian the correction is not small


def test_cone_has_equal_hectares_each_way_and_the_right_side():
    r = dem.Rute(np.zeros((161, 161)), -2012.5, 2012.5, 25.0)
    gx, gy = r.xy()
    r.z = 1500 - np.hypot(gx, gy) * math.tan(math.radians(30))
    h = helning.heng(r, 0, 0, 0.0, radius=1200)
    ha = list(h["heng"].values())
    assert max(ha) - min(ha) < 0.03 * sum(ha) / 8 + 2
    s, a = helning.helning_retning(r.z, r.r)
    assert [helning.RETNINGER[helning.sektor(a[i, j])] for i, j in ((10, 80), (80, 150), (150, 80), (80, 10))] == ["N", "Ø", "S", "V"]
    assert h["klasser"]["30-35"] + h["klasser"]["25-30"] == pytest.approx(sum(ha), abs=8)


def test_sector_edges():
    assert [helning.RETNINGER[helning.sektor(g)] for g in (0, 22.4, 22.6, 337.4, 337.6, 180, 270)] == ["N", "N", "NØ", "NV", "N", "S", "V"]


def test_slope_range_and_lowest_height():
    r = dem.Rute(np.zeros((81, 81)), -1012.5, 1012.5, 25.0)
    gx, _ = r.xy()
    r.z = np.broadcast_to(2000 + gx * math.tan(math.radians(50)), (81, 81)).copy()      # too steep to count
    assert sum(helning.heng(r, 0, 0, 0.0)["heng"].values()) == 0
    r.z = np.broadcast_to(100 + gx * math.tan(math.radians(25)) * 0.1, (81, 81)).copy()  # too flat and too low
    assert helning.heng(r, 0, 0, 0.0)["skiHoyde"] is None


def test_lowest_threshold_that_joins_two_points():
    r = dem.Rute(np.zeros((60, 60)), 0, 600, 10.0)
    gx, _ = r.xy()
    r.z = np.broadcast_to(np.clip(gx - 300, 0, 40) * math.tan(math.radians(40)), (60, 60)).copy()    # a 40 degree step across the map
    assert 39 <= helning.laveste_terskel(r, (100, 300), (500, 300)) <= 41
    r.z[50:, :] = np.clip(gx - 100, 0, 400) * math.tan(math.radians(12))                             # a gentle way round
    r.z[50:, :] *= r.z[0, -1] / r.z[50, -1]
    assert helning.laveste_terskel(r, (100, 300), (500, 300)) < 40


def test_summit_search_follows_the_sourced_height():
    r = dem.Rute(np.zeros((200, 200)), 0, 2000, 10.0)
    gx, gy = r.xy()
    topp = lambda x, y, h: h - np.hypot(gx - x, gy - y) * 0.6       # noqa: E731
    r.z = np.maximum(topp(500, 1000, 900), topp(1500, 1000, 1100))
    assert steder.velg_topp(r, 560, 1000, False, None)[:3] == pytest.approx((495, 1005, 896), abs=10)
    assert steder.velg_topp(r, 560, 1000, False, 1100)[:3] == pytest.approx((1495, 1005, 1096), abs=10)
    assert steder.velg_topp(r, 560, 1000, True, 1100)[0] < 700          # a lift never moves to another summit


def test_a_shoulder_with_the_sourced_height_is_not_swapped_for_a_far_mountain():
    r = dem.Rute(np.zeros((300, 300)), 0, 3000, 10.0)
    gx, gy = r.xy()
    kjegle = lambda x, y, h: h - np.hypot(gx - x, gy - y) * 0.6     # noqa: E731
    r.z = np.maximum(kjegle(800, 1500, 1500), kjegle(2500, 1500, 1360))     # the named point climbs towards a higher neighbour
    x, y = 1035.0, 1495.0                                                   # its own cell is 1359 m
    assert steder.velg_topp(r, x, y, False, 1360) == pytest.approx((x, y, 1359, steder.PAA_PUNKTET), abs=1)


def test_closed_road_is_seen_and_a_crossing_is_not():
    veg = [("Stengt", vei._til_utm(LineString([(7.70, 62.45), (7.70, 62.47)])))]
    assert vei.brukte_stengte([[7.70, 62.44], [7.70, 62.48]], veg) == ["Stengt"]
    assert vei.brukte_stengte([[7.68, 62.46], [7.72, 62.46]], veg) == []


@pytest.mark.parametrize("a,b,egen,ventet", [
    (7.83, 7.21, 6.55, 6.6),        # melshornet: the ferry road is another and faster
    (2.8, 2.34, None, 2.8),         # areskutan: same road, the slower time
    (0.22, 0.36, None, 0.4),        # grakallen
    (2.99, 3.08, 3.07, 3.1),        # storviglen
])
def test_driving_time_rule(a, b, egen, ventet):
    assert vei.timer_vist(vei.velg_tid(a, b, True, egen)[0]) == ventet


@pytest.mark.parametrize("stengt,ubekreftet,ventet", [(False, False, 4.0), (True, False, 7.0), (False, True, 7.0)])
def test_an_own_route_on_a_closed_or_unconfirmed_road_is_not_adopted(monkeypatch, stengt, ubekreftet, ventet):
    lang, kort = [[7.0, 62.0], [7.0, 62.1]], [[7.5, 62.0], [7.5, 62.1]]
    paa_kort = [("Veg", vei._til_utm(LineString(kort)))]
    monkeypatch.setattr(vei, "osrm", lambda *a, **k: {"timer": 7.0, "km": 400, "snapp_m": 5, "ferge": False, "linje": lang})
    monkeypatch.setattr(vei, "valhalla", lambda lat, lon, gjennom=(), utelat=(): (
        {"timer": 6.0, "km": 400, "ferge": False, "linje": lang} if gjennom
        else {"timer": 4.0, "km": 300, "ferge": True, "linje": kort}))
    v = vei.kjoretid(62.1, 7.0, paa_kort if stengt else [], paa_kort if ubekreftet else [])
    assert v["kjoretid"] == ventet
    assert v["ferge"] is (ventet == 4.0)                                 # the ferry belongs to the route the number is from


def test_an_unconfirmed_road_on_osrms_route_is_stored_and_the_time_stays(monkeypatch):
    lang = [[7.0, 62.0], [7.0, 62.1]]
    veg = [("Veg", vei._til_utm(LineString(lang)))]
    rute = {"timer": 7.0, "km": 400, "snapp_m": 5, "ferge": True, "linje": lang}
    monkeypatch.setattr(vei, "osrm", lambda *a, **k: dict(rute))
    monkeypatch.setattr(vei, "valhalla", lambda *a, **k: dict(rute, timer=6.0, ferge=False))
    v = vei.kjoretid(62.1, 7.0, [], veg)
    assert v["kjoretid"] == 7.0 and v["ferge"] is True
    assert v["ubekreftet"] == {"osrm": ["Veg"], "valhalla": ["Veg"]}


def test_a_parking_on_a_closed_road_has_no_driving_time(monkeypatch):
    lang = [[7.0, 62.0], [7.0, 62.1]]
    veg = [("Stengt", vei._til_utm(LineString(lang)))]
    monkeypatch.setattr(vei, "osrm", lambda *a, **k: {"timer": 4.0, "km": 300, "snapp_m": 5, "ferge": False, "linje": lang})

    def ingen(*a, **k):
        raise vei.IngenRute

    monkeypatch.setattr(vei, "valhalla", ingen)
    v = vei.kjoretid(62.1, 7.0, veg, [])
    assert v["kjoretid"] is None and v["hvorfor_null"].endswith("Stengt")
    with pytest.raises(vei.IngenRute):                                    # without a closed road it is a fault, not "none"
        vei.kjoretid(62.1, 7.0, [], [])


def test_a_lift_point_that_is_not_a_summit_keeps_its_own_height(monkeypatch):
    sted = {"id": "a", "type": "bratt", "land": "NO", "lat": 62.40895, "lon": 7.19132}
    x, y = dem.TIL_UTM.transform(sted["lon"], sted["lat"])
    z = np.tile(np.arange(50.0) + 767, (50, 1))                              # the ground rises east of the point
    monkeypatch.setattr(dem, "kartverket", lambda x0, y0, x1, y1, r: dem.Rute(z, x - 25, y + 25, 1.0))
    v = steder.finn_topp(sted, 792.0, steder.er_heispunkt(sted, {"a": {"heispunkt": True}}))
    assert v["m"] == 792 and v["fra_navnepunkt_m"] == 0


def _bakke(grader: float, fot: float) -> dem.Rute:
    """A uniform slope rising northwards from `fot` metres, 25 m pixels."""
    n, r = 128, 25.0
    z = fot + np.tan(np.radians(grader)) * r * (n - 1 - np.arange(n))[:, None] * np.ones((1, n))
    return dem.Rute(z.astype("float32"), 0.0, n * r, r)


def test_skiable_forest_needs_trees_slope_height_and_nearness():
    r = _bakke(25.0, 200.0)
    alle, x, y = np.ones(r.z.shape), 1600.0, 1600.0
    v = skog.tell(r, alle, x, y)
    assert v["ha"] > 100 and 300 <= v["hoyde"] <= 900
    assert skog.tell(r, alle * 0.4, x, y) is None                          # under half of the pixel is forest
    assert skog.tell(_bakke(10.0, 200.0), alle, x, y) is None              # too flat
    assert skog.tell(_bakke(25.0, 1000.0), alle, x, y) is None             # above 900 m
    assert skog.tell(r, alle, x + 10_000, y) is None                       # further than 1.5 km
    halv = alle.copy()
    halv[:, :64] = 0
    assert skog.tell(r, halv, x, y)["ha"] == pytest.approx(v["ha"] / 2, rel=0.05)


def test_a_worldcover_box_over_a_tile_corner_is_put_together_from_four_tiles(monkeypatch):
    sett = []

    def les(navn, kol, rad, bredde, hoyde):
        sett.append(navn)
        assert 0 <= kol and kol + bredde <= 36_000 and 0 <= rad and rad + hoyde <= 36_000
        return np.full((hoyde, bredde), {"N60E009": 1, "N60E012": 2, "N63E009": 3, "N63E012": 4}[navn], "uint8")

    monkeypatch.setattr(skog, "_les", les)
    k, vest, nord = skog.klasser(11.99, 62.99, 12.02, 63.01)
    assert sorted(sett) == ["N60E009", "N60E012", "N63E009", "N63E012"]
    assert (vest, nord) == pytest.approx((11.99, 63.01), abs=1e-3)
    assert [k[0, 0], k[0, -1], k[-1, 0], k[-1, -1]] == [3, 4, 1, 2]       # north west, north east, south west, south east


def test_a_failed_worldcover_read_raises_and_never_means_no_forest(monkeypatch):
    def feil(*a):
        raise OSError("no answer")

    monkeypatch.setattr(skog, "_les", feil)
    x, y = dem.TIL_UTM.transform(12.2, 63.3)
    with pytest.raises(OSError):
        skog.treandel(dem.Rute(np.zeros((8, 8), "float32"), x, y, 25.0))


def test_stored_driving_times_follow_the_rule():
    grunnlag = json.loads(steder.GRUNNLAG.read_text(encoding="utf-8"))
    for sid, g in grunnlag.items():
        v = g.get("vei")
        if not v or v["kjoretid"] is None:
            continue
        e = v["valhalla_egen_veg"]
        lik = abs(v["osrm_km"] - v["valhalla_km"]) <= 0.05 * v["osrm_km"]
        t = vei.velg_tid(v["osrm_t"], v["valhalla_t"], lik, None if e is None or e["ikke_brukt_pga"] else e["t"])[0]
        assert v["regel"] == vei.REGEL and v["kjoretid"] == vei.timer_vist(t), sid


def test_committed_rows_match_the_place_file():
    fakta = json.loads((ROT / "data-static" / "steder.json").read_text(encoding="utf-8"))
    rader = json.loads((ROT / "data-static" / "steder-terreng.json").read_text(encoding="utf-8"))
    finnes = {f["id"] for f in fakta if f["status"] != "avvist"}
    ider = [r["id"] for r in rader]
    assert len(ider) == len(set(ider))
    assert set(ider) <= {f["id"] for f in fakta}
    land = {f["id"]: f["land"] for f in fakta}
    for r in rader:
        assert set(r["heng"]) == set(helning.RETNINGER) and r["skiHoyde"][0] <= r["skiHoyde"][1], r["id"]
        assert (r["varsomRegion"] is None) == (land[r["id"]] == "SE"), r["id"]
        assert ("ferje" in r) == (r["kjoretid"] is not None), r["id"]
        assert r["skog"] is None or (r["skog"]["ha"] > 0 and skog.LAVEST <= r["skog"]["hoyde"] <= skog.HOYEST), r["id"]
    if set(ider) != finnes:
        pytest.skip(f"steder.json has changed: run python -m pipeline.terreng.steder ({len(finnes - set(ider))} new)")


def lag_klipp():
    FIX.mkdir(exist_ok=True)
    meta = {}
    for navn, (lat, lon) in FJELL.items():
        x, y = dem.TIL_UTM.transform(lon, lat)
        r = dem.glo30(x, y, 700)
        (FIX / f"{navn}.i16.gz").write_bytes(gzip.compress(np.round(r.z * 10).astype("<i2").tobytes(), 9, mtime=0))
        meta[navn] = {"form": list(r.z.shape), "x0": r.x0, "y1": r.y1, "r": r.r}
    (FIX / "klipp.json").write_text(json.dumps(meta, indent=1) + "\n", encoding="utf-8")
    print("wrote", sorted(p.name for p in FIX.iterdir()))


if __name__ == "__main__":
    lag_klipp()
