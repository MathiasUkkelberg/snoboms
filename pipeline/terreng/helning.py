"""Slope, aspect and what follows from them. Pure: grids in, numbers out, no network.

Definition of the skiable terrain of a place (kept from the prototype's grid scan, at 25 m instead of 100 m):
    slope 18-42 degrees, above 250 m, within RADIUS metres of the place point.
`heng`     hectares of it facing each of the eight directions (the way you look when you face downhill, TRUE north).
`skiHoyde` the 10th and 90th percentile of its height, so one cliff foot or one summit cell doesn't set the range.
"""
from __future__ import annotations

import numpy as np

from pipeline.terreng.dem import TIL_UTM, Rute

RETNINGER = ("N", "NØ", "Ø", "SØ", "S", "SV", "V", "NV")       # same order as contracts.ts
BRATT_FRA, BRATT_TIL, LAVEST = 18.0, 42.0, 250.0
RADIUS = 1500.0
KLASSER = ((18, 25), (25, 30), (30, 35), (35, 42))             # steepness classes, degrees (kept in grunnlag.json)


def nordavvik(lat, lon):
    """Bearing of TRUE north in the UTM33 grid, degrees clockwise from grid north (grid convergence).
    Several degrees at the edges of our area: enough to move hectares between direction sectors. Takes arrays too."""
    x0, y0 = TIL_UTM.transform(lon, lat)
    x1, y1 = TIL_UTM.transform(lon, np.asarray(lat) + 0.001)
    return np.degrees(np.arctan2(x1 - np.asarray(x0), y1 - np.asarray(y0)))


def helning_retning(z: np.ndarray, r: float, avvik: float = 0.0) -> tuple[np.ndarray, np.ndarray]:
    """(slope, aspect) in degrees. Aspect is the compass direction the slope FACES, i.e. downhill, from true north.
    Rows run north to south, so the row gradient is d/d(south)."""
    gs, go = np.gradient(z.astype("float64"), r)
    helning = np.degrees(np.arctan(np.hypot(go, gs)))
    retning = (np.degrees(np.arctan2(-go, gs)) - avvik) % 360
    return helning, retning


def sektor(retning: np.ndarray) -> np.ndarray:
    """Aspect in degrees to an index in RETNINGER. N is 337.5-22.5."""
    return (((np.asarray(retning) + 22.5) % 360) // 45).astype(int)


def heng(rute: Rute, x: float, y: float, avvik: float, radius: float = RADIUS) -> dict:
    """{"heng": {direction: ha}, "skiHoyde": [low, high] | None, "klasser": {"18-25": ha, ...}}"""
    s, a = helning_retning(rute.z, rute.r, avvik)
    gx, gy = rute.xy()
    med = (np.hypot(gx - x, gy - y) <= radius) & (s >= BRATT_FRA) & (s <= BRATT_TIL) & (rute.z > LAVEST)
    ha = rute.r * rute.r / 10_000
    antall = np.bincount(sektor(a[med]), minlength=8)
    hoyder = rute.z[med]
    return {
        "heng": {n: int(round(float(k) * ha)) for n, k in zip(RETNINGER, antall)},
        "skiHoyde": [int(round(float(v))) for v in np.percentile(hoyder, (10, 90))] if hoyder.size else None,
        "klasser": {f"{f}-{t}": int(round(float(((s[med] >= f) & (s[med] < t if t < BRATT_TIL else s[med] <= t)).sum()) * ha)) for f, t in KLASSER},
    }


def laveste_terskel(rute: Rute, a: tuple[float, float], b: tuple[float, float], snapp: float = 60.0,
                    fra: int = 10, til: int = 65) -> int | None:
    """The lowest whole number of degrees t for which a and b (x, y) are joined by neighbouring cells all flatter than t.
    Each end may start in any such cell within `snapp` metres: road cuts and summit blocks are not the route.
    None if not even `til` joins them. INTERNAL veto only: it says nothing about whether a slope is a good idea."""
    from scipy import ndimage

    s, _ = helning_retning(rute.z, rute.r)
    gx, gy = rute.xy()
    ved_a = np.hypot(gx - a[0], gy - a[1]) <= snapp
    ved_b = np.hypot(gx - b[0], gy - b[1]) <= snapp

    def henger_sammen(t: int) -> bool:
        flekk, _ = ndimage.label(s < t, structure=np.ones((3, 3)))
        felles = np.intersect1d(flekk[ved_a], flekk[ved_b])
        return bool((felles > 0).any())

    if not henger_sammen(til):
        return None
    lav, hoy = fra, til
    while lav < hoy:
        midt = (lav + hoy) // 2
        if henger_sammen(midt):
            hoy = midt
        else:
            lav = midt + 1
    return lav
