"""Terrain sources. Every terrain download of `pipeline.terreng` goes through here.

GLO-30 (Copernicus, AWS open data): a surface model, ~30 m, the same data on both sides of the border.
    Used for slope, aspect and hectares everywhere, and for summit heights in Sweden.
Kartverket: the terrain model behind hoydedata.no (1 m, served as WCS windows and as point heights). Norway only.
    Used for summit heights and for the internal parking-to-summit check.

All grids are EPSG:25833, north up, rows running north to south.
"""
from __future__ import annotations

import math
import os
import time
from dataclasses import dataclass

import numpy as np
import requests
from pyproj import Transformer

from pipeline.kilder.nett import UA

GLO30 = "https://copernicus-dem-30m.s3.amazonaws.com/{n}/{n}.tif"
WCS = "https://wcs.geonorge.no/skwms1/wcs.hoyde-dtm-nhm-25833"
PUNKT = "https://ws.geonorge.no/hoydedata/v1/punkt"
PX_LAT, PX_LON = 3600, 1800                     # GLO-30 pixels per degree between 60 and 70 degrees north
TIL_UTM = Transformer.from_crs(4326, 25833, always_xy=True)
FRA_UTM = Transformer.from_crs(25833, 4326, always_xy=True)

_s = requests.Session()
_s.headers["User-Agent"] = UA


def hent(url: str, *, params=None, forsok: int = 4, timeout: float = 90, data=None) -> requests.Response:
    """GET (or POST when data is given) with back-off."""
    for k in range(forsok):
        try:
            r = (_s.get(url, params=params, timeout=timeout) if data is None
                 else _s.post(url, params=params, data=data, timeout=timeout))
            if r.status_code == 200:
                return r
            if r.status_code not in (429, 500, 502, 503, 504):
                r.raise_for_status()
            feil = f"HTTP {r.status_code}"
        except (requests.ConnectionError, requests.Timeout) as e:
            feil = type(e).__name__
        time.sleep(2 ** (k + 1))
    raise RuntimeError(f"no answer from {url.split('?')[0]}: {feil}")


