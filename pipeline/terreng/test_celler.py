"""The terrain scan: the grid, the counting per cell, and the committed files. No network.

The committed-file tests read what `python -m pipeline.terreng.celler` wrote.
"""
import json
import math
from pathlib import Path

import numpy as np
import pytest
from rasterio.io import MemoryFile

from pipeline.terreng import dem, fliser, helning, rutenett
from pipeline.terreng.test_terreng import FJELL

ROT = Path(__file__).resolve().parents[2]
WEB = ROT / "web" / "public" / "terreng"
N, NOE, OE, SOE, S, SV, V, NV = (1 << i for i in range(8))

# One point inside each wild reindeer area of SAFETY rule 9 (lat, lon). Places from data-static/steder.json by id;
# Forollhogna from Kartverket's name register (ws.geonorge.no/stedsnavn/v1/navn?sok=Forollhogna, stedsnummer 739220).
VILLREIN = {"snohetta": "Dovrefjell", "rondslottet": "Rondane", "sissihoa": "Knutshø", (62.67909, 10.79236): "Forollhogna"}


def les_npz():
    with np.load(ROT / "data-static" / "celler.npz") as f:
        return {k: f[k] for k in f.files}


def les_indeks():
    """Decoded exactly as contracts.ts describes it."""
    versjon = str(les_npz()["versjon"])
    b = (WEB / f"celler-index.{versjon}.bin").read_bytes()
    n = len(b) // 9
    assert len(b) == 9 * n
    gts = np.frombuffer(b, "<u4", n, 0)
    return {"gts": gts, "hoyde": np.frombuffer(b, "<u2", n, 4 * n), "region": np.frombuffer(b, "<u2", n, 6 * n),
            "retn": np.frombuffer(b, "u1", n, 8 * n)}


def celle_ved(lat, lon) -> int:
    return int(rutenett.celle(*dem.TIL_UTM.transform(lon, lat)))


def punkt(noekkel):
    if isinstance(noekkel, tuple):
        return noekkel
    s = next(s for s in json.loads((ROT / "data-static" / "steder.json").read_text(encoding="utf-8")) if s["id"] == noekkel)
    return s["lat"], s["lon"]


# ───────────── grid and counting ─────────────

