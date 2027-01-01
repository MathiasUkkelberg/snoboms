"""Web Mercator tiles: the 1-bit slope mask and our own hillshade.

maske/{z}/{x}/{y}.png    z11, 256 x 256, 1 bit. 1 = 18-42 degrees above 250 m, inside a cell of the index.
                         Only tiles with at least one such pixel exist.
skygge/{z}/{x}/{y}.webp  z5-10, grey. Flat land = FLATT, sea and lakes = VANN (both flat). Transparent = no data.
                         Both come from GLO-30 alone, so there is no seam at the border.
"""
from __future__ import annotations

import math
import struct
import time
import zlib
from concurrent.futures import ThreadPoolExecutor

import numpy as np

from pipeline.terreng import dem, rutenett

R = 6_378_137.0
OMKRETS = 2 * math.pi * R
MASKE_Z = 11
SKYGGE_Z = range(5, 11)
SKYGGE_UTSNITT = (4.6, 60.85, 15.0, 66.35)          # lon0, lat0, lon1, lat1: the region and a little more
FLATT, VANN, KONTRAST = 200, 170, 210
OVERDRIVELSE = {10: 1.0, 9: 1.3, 8: 1.7, 7: 2.2, 6: 2.9, 5: 3.6}
KVALITET = 60


def flis_xy(lon: float, lat: float, z: int) -> tuple[int, int]:
    n = 2 ** z
    return int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)


def lonlat(px, py, z: int):
    """Global pixel coordinates at zoom z (256-pixel tiles) -> (lon, lat)."""
    n = 256 * 2 ** z
    return np.asarray(px) / n * 360 - 180, np.degrees(np.arctan(np.sinh(np.pi * (1 - 2 * np.asarray(py) / n))))


# ───────────── slope mask ─────────────

def png1(bits: np.ndarray) -> bytes:
    """A 1-bit greyscale PNG. Written here because nothing installed writes one predictably."""
    h, b = bits.shape
    rader = np.packbits(bits.astype(bool), axis=1)
    data = np.hstack([np.zeros((h, 1), "uint8"), rader]).tobytes()

    def bit(navn: bytes, innhold: bytes) -> bytes:
        return struct.pack(">I", len(innhold)) + navn + innhold + struct.pack(">I", zlib.crc32(navn + innhold))

    return b"\x89PNG\r\n\x1a\n" + bit(b"IHDR", struct.pack(">IIBBBBB", b, h, 1, 0, 0, 0, 0)) + bit(b"IDAT", zlib.compress(data, 9)) + bit(b"IEND", b"")


class Bitkart:
    """The 25 m skiable mask of all blocks, one bit per pixel, looked up by UTM position."""

    def __init__(self, blokker: dict[tuple[int, int], np.ndarray], celler: np.ndarray):
        """blokker: {(block row, block col): (2000, 2000) bool}. celler: the gts numbers that may be coloured."""
        side = rutenett.CELLER_PR_BLOKK * rutenett.PR_CELLE
        self.r0 = min(r for r, _ in blokker) * side
        self.k0 = min(k for _, k in blokker) * side
        hoyde = (max(r for r, _ in blokker) + 1) * side - self.r0
        bredde = (max(k for _, k in blokker) + 1) * side - self.k0
        self.a = np.zeros((hoyde, bredde), bool)                     # untouched pages of zeros cost no memory
        rad, kol = rutenett.rad_kol(celler)
        med = set(zip(rad.tolist(), kol.tolist()))
        p, n = rutenett.PR_CELLE, rutenett.CELLER_PR_BLOKK
        for (br, bk), m in blokker.items():
            for i in range(n):
                for j in range(n):
                    if (br * n + i, bk * n + j) in med:
                        y, x = br * side + i * p - self.r0, bk * side + j * p - self.k0
                        self.a[y:y + p, x:x + p] = m[i * p:(i + 1) * p, j * p:(j + 1) * p]

    def les(self, x: np.ndarray, y: np.ndarray) -> np.ndarray:
        r = np.floor((rutenett.Y_NULL - y) / rutenett.PIKSEL).astype("int64") - self.r0
        k = np.floor((x - rutenett.X_NULL) / rutenett.PIKSEL).astype("int64") - self.k0
        inne = (r >= 0) & (r < self.a.shape[0]) & (k >= 0) & (k < self.a.shape[1])
        ut = np.zeros(x.shape, bool)
        ut[inne] = self.a[r[inne], k[inne]]
        return ut