@dataclass
class Rute:
    """A height grid. (x0, y1) is the outer upper left corner, r the cell size in metres."""
    z: np.ndarray
    x0: float
    y1: float
    r: float

    def celle(self, x: float, y: float) -> tuple[int, int]:
        return int((self.y1 - y) // self.r), int((x - self.x0) // self.r)

    def xy(self) -> tuple[np.ndarray, np.ndarray]:
        rad, kol = self.z.shape
        return (self.x0 + self.r * (np.arange(kol) + 0.5))[None, :], (self.y1 - self.r * (np.arange(rad) + 0.5))[:, None]


def glo30_ruter() -> set[str]:
    """Names of every 1 x 1 degree tile that exists. A tile that isn't listed is open sea."""
    navn = set(hent(GLO30.split("/{n}")[0] + "/tileList.txt").text.split())
    assert len(navn) > 20_000, "GLO-30's tile list looks incomplete"
    return navn


def glo30(x: float, y: float, halv: float, r: float = 25.0, finnes: set[str] | None = None) -> Rute:
    """GLO-30 around (x, y), +-halv metres, resampled bilinearly to r metres. Full resolution, never an overview."""
    import rasterio
    from rasterio.transform import from_origin
    from rasterio.warp import Resampling, reproject
    from rasterio.windows import Window

    os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
    os.environ.setdefault("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif")
    x0, y1 = math.floor((x - halv) / r) * r, math.ceil((y + halv) / r) * r
    n = int(math.ceil(2 * halv / r))
    kant = np.linspace(0, n * r, 9)
    lon, lat = FRA_UTM.transform(np.r_[x0 + kant, x0 + kant, np.full(9, x0), np.full(9, x0 + n * r)],
                                 np.r_[np.full(9, y1), np.full(9, y1 - n * r), y1 - kant, y1 - kant])
    # global pixel numbers: column = lon * PX_LON, k = lat * PX_LAT (pixel centres)
    c0, c1 = math.floor(lon.min() * PX_LON) - 3, math.ceil(lon.max() * PX_LON) + 3
    k0, k1 = math.floor(lat.min() * PX_LAT) - 3, math.ceil(lat.max() * PX_LAT) + 3
    mosaikk = np.full((k1 - k0 + 1, c1 - c0 + 1), np.nan, "float32")
    for a in range((k0 - 1) // PX_LAT, (k1 - 1) // PX_LAT + 1):
        for b in range(c0 // PX_LON, c1 // PX_LON + 1):
            navn = f"Copernicus_DSM_COG_10_N{a:02d}_00_E{b:03d}_00_DEM"
            # tile (a, b) holds columns b*PX_LON .. +1799 and, top row first, k = (a+1)*PX_LAT .. a*PX_LAT+1
            fra_k, til_k = max(k0, a * PX_LAT + 1), min(k1, (a + 1) * PX_LAT)
            fra_c, til_c = max(c0, b * PX_LON), min(c1, (b + 1) * PX_LON - 1)
            if fra_k > til_k or fra_c > til_c:
                continue
            if finnes is not None and navn not in finnes:                    # open sea: there is no tile
                mosaikk[k1 - til_k: k1 - fra_k + 1, fra_c - c0: til_c - c0 + 1] = 0.0
                continue
            vindu = Window(fra_c - b * PX_LON, (a + 1) * PX_LAT - til_k, til_c - fra_c + 1, til_k - fra_k + 1)
            for forsok in range(3):
                try:
                    with rasterio.open("/vsicurl/" + GLO30.format(n=navn)) as s:
                        assert (s.width, s.height) == (PX_LON, PX_LAT), navn
                        d = s.read(1, window=vindu)
                    break
                except rasterio.errors.RasterioIOError:
                    if forsok == 2:
                        raise
                    time.sleep(3)
            mosaikk[k1 - til_k: k1 - fra_k + 1, fra_c - c0: til_c - c0 + 1] = d
    assert not np.isnan(mosaikk).any(), "GLO-30 window has holes"
    ut = np.full((n, n), np.nan, "float32")
    reproject(mosaikk, ut, src_transform=from_origin((c0 - 0.5) / PX_LON, (k1 + 0.5) / PX_LAT, 1 / PX_LON, 1 / PX_LAT), src_crs="EPSG:4326",
              dst_transform=from_origin(x0, y1, r, r), dst_crs="EPSG:25833", resampling=Resampling.bilinear, init_dest_nodata=False)
    assert np.isfinite(ut).all(), "GLO-30 warp left holes"
    return Rute(ut, x0, y1, r)


def kartverket(x0: float, y0: float, x1: float, y1: float, r: float) -> Rute:
    """Kartverket's terrain model over a box at r metres, fetched in pieces the service accepts."""
    import rasterio
    from rasterio.io import MemoryFile

    x0, y0 = math.floor(x0 / r) * r, math.floor(y0 / r) * r
    kol, rad = int(math.ceil((x1 - x0) / r)), int(math.ceil((y1 - y0) / r))
    topp = y0 + rad * r
    z = np.full((rad, kol), np.nan, "float32")
    for i in range(0, rad, 1500):
        for j in range(0, kol, 1500):
            h, w = min(1500, rad - i), min(1500, kol - j)
            boks = f"{x0 + j * r},{topp - (i + h) * r},{x0 + (j + w) * r},{topp - i * r}"
            svar = hent(WCS, params={"service": "WCS", "version": "1.0.0", "request": "GetCoverage", "coverage": "nhm_dtm_topo_25833",
                                     "crs": "EPSG:25833", "bbox": boks, "width": w, "height": h, "format": "GeoTIFF"})
            if not svar.headers.get("Content-Type", "").startswith("image/"):
                raise RuntimeError("Kartverket WCS answered with something else than an image")
            with MemoryFile(svar.content) as m, m.open() as s:
                assert isinstance(s, rasterio.DatasetReader) and (s.height, s.width) == (h, w)
                z[i:i + h, j:j + w] = s.read(1)
    z[(z < -100) | (z > 3000)] = np.nan
    return Rute(z, x0, topp, r)


def punktrute(x0: float, y0: float, x1: float, y1: float, r: float) -> tuple[Rute, str]:
    """A small Kartverket grid from the point-height service, for when the WCS is down. (grid, data sources named)."""
    kol, rad = int(math.ceil((x1 - x0) / r)), int(math.ceil((y1 - y0) / r))
    assert kol * rad <= 2000, "the point service is for small windows only"
    gx, gy = np.meshgrid(x0 + r * (np.arange(kol) + 0.5), y0 + r * (rad - np.arange(rad) - 0.5))
    lon, lat = FRA_UTM.transform(gx.ravel(), gy.ravel())
    svar = punkthoyder([(round(float(a), 7), round(float(o), 7)) for a, o in zip(lat, lon)])
    z = np.array([np.nan if h is None else h for h, _ in svar], "float32").reshape(rad, kol)
    return Rute(z, x0, y0 + rad * r, r), ",".join(sorted({str(k) for _, k in svar}))


def punkthoyder(punkter: list[tuple[float, float]]) -> list[tuple[float | None, str | None]]:
    """(height, data source) from Kartverket for (lat, lon) points."""
    ut = []
    for i in range(0, len(punkter), 50):
        liste = "[" + ",".join(f"[{lon},{lat}]" for lat, lon in punkter[i:i + 50]) + "]"
        svar = hent(PUNKT, params={"koordsys": 4258, "punkter": liste}).json()
        ut += [(p.get("z"), p.get("datakilde")) for p in svar["punkter"]]
    return ut
