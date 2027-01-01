"""How much the weather forecasts disagree, and how far that pulls the chance towards normal. Arrays, for places and cells alike.

A class is a number: 0 enig, 1 litt, 2 mye (index in KLASSER), UKJENT = can't be known.
All weights and limits are ASSUMPTIONS (`antatt` in params.json): no forecast day has been tested yet.
"""
import numpy as np

from .tilpasning import normal_for

KLASSER = ("enig", "litt", "mye")
ENIG, LITT, MYE = range(3)
UKJENT = -1


def naermest_50(vinduer):
    """Precipitation probability (..., windows) → the known window that disagrees most, i.e. nearest 50 %. NaN if none is known.

    ECMWF's 24 h windows start at 00 and 12 UTC, six hours off NVE's 06-06 day, so two windows cover a day. For today one of them
    often began before the run and doesn't exist. That is no reason to call the day unknown.
    """
    v = np.asarray(vinduer, dtype=float)
    avstand = np.where(np.isfinite(v), np.abs(v - 50), np.inf)
    beste = np.take_along_axis(v, avstand.argmin(axis=-1)[..., None], axis=-1)[..., 0]
    return np.where(np.isfinite(beste), beste, np.nan)


def dagklasse(t850, ws850, tpg5, tpg10, grenser):
    """Worst class of each day. UKJENT if a value is missing and the others don't already say 'mye'. Arguments of the same shape.

    tpg5/tpg10: probability (%) of more than 5/10 mm in 24 h. Near 50 % = the members disagree.
    """
    def mot_50(x):
        return -np.abs(np.asarray(x, dtype=float) - 50)

    tpg = mot_50(grenser["tpg_litt"][0]), mot_50(grenser["tpg_mye"][0])
    verst, ukjent = ENIG, False
    for verdi, (litt, mye) in ((t850, grenser["t850"]), (ws850, grenser["ws850"]), (mot_50(tpg5), tpg), (mot_50(tpg10), tpg)):
        v = np.asarray(verdi, dtype=float)
        kjent = np.isfinite(v)
        verst = np.maximum(verst, np.select([kjent & (v >= mye), kjent & (v >= litt)], [MYE, LITT], ENIG))
        ukjent = ukjent | ~kjent
    return np.where(ukjent & (verst < MYE), UKJENT, verst)


def sprik_serie(klasser):
    """(n, days) from today on → the worst class from today up to each day, because the snow remembers."""
    k = np.asarray(klasser)
    verst = np.maximum.accumulate(np.maximum(k, ENIG), axis=-1)
    ukjent = np.logical_or.accumulate(k == UKJENT, axis=-1)
    return np.where(ukjent & (verst < MYE), UKJENT, verst)


def vekt(dag, sprik, modell):
    """How much a chance on lead day `dag` counts, 0–1. Unknown spread counts as 'mye'. Today counts in full."""
    antatt = modell["antatt"]
    dag, sprik = np.broadcast_arrays(dag, sprik)
    w_sprik = np.array([antatt["w_sprik"][k] for k in KLASSER])[np.where(sprik == UKJENT, MYE, sprik)]
    return np.where(dag == 0, 1.0, np.asarray(antatt["w_dag"], dtype=float)[dag] * w_sprik)


def trekk(raa, dag, sprik, datoer, modell):
    """Raw chance 0–0.95 on lead day `dag` → shown chance, whole % 0–95. NaN gives -1 = missing. Today is not pulled.

    datoer: the ski day of each element along the last axis. Every day is pulled towards what is normal on that date."""
    raa, normal = np.asarray(raa, dtype=float), np.array([normal_for(d, modell) for d in datoer])
    vist = np.clip(np.round(100 * (normal + vekt(dag, sprik, modell) * (raa - normal))), 0, 95)
    return np.where(np.isfinite(raa), np.nan_to_num(vist), -1).astype(np.int16)
