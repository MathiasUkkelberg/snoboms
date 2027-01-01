"""Who owns a cell, and where the scan must be careful or keep out. Every source is fetched, none is typed in by hand.

Regions      Varsom's outlines (NVE). The same ones as for the places.
Border       Kartverket's municipality outlines (kommuneinfo) for the three counties that touch Sweden in our area.
Wild reindeer  Miljoedirektoratet, "Villreinomraader", layer villrein_leveomrade. NLOD 2.0.
Entry bans   Norway: Miljoedirektoratet, "Restriksjonsomraader - Naturvern", layer ferdselsforbud. NLOD 2.0.
             Sweden: Naturvaardsverket, TILLTRADESFORBUD (naturvaardsregistret). CC0.
Towns        Kartverket's place name register; Aare from Wikidata.
"""
from __future__ import annotations

import io
import struct
import zipfile

import numpy as np
import shapely
from shapely.geometry import Polygon, shape
from shapely.ops import unary_union

from pipeline.terreng import dem

VARSOM = "https://api01.nve.no/hydrology/forecast/avalanche/v6.3.2/api/Region/"
KOMMUNEINFO = "https://api.kartverket.no/kommuneinfo/v1"
MDIR = "https://kart.miljodirektoratet.no/arcgis/rest/services"
VILLREIN_URL = MDIR + "/villrein/MapServer/1"
FORBUD_URL = MDIR + "/vern_restriksjonsomrader/MapServer/0"
FORBUD_SE_URL = "https://geodata.naturvardsverket.se/nedladdning/naturvardsregistret/TILLTRADESFORBUD.zip"
STEDSNAVN = "https://ws.geonorge.no/stedsnavn/v1/navn"

REGIONER = (3018, 3019, 3020, 3021, 3022, 3023, 3024, 3025, 3028, 3043)     # as inputs/reference/grid.py
SVERIGE = 9001
NORD_GRENSE = 66.2
HEDMARK_SOR = 61.6                                  # 3043 reaches far south of our area
SVERIGEBOKS = (12.0, 62.75, 13.7, 63.75)            # lon0, lat0, lon1, lat1, as grid.py
GRENSEFYLKER = ("50", "18", "34")                   # Troendelag, Nordland, Innlandet
GRENSE_LON = 11.5                                   # nothing west of this is Swedish in our area
# (name on the map, search word, name object type, municipality)
BYER = (("Trondheim", "Trondheim", "By", "Trondheim"), ("Steinkjer", "Steinkjer", "By", "Steinkjer"), ("Namsos", "Namsos", "By", "Namsos"),
        ("Mosjøen", "Mosjøen", "By", "Vefsn"), ("Røros", "Røros", "Tettsted", "Røros"), ("Oppdal", "Oppdal", "Tettsted", "Oppdal"),
        ("Kristiansund", "Kristiansund", "By", "Kristiansund"), ("Molde", "Molde", "By", "Molde"), ("Åndalsnes", "Åndalsnes", "By", "Rauma"),
        ("Ålesund", "Ålesund", "By", "Ålesund"), ("Ørsta", "Ørsta", "Tettsted", "Ørsta"), ("Dombås", "Dombås", "Tettsted", "Dovre"),
        ("Lom", "Fossbergom", "Tettsted", "Lom"))
ARE_SOK = "Åre"


def _til_utm(geom):
    return shapely.transform(geom, lambda p: np.column_stack(dem.TIL_UTM.transform(p[:, 0], p[:, 1])))


def varsom() -> dict[int, tuple[str, object]]:
    """{id: (name, outline in lon/lat)} for our regions."""
    ut = {}
    for r in dem.hent(VARSOM).json():
        if r["Id"] in REGIONER:
            ringer = [shapely.make_valid(Polygon([tuple(map(float, p.split(",")))[::-1] for p in ring.split()])) for ring in r["Polygon"]]
            ut[r["Id"]] = (r["Name"], unary_union(ringer))
    assert set(ut) == set(REGIONER), "Varsom's region list is missing one of ours"
    return ut


def norge():
    """The Norwegian side of the border counties, lon/lat."""
    deler = []
    for f in GRENSEFYLKER:
        for k in dem.hent(f"{KOMMUNEINFO}/fylker/{f}").json()["kommuner"]:
            o = dem.hent(f"{KOMMUNEINFO}/kommuner/{k['kommunenummer']}/omrade", params={"utkoordsys": 4258}).json()["omrade"]
            deler.append(shapely.make_valid(shape(o)))
    assert len(deler) > 100, "too few municipalities for three counties"
    return unary_union(deler)


def regioner_for(lon: np.ndarray, lat: np.ndarray, varsom_: dict, norge_) -> tuple[np.ndarray, dict]:
    """Region id per point (0 = outside the scan) and what had to be decided."""
    reg = np.zeros(lon.shape, int)
    for i in REGIONER:
        reg[shapely.contains_xy(varsom_[i][1], lon, lat)] = i
    lon0, lat0, lon1, lat1 = SVERIGEBOKS
    boks = (lon > lon0) & (lon < lon1) & (lat > lat0) & (lat < lat1)
    utland = (lon > GRENSE_LON) & ~shapely.contains_xy(norge_, lon, lat)
    tall = {"region_men_i_utlandet": int((utland & (reg > 0) & ~boks).sum())}
    reg[utland] = 0
    reg[utland & boks] = SVERIGE
    # a Norwegian cell that falls between Varsom's outlines is never "Swedish": it gets the nearest region, as the places do
    hull = np.flatnonzero(boks & ~utland & (reg == 0))
    tall["norske_hull_i_boksen"] = int(hull.size)
    if hull.size:
        p = shapely.points(lon[hull], lat[hull])
        avstand = np.stack([shapely.distance(varsom_[i][1], p) for i in REGIONER])
        reg[hull] = np.asarray(REGIONER)[avstand.argmin(0)]
    reg[(lat >= NORD_GRENSE) | ((reg == 3043) & (lat < HEDMARK_SOR))] = 0
    return reg, tall


