"""The terrain scan: chance, SAFETY rule 5 and the strongest reasons for many 1 km cells. Same calculation as for places (felles.py).

A cell is computed at the height it comes with: no third-of-the-way rule, no adjustment for sun or height inside the cell.
"""
import numpy as np

from . import grunner
from .felles import SERIER, regn_ut

BLOKK = 4000                                              # cells at a time, for memory


def lag_celler(inn, dager, modell, blokk=BLOKK):
    """→ {sjanse: int16 (n, days) whole %, -1 = missing; vent: bool; for_, mot: uint8, numbers from CELLE_FOR / CELLE_MOT, 0 = none}.

    inn: datoer, SERIER (n, dates), z_celle and z (n,), temp_ski (n, days), spredning {t850 ws850: (n, days); tpg5 tpg10: (n, days, 2)}.
    dager: today … +8. NaN = missing. `vent` is known also where the chance is missing. Danger is not here: the map asks celleVisning().
    """
    rader = {navn: inn.get(navn) for navn in (*SERIER, "z_celle", "z", "temp_ski")}
    spredning = inn.get("spredning") or {}
    n = len(inn["z"])
    for navn, v in (*rader.items(), *spredning.items()):
        if v is not None and len(v) != n:
            raise ValueError(f"{navn} has {len(v)} rows, z has {n}")

    form = (n, len(dager))
    ut = {"sjanse": np.full(form, -1, dtype=np.int16), "vent": np.zeros(form, dtype=bool),
          "for_": np.zeros(form, dtype=np.uint8), "mot": np.zeros(form, dtype=np.uint8)}
    for start in range(0, n, blokk):
        del_ = slice(start, start + blokk)
        r = regn_ut({"datoer": inn["datoer"], **{navn: None if v is None else v[del_] for navn, v in rader.items()},
                     "spredning": {navn: None if v is None else v[del_] for navn, v in spredning.items()}}, dager, modell)
        ut["sjanse"][del_] = r["sjanse"]
        ut["vent"][del_] = r["vent"] > 0
        ut["for_"][del_] = grunner.sterkest(r["styrker"], grunner.CELLE_FOR)
        ut["mot"][del_] = grunner.sterkest(r["styrker"], grunner.CELLE_MOT)
    return ut