def maske_fliser(bitkart: Bitkart, lon: np.ndarray, lat: np.ndarray):
    """(z, x, y, png) for every z11 tile with something in it. lon/lat: the cell centres."""
    kandidat = set()
    for dlon in (-0.012, 0.012):
        for dlat in (-0.006, 0.006):
            kandidat |= {flis_xy(a + dlon, b + dlat, MASKE_Z) for a, b in zip(lon.tolist(), lat.tolist())}
    i = np.arange(256) + 0.5
    for x, y in sorted(kandidat):
        lo, _ = lonlat(x * 256 + i, 0, MASKE_Z)
        _, la = lonlat(0, y * 256 + i, MASKE_Z)
        ux, uy = dem.TIL_UTM.transform(*np.meshgrid(lo, la))
        bits = bitkart.les(ux, uy)
        if bits.any():
            yield MASKE_Z, x, y, png1(bits)


# ───────────── hillshade ─────────────

def _kilde(utsnitt, finnes: set[str]):
    """GLO-30's 60 m overview over the box, in lat/lon, straight from the bucket into memory."""
    import rasterio
    from rasterio.windows import Window

    px, py = dem.PX_LON // 2, dem.PX_LAT // 2
    a0, a1 = math.floor(utsnitt[1]), math.ceil(utsnitt[3])
    b0, b1 = math.floor(utsnitt[0]), math.ceil(utsnitt[2])
    z = np.zeros(((a1 - a0) * py, (b1 - b0) * px), "float32")                   # a missing tile is open sea: 0

    def en(rute):
        a, b = rute
        navn = f"Copernicus_DSM_COG_10_N{a:02d}_00_E{b:03d}_00_DEM"
        if navn not in finnes:
            return
        for forsok in range(4):
            try:
                with rasterio.open("/vsicurl/" + dem.GLO30.format(n=navn), overview_level=0) as s:
                    assert (s.width, s.height) == (px, py), (navn, s.width, s.height)
                    d = s.read(1, window=Window(0, 0, px, py))
                break
            except rasterio.errors.RasterioIOError:
                if forsok == 3:
                    raise
                time.sleep(3 * (forsok + 1))
        z[(a1 - 1 - a) * py:(a1 - a) * py, (b - b0) * px:(b - b0 + 1) * px] = d

    with ThreadPoolExecutor(3) as ex:
        list(ex.map(en, [(a, b) for a in range(a0, a1) for b in range(b0, b1)]))
    # the overview's first pixel centre lies where the full tile's does, averaged over 2 x 2: a quarter of a source pixel in
    return z, (b0 - 0.5 / dem.PX_LON, a1 + 0.5 / dem.PX_LAT), (1 / px, 1 / py)


def mosaikk(finnes: set[str]) -> tuple[np.ndarray, int, int]:
    """Heights on the z10 pixel grid: (z, first tile x, first tile y). NaN outside the source box."""
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject

    z0 = max(SKYGGE_Z)
    lon0, lat0, lon1, lat1 = SKYGGE_UTSNITT
    x0, y0 = flis_xy(lon0, lat1, z0)
    x1, y1 = flis_xy(lon1, lat0, z0)
    kilde, (vest, nord), (dx, dy) = _kilde(SKYGGE_UTSNITT, finnes)
    piksel = OMKRETS / (256 * 2 ** z0)
    ut = np.full(((y1 - y0 + 1) * 256, (x1 - x0 + 1) * 256), np.nan, "float32")
    reproject(kilde, ut, src_transform=from_origin(vest, nord, dx, dy), src_crs="EPSG:4326",
              dst_transform=from_origin(-OMKRETS / 2 + x0 * 256 * piksel, OMKRETS / 2 - y0 * 256 * piksel, piksel, piksel), dst_crs="EPSG:3857",
              resampling=Resampling.average, init_dest_nodata=False, num_threads=4)
    return ut, x0, y0