# ───────────── wild reindeer and entry bans, in UTM33 ─────────────

def _arcgis(url: str) -> list:
    """Every polygon of one layer that touches our area, as UTM33 geometries."""
    ut, fra = [], 0
    while True:
        j = dem.hent(url + "/query", params={"where": "1=1", "geometry": "-20000,6630000,490000,7370000", "geometryType": "esriGeometryEnvelope",
                                             "inSR": 25833, "spatialRel": "esriSpatialRelIntersects", "outFields": "OBJECTID", "outSR": 25833,
                                             "f": "geojson", "resultOffset": fra, "resultRecordCount": 100}, timeout=180).json()
        ut += [shapely.make_valid(shape(f["geometry"])) for f in j["features"]]
        if not (j.get("exceededTransferLimit") or (j.get("properties") or {}).get("exceededTransferLimit")):
            return ut
        fra += len(j["features"])


def villrein() -> list:
    ut = _arcgis(VILLREIN_URL)
    assert len(ut) >= 15, "wild reindeer areas are missing"
    return ut


def _shp_polygoner(b: bytes) -> list[list[list[tuple[float, float]]]]:
    """Rings per record of a polygon shapefile (no GDAL vector driver is installed)."""
    o, ut = 100, []
    while o < len(b):
        lengde = struct.unpack(">I", b[o + 4:o + 8])[0] * 2
        c, o = b[o + 8:o + 8 + lengde], o + 8 + lengde
        if struct.unpack("<i", c[:4])[0] == 0:
            continue
        deler, antall = struct.unpack("<ii", c[36:44])
        start = list(struct.unpack(f"<{deler}i", c[44:44 + 4 * deler])) + [antall]
        xy = np.frombuffer(c, "<f8", 2 * antall, 44 + 4 * deler).reshape(antall, 2)
        ut.append([xy[start[i]:start[i + 1]] for i in range(deler)])
    return ut


def _forbud_sverige() -> list:
    from pyproj import Transformer

    z = zipfile.ZipFile(io.BytesIO(dem.hent(FORBUD_SE_URL, timeout=180).content))             # in memory, never on disk
    navn = next(n for n in z.namelist() if n.lower().endswith(".shp"))
    assert "SWEREF99_TM" in z.read(navn[:-4] + ".prj").decode()
    til = Transformer.from_crs(3006, 25833, always_xy=True)
    lon0, lat0, lon1, lat1 = SVERIGEBOKS
    boks = _til_utm(shapely.box(lon0, lat0, lon1, lat1)).buffer(2000)
    ut = []
    for ringer in _shp_polygoner(z.read(navn)):
        g = None
        for r in ringer:                                  # even-odd: a ring inside another is a hole
            if len(r) >= 4:
                p = shapely.make_valid(Polygon(np.column_stack(til.transform(r[:, 0], r[:, 1]))))
                g = p if g is None else g.symmetric_difference(p)
        if g is not None and g.intersects(boks):
            ut.append(g)
    return ut


def forbud() -> list:
    no, se = _arcgis(FORBUD_URL), _forbud_sverige()
    assert len(no) > 50 and se, "entry bans are missing"
    return no + se


# ───────────── towns ─────────────

def byer() -> list[dict]:
    ut = []
    for navn, sok, type_, kommune in BYER:
        params = {"sok": sok, "utkoordsys": 4258, "treffPerSide": 50}
        treff = [n for n in dem.hent(STEDSNAVN, params=params).json()["navn"]
                 if n["skrivemåte"] == sok and n["navneobjekttype"] == type_ and any(k["kommunenavn"].split(" - ")[0] == kommune for k in n["kommuner"])]     # some have a Sami name too
        assert len(treff) == 1, f"{navn}: {len(treff)} hits in the name register"
        p = treff[0]["representasjonspunkt"]
        ut.append({"navn": navn, "lat": round(p["nord"], 4), "lon": round(p["øst"], 4),
                   "kilde": f"{STEDSNAVN}?sok={dem.requests.utils.quote(sok)}&utkoordsys=4258&treffPerSide=50"})
    ut.append(_are())
    return ut


def _are() -> dict:
    api = "https://www.wikidata.org/w/api.php"
    treff = dem.hent(api, params={"action": "wbsearchentities", "search": ARE_SOK, "language": "sv", "uselang": "sv", "limit": 20, "format": "json"}).json()
    kandidat = [t["id"] for t in treff["search"] if t.get("label") == ARE_SOK]
    for q in kandidat:
        c = dem.hent(api, params={"action": "wbgetentities", "ids": q, "props": "claims", "format": "json"}).json()["entities"][q]["claims"]
        if "P625" in c:
            v = c["P625"][0]["mainsnak"]["datavalue"]["value"]
            if 63.3 < v["latitude"] < 63.5 and 12.9 < v["longitude"] < 13.2:
                return {"navn": ARE_SOK, "lat": round(v["latitude"], 4), "lon": round(v["longitude"], 4), "kilde": f"https://www.wikidata.org/wiki/{q}"}
    raise RuntimeError("Wikidata gave no position for Åre")
