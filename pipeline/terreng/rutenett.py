"""The 1 km cells: NVE's grid and what is counted inside each cell. Pure: grids in, numbers out, no network.

NVE (seNorge) cell index in EPSG:25833: gts = row*1195 + col, col = (x + 75000) // 1000, row = (8000000 - y) // 1000.
A block is 50 x 50 cells at 25 m, so 40 x 40 pixels make one cell and no pixel is shared between cells.
"""
from __future__ import annotations

import numpy as np

from pipeline.terreng import helning

NCOL = 1195
X_NULL, Y_NULL = -75_000, 8_000_000
PIKSEL = 25.0
PR_CELLE = 40                        # pixels along a cell side
CELLER_PR_BLOKK = 50
HALO = 4                             # pixels around a block, so gradients at its edge are real
RETN_ANDEL = 0.15                    # contracts.ts: bit i = at least 15 % of the skiable slopes face RETNINGER[i]
VILLREIN_ANDEL = 0.05                # phase-2 §8: the bit is set when >= 5 % of the cell is inside


def gts(rad, kol):
    return np.asarray(rad) * NCOL + np.asarray(kol)


def rad_kol(indeks):
    return np.asarray(indeks) // NCOL, np.asarray(indeks) % NCOL


def sentrum(indeks):
    """(x, y) of the cell centre: the formula in contracts.ts."""
    rad, kol = rad_kol(indeks)
    return kol * 1000 + X_NULL + 500, Y_NULL - 500 - rad * 1000


def celle(x, y):
    return gts(((Y_NULL - np.asarray(y)) // 1000).astype(int), ((np.asarray(x) - X_NULL) // 1000).astype(int))


def per_celle(a: np.ndarray, n: int) -> np.ndarray:
    """(n*40, n*40) pixels -> (n, n, 1600)."""
    p = PR_CELLE
    return a.reshape(n, p, n, p).transpose(0, 2, 1, 3).reshape(n, n, p * p)


def celletall(z: np.ndarray, avvik: np.ndarray, forbud: np.ndarray, villrein: np.ndarray) -> dict:
    """What is in each cell of one block.

    z        heights (n*40 + 2*HALO square), rows north to south
    avvik    (n, n) bearing of true north per cell, degrees
    forbud   (n*40 square) pixels inside an area with an entry ban
    villrein (n*40 square) pixels inside a wild reindeer area
    Skiable = the definition in helning.py: 18-42 degrees above 250 m. Aspect is from TRUE north, downhill.
    """
    n = avvik.shape[0]
    helling, retning = helning.helning_retning(z, PIKSEL)
    inn = slice(HALO, -HALO)
    helling, retning, z = helling[inn, inn], retning[inn, inn], z[inn, inn]
    assert z.shape == (n * PR_CELLE, n * PR_CELLE)
    retning = (retning - np.repeat(np.repeat(avvik, PR_CELLE, 0), PR_CELLE, 1)) % 360
    ski = (helling >= helning.BRATT_FRA) & (helling <= helning.BRATT_TIL) & (z > helning.LAVEST)

    s = per_celle(ski, n)
    antall = s.sum(2)
    nr = np.broadcast_to(np.arange(n * n).reshape(n, n, 1), s.shape)
    sektorer = np.bincount((nr[s] * 8 + helning.sektor(per_celle(retning, n)[s])), minlength=n * n * 8).reshape(n, n, 8)
    hoyder = per_celle(z, n)
    median = np.zeros((n, n))
    har = antall > 0
    median[har] = np.nanmedian(np.where(s[har], hoyder[har], np.nan), axis=1)
    return {
        "ski": antall,
        "sektorer": sektorer,
        "median": median,
        "topp": hoyder.max(2),
        "villrein": per_celle(villrein, n).mean(2),
        "forbudt": per_celle(ski & forbud, n).any(2),
        "maske": ski,
    }


def retn_bits(sektorer: np.ndarray) -> np.ndarray:
    """(..., 8) counts -> uint8 bits."""
    sum_ = sektorer.sum(-1, keepdims=True)
    med = (sektorer >= RETN_ANDEL * sum_) & (sum_ > 0)
    return (med << np.arange(8)).sum(-1).astype("uint8")
