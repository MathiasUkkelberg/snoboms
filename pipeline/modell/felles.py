"""The one calculation behind both places (sted.py, n = 1) and terrain cells (celler.py, n = thousands). Arrays in, arrays out.

Whatever decides a chance, SAFETY rule 5 or which reasons apply is here or in the modules it calls, never in sted.py or celler.py.
So the map and the list can't say different things about the same input.
"""
import datetime as dt

import numpy as np

from . import grunner
from .fare import vent_kode
from .kjerne import kjor, nedbor, poeng, start_etter_hull, vindserie
from .tilpasning import sjanse_av
from .usikkerhet import dagklasse, naermest_50, sprik_serie, trekk

SERIER = ("rr", "rrl", "tm", "sd", "nve_vind", "ec_vind", "ec_vind_maks")


def felt(kilde, navn, form):
    """kilde[navn] as floats of shape `form` (a trailing None = any length). Not there or None: all missing."""
    v = (kilde or {}).get(navn)
    if v is None:
        return np.full([m or 1 for m in form], np.nan)
    v = np.asarray(v, dtype=float)
    if v.ndim != len(form) or any(m is not None and m != k for m, k in zip(form, v.shape)):
        raise ValueError(f"{navn} has shape {v.shape}, expected {form}")
    return v


def merkelapper(datoer, dager):
    """The position in `datoer` of each ski day's own label (it can lie past the end). Today must be in `datoer`."""
    datoer = [dt.date.fromisoformat(str(d)) for d in datoer]
    if not datoer or datoer != [datoer[0] + dt.timedelta(i) for i in range(len(datoer))]:
        raise ValueError("inn['datoer'] must be consecutive days")
    k = np.array([(dt.date.fromisoformat(str(d)) - datoer[0]).days for d in dager])
    if not len(k) or (k < 0).any() or k[0] >= len(datoer):
        raise ValueError("today must be in inn['datoer']")
    return k


def _ved(x, i):
    """x[:, i], NaN where i lies past the end of the series."""
    siste = x.shape[1] - 1
    return np.where(i <= siste, x[:, np.minimum(i, siste)], np.nan)


def regn_ut(inn, dager, modell, uten_alltid=()):
    """n rows × K ski days.

    inn: datoer (consecutive, today-45 … today+9), SERIER (n, dates), z_celle and z = the height to compute for (n,),
         temp_ski (n, K), spredning {t850 ws850: (n, K); tpg5 tpg10: (n, K, windows)}. NaN or absent = missing.
    uten_alltid: effects (kjerne.EFFEKTER) that don't exist in any of the runs. Only for the modes: Pudder is the model with all of them.
    State for ski day D is label D. Label D+1 is needed too (snow during the day, rule 5): without it D has no chance.
    → k (K,) labels · score (n, K) · raa (n, K) chance 0–0.95 before the pull, NaN = missing · sjanse (n, K) whole %, -1 = missing · vent (n, K) index in fare.VENT · sprik (n, K) class ·
      styrker (n, K, codes) · t {state: (n, dates)} · nysno, regn (n, dates) cm and mm per day, also where the history has a hole
    """
    k = merkelapper(inn["datoer"], dager)
    i_dag, n, d, antall = int(k[0]), len(inn["z"]), len(inn["datoer"]), len(k)
    p = modell["params"]
    rr, rrl, tm, sd, nve_vind, ec_vind, ec_maks = (felt(inn, navn, (n, d)) for navn in SERIER)
    z_celle, z = felt(inn, "z_celle", (n,)), felt(inn, "z", (n,))

    # Per row, one run of the model and one without each effect, for the reasons. Rows of the same place lie together.
    kj = len(grunner.KJORINGER)
    uten = {e: np.tile(v | (e in uten_alltid), n) for e, v in grunner.uten_matrise().items()}
    serier = [np.repeat(x, kj, axis=0) for x in start_etter_hull([rr, tm, sd, vindserie(nve_vind, ec_vind)], i_dag)]
    alle = kjor(*serier, np.repeat(z_celle, kj), np.repeat(z, kj), p, uten)
    alle_score = _ved(poeng(alle, p, uten), k).reshape(n, kj, antall)
    raa = sjanse_av(alle_score, dager, modell)
    t = {navn: v[::kj] for navn, v in alle.items()}

    # Day by day, without memory: rule 5 must work even where the history has a hole.
    fritt = nedbor(rr, tm, z_celle, z, p)
    regn = np.fmax(fritt["regn"], rrl)                     # rain according to us at this height or NVE in the cell
    nysno = np.round(fritt["nysno"], 1)                    # rounded first, so the rule agrees with the numbers on screen
    par = np.stack([k, k + 1], axis=-1)
    vent = vent_kode(*(_ved(x, par) for x in (nysno, regn, sd, ec_maks)), finnes=par < d)

    spredning = inn.get("spredning")
    sprik = sprik_serie(dagklasse(*(felt(spredning, navn, (n, antall)) for navn in ("t850", "ws850")),
                                  *(naermest_50(felt(spredning, navn, (n, antall, None))) for navn in ("tpg5", "tpg10")),
                                  modell["antatt"]["sprik"]))
    hel_neste = np.logical_and.reduce([np.isfinite(_ved(x, k + 1)) for x in (rr, tm, sd)])
    egen = np.where(hel_neste, raa[:, 0], np.nan)
    sjanse = trekk(egen, np.arange(antall), sprik, dager, modell)

    # The card's ski-hour temperature, moved to the label most of that day belongs to.
    temp_kort, inne = np.full((n, d), np.nan), k + 1 < d
    temp_kort[:, k[inne] + 1] = felt(inn, "temp_ski", (n, antall))[:, inne]
    styrker = grunner.styrker(k, i_dag, t, raa, temp_kort, sprik)
    styrker[sjanse < 0] = 0                                # no chance: nothing to explain
    return {"k": k, "score": alle_score[:, 0], "raa": egen, "sjanse": sjanse, "vent": vent, "sprik": sprik, "styrker": styrker, "t": t,
            "nysno": nysno, "regn": regn}