def skygge(z: np.ndarray, zoom: int, py0: int) -> tuple[np.ndarray, np.ndarray]:
    """(grey, has data) for a height grid whose first row is global pixel row py0 at `zoom`. Sun from north-west, 45 degrees."""
    piksel = OMKRETS / (256 * 2 ** zoom)
    _, lat = lonlat(0, py0 + np.arange(z.shape[0]) + 0.5, zoom)
    bakken = (piksel * np.cos(np.radians(lat))).astype("float32")[:, None]     # Mercator stretches by 1 / cos(latitude)
    data = np.isfinite(z)
    h = np.where(data, z, 0).astype("float32")
    gs, go = np.gradient(h)
    gs *= OVERDRIVELSE[zoom] / bakken
    go *= OVERDRIVELSE[zoom] / bakken
    # surface normal (east, north, up) = (-dz/deast, dz/dsouth, 1); sun at azimuth 315, altitude 45
    lys = (go * 0.5 + gs * 0.5 + math.sqrt(0.5)) / np.sqrt(1 + go * go + gs * gs)
    graa = np.clip(np.round(FLATT + (lys - math.sqrt(0.5)) * KONTRAST), 40, 252)      # 252: the rounding below must not reach 256
    graa = (np.round(graa / 4) * 4).astype("uint8")
    graa[np.abs(graa.astype(int) - FLATT) <= 4] = FLATT
    graa[_vann(h)] = VANN
    return graa, data


def _vann(h: np.ndarray) -> np.ndarray:
    """GLO-30 has flattened all water. Land is practically never level to the centimetre over 3 x 3 pixels."""
    from scipy import ndimage

    flatt = (ndimage.maximum_filter(h, 3) - ndimage.minimum_filter(h, 3)) < 0.01
    return ndimage.binary_dilation(flatt, structure=np.ones((3, 3)))


def webp(graa: np.ndarray, data: np.ndarray) -> bytes:
    import rasterio
    from rasterio.io import MemoryFile

    band = [graa, graa, graa] + ([] if data.all() else [np.where(data, 255, 0).astype("uint8")])
    with rasterio.Env(), MemoryFile() as m:
        with m.open(driver="WEBP", width=256, height=256, count=len(band), dtype="uint8", QUALITY=KVALITET) as s:
            s.write(np.stack(band))
        return m.read()


def halver(z: np.ndarray, x0: int, y0: int) -> tuple[np.ndarray, int, int]:
    """One zoom level out: pad to even tiles with NaN, then average 2 x 2 (ignoring NaN)."""
    venstre, topp = x0 % 2, y0 % 2
    h, b = z.shape[0] // 256, z.shape[1] // 256
    z = np.pad(z, ((topp * 256, ((h + topp) % 2) * 256), (venstre * 256, ((b + venstre) % 2) * 256)), constant_values=np.nan)
    d = z.reshape(z.shape[0] // 2, 2, z.shape[1] // 2, 2)
    antall = np.isfinite(d).sum((1, 3))
    s = np.nansum(d, axis=(1, 3), dtype="float32")
    with np.errstate(invalid="ignore"):
        ut = np.where(antall > 0, s / np.maximum(antall, 1), np.nan).astype("float32")
    return ut, x0 // 2, y0 // 2


def skygge_fliser(finnes: set[str]):
    """(z, x, y, webp) for every hillshade tile."""
    z, x0, y0 = mosaikk(finnes)
    for zoom in sorted(SKYGGE_Z, reverse=True):
        graa, data = skygge(z, zoom, y0 * 256)
        for j in range(z.shape[0] // 256):
            for i in range(z.shape[1] // 256):
                s = slice(j * 256, (j + 1) * 256), slice(i * 256, (i + 1) * 256)
                if data[s].any():
                    yield zoom, x0 + i, y0 + j, webp(graa[s], data[s])
        if zoom > min(SKYGGE_Z):
            z, x0, y0 = halver(z, x0, y0)