def test_cell_numbers_are_nve_s():
    """The formula in contracts.ts and the one in inputs/reference/gts.py agree, both ways."""
    for x, y in ((199_624, 6_984_909), (68_086, 6_925_387), (-12_001, 6_900_001), (480_999, 7_340_999)):
        g = int(rutenett.celle(x, y))
        assert g == int((8_000_000 - y) // 1000) * 1195 + int((x + 75_000) // 1000)
        cx, cy = rutenett.sentrum(g)
        assert (cx, cy) == ((g % 1195) * 1000 - 74_500, 7_999_500 - (g // 1195) * 1000)
        assert abs(cx - x) <= 500 and abs(cy - y) <= 500


def plan(fall_mot: float, n: int = 1, grader: float = 30.0, avvik: float = 0.0):
    """celletall for a plane that falls towards a compass bearing (grid north), in n x n cells."""
    side = n * 40 + 2 * rutenett.HALO
    i = np.arange(side) * 25.0
    ost, nord = i[None, :], -i[:, None]
    z = 3000 - math.tan(math.radians(grader)) * (ost * math.sin(math.radians(fall_mot)) + nord * math.cos(math.radians(fall_mot)))
    tom = np.zeros((n * 40, n * 40), bool)
    return rutenett.celletall(z, np.full((n, n), avvik), tom, tom)


@pytest.mark.parametrize("bearing,bit", [(0, N), (90, OE), (180, S), (270, V), (315, NV)])
def test_a_plane_gets_the_bit_of_the_way_it_falls(bearing, bit):
    t = plan(bearing)
    assert rutenett.retn_bits(t["sektorer"])[0, 0] == bit and t["ski"][0, 0] == 1600


def test_true_north_is_subtracted():
    assert rutenett.retn_bits(plan(30, avvik=8.0)["sektorer"])[0, 0] == N          # 30 on the grid, 22 from true north
    assert rutenett.retn_bits(plan(30, avvik=-8.0)["sektorer"])[0, 0] == NOE


def test_slope_range_bans_and_reindeer():
    assert plan(0, grader=15)["ski"][0, 0] == 0 and plan(0, grader=45)["ski"][0, 0] == 0
    n = 2
    side = n * 40 + 2 * rutenett.HALO
    z = np.broadcast_to(1000 + np.arange(side)[None, :] * 25 * math.tan(math.radians(25)), (side, side))
    forbud, villrein = np.zeros((80, 80), bool), np.zeros((80, 80), bool)
    forbud[3, 45] = True                      # one pixel in the north-east cell
    villrein[40:44, :40] = True               # 10 % of the south-west cell
    t = rutenett.celletall(z, np.zeros((n, n)), forbud, villrein)
    assert t["forbudt"].tolist() == [[False, True], [False, False]]
    assert (t["villrein"] >= rutenett.VILLREIN_ANDEL).tolist() == [[False, False], [True, False]]
    assert t["median"][0, 0] < t["median"][0, 1] and t["topp"][1, 1] == pytest.approx(z.max() - rutenett.HALO * 25 * math.tan(math.radians(25)))


def test_a_mask_pixel_lands_in_the_right_tile():
    """One 500 m square of skiable ground in one cell: it must come out where it is, not mirrored."""
    g = celle_ved(62.5, 9.0)
    rad, kol = divmod(g, 1195)
    br, bk = rad // 50, kol // 50
    m = np.zeros((2000, 2000), bool)
    r, k = (rad % 50) * 40, (kol % 50) * 40
    m[r:r + 20, k + 20:k + 40] = True                      # the north-east quarter of the cell
    kart = fliser.Bitkart({(br, bk): m}, np.array([g]))
    cx, cy = rutenett.sentrum(g)
    lon, lat = dem.FRA_UTM.transform(float(cx), float(cy))
    treff = []
    for _, x, y, png in fliser.maske_fliser(kart, np.array([lon]), np.array([lat])):
        with MemoryFile(png) as f, f.open() as s:
            a = s.read(1)
        rr, kk = np.nonzero(a)
        lo, la = fliser.lonlat(x * 256 + kk + 0.5, y * 256 + rr + 0.5, 11)
        ux, uy = dem.TIL_UTM.transform(lo, la)
        treff += list(zip(ux - float(cx), uy - float(cy)))
    dx, dy = np.array(treff).T
    assert dx.min() > -40 and dx.max() < 540 and dy.min() > -40 and dy.max() < 540
    assert len(treff) == pytest.approx(500 * 500 / (fliser.OMKRETS / (256 * 2 ** 11) * math.cos(math.radians(lat))) ** 2, rel=0.1)


# ───────────── the committed files ─────────────

def test_index_and_npz_are_the_same_cells():
    c, i = les_npz(), les_indeks()
    assert 30_000 <= len(i["gts"]) <= 38_000
    assert (np.diff(i["gts"].astype(int)) > 0).all()
    assert (i["gts"] == c["gts"]).all() and (i["hoyde"] == c["hoyde"]).all() and ((i["region"] & 0x7FFF) == c["region"]).all()
    assert (c["topp"] >= c["hoyde"]).all() and (i["hoyde"] > helning.LAVEST).all() and c["topp"].max() < 2500
    x, y = rutenett.sentrum(i["gts"].astype(int))
    px, py = dem.TIL_UTM.transform(c["lon"].astype(float), c["lat"].astype(float))
    assert np.hypot(px - x, py - y).max() < 2                                  # float32 positions
    assert [f.name for f in WEB.glob("celler-index.*")] == [f"celler-index.{c['versjon']}.bin"]


def test_regions_and_sweden():
    i = les_indeks()
    region = i["region"] & 0x7FFF
    assert set(region.tolist()) <= {3018, 3019, 3020, 3021, 3022, 3023, 3024, 3025, 3028, 3043, 9001}
    for sted, ventet in (("areskutan", 9001), ("snota", 3022), ("galdhopiggen", 3028)):
        g = celle_ved(*punkt(sted))
        assert region[i["gts"] == g].tolist() == [ventet], sted


@pytest.mark.parametrize("noekkel", list(VILLREIN), ids=list(VILLREIN.values()))
def test_wild_reindeer_bit_in_each_area_of_safety_rule_9(noekkel):
    i = les_indeks()
    x, y = dem.TIL_UTM.transform(punkt(noekkel)[1], punkt(noekkel)[0])
    naer = [int(rutenett.celle(x + dx, y + dy)) for dx in (-1000, 0, 1000) for dy in (-1000, 0, 1000)]
    med = np.isin(i["gts"], naer)
    assert med.sum() >= 3 and (i["region"][med] & 0x8000).all()


def test_no_reindeer_bit_at_the_coast():
    i = les_indeks()
    x, _ = rutenett.sentrum(i["gts"].astype(int))
    assert not (i["region"][x < 40_000] & 0x8000).any()


def test_cells_with_an_entry_ban_are_left_out():
    r = json.loads((ROT / "pipeline" / "terreng" / "grunnlag_celler.json").read_text(encoding="utf-8"))
    assert r["versjon"] == str(les_npz()["versjon"]) and r["antall"] == len(les_indeks()["gts"])
    assert not np.isin(r["forbudte_celler"], les_indeks()["gts"]).any()


def bits_ved(i, navn: str, ost: int, nord: int) -> int:
    """Direction bits of the cell that lies ost / nord metres from the summit of one of the three mountains."""
    lat, lon = FJELL[navn]
    x, y = dem.TIL_UTM.transform(lon, lat)
    treff = i["retn"][i["gts"] == int(rutenett.celle(x + ost, y + nord))]
    assert treff.size == 1
    return int(treff[0])


@pytest.mark.parametrize("navn,ost,vest", [("store-trolltinden", 1000, -1000), ("store-venjetinden", 1000, -1000)])
def test_the_known_mountains_on_the_cell_grid(navn, ost, vest):
    """East of the summit the cells face east, west of it they face west; a mirrored aspect gives the opposite.
    Both have a documented wall (test_terreng). Bispen is not proven on the cell grid: of the north-facing 25 m pixels
    50-500 m north of its summit, 76 % are steeper than 42 degrees and so not counted (measured 31 December 2026).
    North against south is proven on the pixels in test_terreng and on the places below."""
    i = les_indeks()
    e, w = bits_ved(i, navn, ost, 0), bits_ved(i, navn, vest, 0)
    assert e & (NOE | OE) and not e & (V | SV)
    assert w & (V | NV) and not w & (OE | NOE)


def test_cells_around_the_places_face_the_way_the_places_do():
    """A mirrored aspect would fail this: where a place has 3 x more hectares one way than the opposite, the cells agree."""
    i = les_indeks()
    steder = {s["id"]: s for s in json.loads((ROT / "data-static" / "steder.json").read_text(encoding="utf-8"))}
    x, y = rutenett.sentrum(i["gts"].astype(int))
    tell = {r: [0, 0] for r in helning.RETNINGER}           # main direction of the place -> [right, wrong]
    for rad in json.loads((ROT / "data-static" / "steder-terreng.json").read_text(encoding="utf-8")):
        ha = [rad["heng"][r] for r in helning.RETNINGER]
        d = int(np.argmax(ha))
        if ha[d] < 3 * max(1, ha[(d + 4) % 8]):
            continue
        s = steder[rad["id"]]
        px, py = dem.TIL_UTM.transform(s["lon"], s["lat"])
        bits = i["retn"][np.hypot(x - px, y - py) <= 1500]
        a, b = int(((bits >> d) & 1).sum()), int(((bits >> (d + 4) % 8) & 1).sum())
        tell[helning.RETNINGER[d]][0] += a > b
        tell[helning.RETNINGER[d]][1] += a < b
    for retninger, minst in ((tell, 30), (("N", "S"), 10), (("Ø", "V"), 8)):           # all, north-south, east-west
        riktig, feil = (sum(tell[r][k] for r in retninger) for k in (0, 1))
        assert riktig >= minst and feil <= 0.1 * riktig, (list(retninger), riktig, feil)


def test_the_mask_holds_only_index_cells_and_sits_on_hillshade():
    i = les_indeks()
    filer = sorted((WEB / "maske" / "11").rglob("*.png"))
    for f in filer[::25]:
        x, y = int(f.parent.name), int(f.stem)
        with MemoryFile(f.read_bytes()) as m, m.open() as s:
            a = s.read(1)
        assert a.shape == (256, 256) and a.any() and a.max() == 1
        r, k = np.nonzero(a)
        lon, lat = fliser.lonlat(x * 256 + k + 0.5, y * 256 + r + 0.5, 11)
        assert np.isin(rutenett.celle(*dem.TIL_UTM.transform(lon, lat)), i["gts"]).all(), f
        assert (WEB / "skygge" / "10" / str(x // 2) / f"{y // 2}.webp").exists()


def test_hillshade_has_flat_land_water_and_no_black_holes():
    x, y = fliser.flis_xy(7.3, 62.6, 10)                        # fjords and mountains in Romsdal
    with MemoryFile((WEB / "skygge" / "10" / str(x) / f"{y}.webp").read_bytes()) as m, m.open() as s:
        a = s.read(1)
    assert (np.abs(a.astype(int) - fliser.VANN) <= 3).mean() > 0.05
    assert a.min() >= 30                                        # a wrapped-around white would be 0


def test_sizes():
    storrelse = lambda p: sum(f.stat().st_size for f in p.rglob("*") if f.is_file())          # noqa: E731
    assert storrelse(WEB / "skygge") <= 9e6 and storrelse(WEB / "maske") <= 5e6
    assert storrelse(WEB) + (ROT / "data-static" / "celler.npz").stat().st_size <= 15e6
    assert (ROT / "data-static" / "celler.npz").stat().st_size <= 800_000
    assert 9 * len(les_indeks()["gts"]) <= 345_000
    assert (WEB / "regioner.json").stat().st_size + (WEB / "byer.json").stat().st_size <= 60_000


def test_regions_file_and_towns():
    r = json.loads((WEB / "regioner.json").read_text(encoding="utf-8"))
    ider = {f["properties"]["id"] for f in r["features"]}
    i = les_indeks()
    assert ider == set((i["region"] & 0x7FFF).tolist())
    for f in r["features"]:                                     # each badge sits in a cell of its own region
        lon, lat = f["properties"]["punkt"]
        assert (i["region"][i["gts"] == celle_ved(lat, lon)] & 0x7FFF).tolist() == [f["properties"]["id"]]
    byer = json.loads((WEB / "byer.json").read_text(encoding="utf-8"))
    assert len(byer) >= 12 and all(b["kilde"].startswith("https://") for b in byer)


def test_utm33_fixture():
    p = json.loads((ROT / "pipeline" / "terreng" / "fixtures" / "utm33.json").read_text(encoding="utf-8"))
    assert len(p) == 30 and any(q["lon"] > 12.5 and q["lat"] < 63.6 for q in p)
    for q in p:
        x, y = dem.TIL_UTM.transform(q["lon"], q["lat"])
        assert math.hypot(x - q["x"], y - q["y"]) < 0.1
        assert q["gts"] == int((8_000_000 - q["y"]) // 1000) * 1195 + int((q["x"] + 75_000) // 1000)
