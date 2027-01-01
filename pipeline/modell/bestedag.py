"""Which day stands out, for a place or an area (ops/specs/phase-2.md §6).

Always judged on the RAW chance. The shown chance is pulled towards normal as lead time grows, so a bad place at a steady 20 % shows 40 %
on day 8 and would always look best there.
"""
import numpy as np

from .tilpasning import normal_for
from .usikkerhet import vekt

# ASSUMPTION, not tested. Not in params.json: it changes no chance, and `versjon` there says which model made the chances.
SKILLER_SEG = 8.0                                         # points


def beste_dag(raa, kan, sprik, datoer, modell):
    """→ index of the best day, or None if no day stands out.

    raa: raw chance 0–0.95 per day from today, NaN = missing. kan: whether the day may be chosen (danger, closed). sprik: class per day.
    datoer: the days themselves, because normal follows the season.
    1. A day must be at least SKILLER_SEG points above the median of the days that may be chosen.
    2. Of those, the highest weight · (raw − min(median, normal)): near and sure days count more. Tie: the earliest.
    """
    raa = 100 * np.asarray(raa, dtype=float)
    med = np.asarray(kan, dtype=bool) & np.isfinite(raa)
    if not med.any():
        return None
    median = np.median(raa[med])
    skiller = med & (np.round(raa - median, 6) >= SKILLER_SEG)    # rounded: 58 − 50 must be 8 in floats too
    if not skiller.any():
        return None
    normal = 100 * np.array([normal_for(d, modell) for d in datoer])
    verdi = vekt(np.arange(len(raa)), np.asarray(sprik), modell) * (raa - np.minimum(median, normal))
    return int(np.where(skiller, np.round(verdi, 6), -np.inf).argmax())
