"""Stormdag: how much skiable forest there is at a place (StedTerreng.skog).

Skiable forest = 18-42 degrees (helning.py), 300-900 m, within helning.RADIUS of the same point as `heng`, and at least
half of the 25 m pixel is tree cover in ESA WorldCover 2021 (10 m, class 10; CC BY 4.0, see CREDITS).
Heights and slopes: GLO-30 on both sides of the border, as for `heng`. It is a surface model, so a forest edge could
look like a slope. Checked on 1 January 2027 against Kartverket's terrain model (mean of 5 m samples per 25 m pixel) at
all 142 Norwegian places: 3856 ha against 3863 ha, and one place on another side of 10 ha (9 against 10).
Not checked for Sweden.
Only small windows are read, nothing is stored. A read that fails raises: None always means "looked, and none".
"""
from __future__ import annotations

import math
import time

import numpy as np

from pipeline.terreng import dem, helning

URL = "https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_{n}_Map.tif"
PX = 12_000                      # WorldCover pixels per degree, both ways; tiles are 3 x 3 degrees
FLIS = 3
SKOG = 10                        # class "tree cover"
ANDEL = 0.5
LAVEST, HOYEST = 300.0, 900.0
REGEL = 2                        # bump when the method changes: every place is counted again


def _les(navn: str, kol: int, rad: int, bredde: int, hoyde: int) -> np.ndarray:
    import rasterio
    from rasterio.windows import Window

    for forsok in range(3):
        try:
            with rasterio.open("/vsicurl/" + URL.format(n=navn)) as s:
                assert (s.width, s.height) == (FLIS * PX, FLIS * PX), navn
                return s.read(1, window=Window(kol, rad, bredde, hoyde))
        except rasterio.errors.RasterioIOError:
            if forsok == 2:
                raise
            time.sleep(3)


def klasser(lon0: float, lat0: float, lon1: float, lat1: float) -> tuple[np.ndarray, float, float]:
    """(classes, west edge, north edge) of the WorldCover pixels covering the box, across up to four tiles."""
    # global pixel numbers: column = lon * PX, row from the equator k = lat * PX (pixel k spans k .. k+1)
    c0, c1 = math.floor(lon0 * PX), math.ceil(lon1 * PX)
    k0, k1 = math.floor(lat0 * PX), math.ceil(lat1 * PX)
    ut = np.zeros((k1 - k0, c1 - c0), "uint8")
    n = FLIS * PX
    for a in range(k0 // n, (k1 - 1) // n + 1):
        for b in range(c0 // n, (c1 - 1) // n + 1):
            fra_c, til_c = max(c0, b * n), min(c1, (b + 1) * n)
            fra_k, til_k = max(k0, a * n), min(k1, (a + 1) * n)
            navn = f"N{a * FLIS:02d}E{b * FLIS:03d}"
            ut[k1 - til_k: k1 - fra_k, fra_c - c0: til_c - c0] = _les(navn, fra_c - b * n, (a + 1) * n - til_k, til_c - fra_c, til_k - fra_k)
    return ut, c0 / PX, k1 / PX


def treandel(rute: dem.Rute) -> np.ndarray:
    """Share of tree cover in every pixel of a UTM33 grid."""
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject

    rad, kol = rute.z.shape
    x = np.r_[np.linspace(rute.x0, rute.x0 + kol * rute.r, 9), np.linspace(rute.x0, rute.x0 + kol * rute.r, 9),
              np.full(9, rute.x0), np.full(9, rute.x0 + kol * rute.r)]
    y = np.r_[np.full(9, rute.y1), np.full(9, rute.y1 - rad * rute.r),
              np.linspace(rute.y1 - rad * rute.r, rute.y1, 9), np.linspace(rute.y1 - rad * rute.r, rute.y1, 9)]
    lon, lat = dem.FRA_UTM.transform(x, y)
    k, vest, nord = klasser(lon.min() - 0.001, lat.min() - 0.001, lon.max() + 0.001, lat.max() + 0.001)
    ut = np.full((rad, kol), np.nan, "float32")
    reproject((k == SKOG).astype("float32"), ut, src_transform=from_origin(vest, nord, 1 / PX, 1 / PX), src_crs="EPSG:4326",
              dst_transform=from_origin(rute.x0, rute.y1, rute.r, rute.r), dst_crs="EPSG:25833", resampling=Resampling.average,
              init_dest_nodata=False)
    assert np.isfinite(ut).all(), "WorldCover warp left holes"
    return ut


def tell(rute: dem.Rute, andel: np.ndarray, x: float, y: float) -> dict | None:
    """{"ha", "hoyde" (median)} of the skiable forest around (x, y), or None if there is none."""
    s, _ = helning.helning_retning(rute.z, rute.r)
    gx, gy = rute.xy()
    med = ((np.hypot(gx - x, gy - y) <= helning.RADIUS) & (s >= helning.BRATT_FRA) & (s <= helning.BRATT_TIL)
           & (rute.z >= LAVEST) & (rute.z <= HOYEST) & (andel >= ANDEL))
    ha = int(round(float(med.sum()) * (rute.r / 100.0) ** 2))
    return {"ha": ha, "hoyde": int(round(float(np.median(rute.z[med]))))} if ha else None


def rundt(x: float, y: float) -> dict | None:
    """StedTerreng.skog for the point (x, y)."""
    rute = dem.glo30(x, y, helning.RADIUS + 100)
    return tell(rute, treandel(rute), x, y)
