"""Which day stands out, for a place or an area (ops/specs/phase-2.md §6).

Picked on the RAW chance. The shown chance is pulled towards normal as lead time grows, so a bad place at a steady 20 % shows 40 %
on day 8 and would always look best there. The shown chance can only take the day away again: nobody believes "best day: Friday, 56 %"
beside 75 % tomorrow.
"""
import numpy as np

from .tilpasning import normal_for
from .usikkerhet import vekt

# ASSUMPTION, not tested. Not in params.json: it changes no chance, and `versjon` there says which model made the chances.
SKILLER_SEG = 8.0                                         # points


def beste_dag(raa, vist, kan, sprik, datoer, modell):
    """→ index of the best day, or None if no day stands out.

    raa: raw chance 0–0.95 per day from today, NaN = missing. vist: the chance the site shows, whole %. kan: whether the day may be chosen (danger, rule 5, closed). sprik: class per day.
    datoer: the days themselves, because normal follows the season.
    1. A day must be at least SKILLER_SEG points above the median of the days that may be chosen.
    2. Of those, the highest weight · (raw − min(median, normal on that date, normal over the whole winter)): near and sure days count more.
       Tie: the earliest. The last of the three keeps the spring's high normal from lifting a shaky 90 % above a sure 70 or 75 %.
    3. If that day shows more than SKILLER_SEG points less than the highest shown among the days that may be chosen, there is no best day.
    """
    raa = 100 * np.asarray(raa, dtype=float)
    med = np.asarray(kan, dtype=bool) & np.isfinite(raa)
    if not med.any():
        return None
    median = np.median(raa[med])
    skiller = med & (np.round(raa - median, 6) >= SKILLER_SEG)    # rounded: 58 − 50 must be 8 in floats too
    if not skiller.any():
        return None
    normal = 100 * np.minimum([normal_for(d, modell) for d in datoer], modell["normal"])
    verdi = vekt(np.arange(len(raa)), np.asarray(sprik), modell) * (raa - np.minimum(median, normal))
    best = int(np.where(skiller, np.round(verdi, 6), -np.inf).argmax())
    vist = np.asarray(vist, dtype=float)
    return None if vist[med].max() - vist[best] > SKILLER_SEG else best
