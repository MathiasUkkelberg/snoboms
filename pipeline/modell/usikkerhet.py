"""How much the weather forecasts disagree, and how far that pulls the chance towards normal.

All weights and limits are ASSUMPTIONS (`antatt` in params.json): no forecast day has been tested yet.
"""
import math

KLASSER = ("enig", "litt", "mye")


def _verdier(x):
    """A number, or several (one per time window), as a list of float with NaN for missing."""
    x = x if isinstance(x, (list, tuple)) or hasattr(x, "__len__") else [x]
    return [math.nan if v is None else float(v) for v in x] or [math.nan]


def _klasse(verdi, litt, mye):
    return "mye" if verdi >= mye else "litt" if verdi >= litt else "enig"


def dagklasse(t850, ws850, tpg5, tpg10, grenser):
    """Worst class of one day. None if it can't be known: a value is missing and the others don't already say 'mye'.

    tpg5/tpg10: probability (%) of more than 5/10 mm in 24 h. Near 50 % = the members disagree. ECMWF's windows start at 00 and 12 UTC,
    six hours off NVE's 06-06 day, so a day is covered by the two windows that overlap it most (18 h each). Pass both, or the
    one nearest 50 %. The worst counts.
    """
    klasser, ukjent = ["enig"], False
    for verdier, tolk in (
        (_verdier(t850), lambda v: _klasse(v, *grenser["t850"])),
        (_verdier(ws850), lambda v: _klasse(v, *grenser["ws850"])),
        (_verdier(tpg5) + _verdier(tpg10), lambda v: _klasse(-abs(v - 50), -abs(grenser["tpg_litt"][0] - 50), -abs(grenser["tpg_mye"][0] - 50))),
    ):
        for v in verdier:
            if math.isfinite(v):
                klasser.append(tolk(v))
            else:
                ukjent = True
    verst = max(klasser, key=KLASSER.index)
    return None if ukjent and verst != "mye" else verst


def sprik_serie(dager, grenser):
    """Class for each ski day = the worst from today up to that day, because the snow remembers. dager: dicts for dagklasse."""
    ut, verst, ukjent = [], "enig", False
    for d in dager:
        klasse = dagklasse(d.get("t850"), d.get("ws850"), d.get("tpg5"), d.get("tpg10"), grenser)
        if klasse is None:
            ukjent = True
        else:
            verst = max(verst, klasse, key=KLASSER.index)
        ut.append(None if ukjent and verst != "mye" else verst)
    return ut


def trekk(raa, dag, sprik, modell):
    """Raw chance 0–0.95 on lead day `dag` → shown chance, whole % 0–95. Unknown spread counts as 'mye'. Today is not pulled."""
    antatt, normal = modell["antatt"], modell["normal"]
    w = 1.0 if dag == 0 else antatt["w_dag"][dag] * antatt["w_sprik"][sprik or "mye"]
    return int(min(95, max(0, round(100 * (normal + w * (raa - normal))))))
