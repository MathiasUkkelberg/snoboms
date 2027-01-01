"""The snow profile over time: 6 days back, today, 8 ahead (ProfilDag). Drawn by the model, not dug.

All thicknesses but the soft snow and the total are ASSUMPTIONS for the drawing (ops/specs/phase-2.md §6). They touch no chance.
"""
import datetime as dt

import numpy as np

from .grunner import _verste_dag
from .sted import regn_sted, _tall
from .usikkerhet import KLASSER, MYE, UKJENT

TILBAKE = 6
PAKKET_ANDEL = 0.5                                        # packed snow is half as thick as the loose snow the wind took
SKARE_CM, SKARE_MIN = 1, 0.3                              # cm drawn when the crust (0–1) is at least this strong
# Half the width of `spenn` per spread class: share of the forecast snow since today, plus cm per day ahead (the forecasts can
# disagree about snow that our one forecast doesn't have).
SPENN_ANDEL = {"enig": 0.2, "litt": 0.35, "mye": 0.5}
SPENN_CM = {"enig": 0.0, "litt": 0.5, "mye": 1.0}


def _pakket(tap_vind, settle):
    """cm of wind-packed snow per label: what the wind took, half as thick, settling like the rest."""
    ut, lag = np.zeros(len(tap_vind)), 0.0
    for i, tap in enumerate(np.nan_to_num(tap_vind)):
        ut[i] = lag = lag * settle + PAKKET_ANDEL * tap
    return ut


def _lag(t, pakket, settle, k):
    """Layers from the ground up at label k, each > 0 cm, adding up to the card's `sale`. [] = bare ground.

    The card's rounded numbers are used, so the profile never says anything else than the card. Little snow: the loose snow comes first,
    then the crust, then the packed snow. The rest is old snow.
    """
    sale = _tall(t["sale"][k])
    los = min(_tall(t["los"][k]), sale)
    nysno = min(_tall(t["nysno"][k], 1), los)
    skare = min(SKARE_CM if t["skorpe"][k] >= SKARE_MIN else 0, sale - los)
    vind = min(_tall(pakket[k]), sale - los - skare)
    midten = [("skare", skare), ("vindpakket", vind)]
    if skare and vind:
        frosset = np.flatnonzero(t["fros"][:k + 1] == 1)[-1]
        if frosset > _verste_dag(t["tap_vind"], t["tap_vind"] > 0, settle, k):    # froze after the wind that mattered most: crust on top
            midten.reverse()
    lag = [("gammel", sale - los - skare - vind), *midten, ("los", round(los - nysno, 1)), ("nysno", nysno)]
    return [{"type": type_, "cm": cm} for type_, cm in lag if cm > 0]


def lag_profil(sted, inn, dager, modell):
    """→ ProfilDag for today-6 … the last of `dager`. Same arguments as lag_sted, without the danger.

    lag None = missing data. spenn is given for forecast days only: we have no measure of how wrong NVE's analysis is.
    """
    r, _ = regn_sted(sted, inn, dager, modell)
    t = {navn: v[0] for navn, v in r["t"].items()}
    settle, i_dag = modell["params"]["settle"], int(r["k"][0])
    pakket = _pakket(t["tap_vind"], settle)
    start, ut = dt.date.fromisoformat(str(dager[0])), []
    for d in range(-TILBAKE, len(dager)):
        k = i_dag + d
        kjent = 0 <= k < len(t["sale"]) and np.isfinite(t["sale"][k])
        spenn = None
        if kjent and d > 0:
            klasse = KLASSER[MYE if r["sprik"][0, d] == UKJENT else r["sprik"][0, d]]
            halv = SPENN_ANDEL[klasse] * t["nysno"][i_dag + 1:k + 1].sum() + SPENN_CM[klasse] * d
            sale = _tall(t["sale"][k])
            spenn = [max(0, sale - _tall(halv)), sale + _tall(halv)]
        ut.append({"dato": str(start + dt.timedelta(d)), "prognose": d > 0, "lag": _lag(t, pakket, settle, k) if kjent else None, "spenn": spenn})
    return ut
