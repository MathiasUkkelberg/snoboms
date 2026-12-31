"""One place, today to +8, in the contract's format (StedPrognose). Missing input gives None, never a number."""
import datetime as dt

import numpy as np

from . import grunner
from .fare import er_stengt, rangering, vent
from .kjerne import hoyde, kjor, nedbor, poeng, start_etter_hull, vindserie
from .tilpasning import kalibrer
from .usikkerhet import sprik_serie, trekk


def _tall(x, desimaler=0):
    """→ int or float for JSON, or None if missing."""
    if x is None or not np.isfinite(x):
        return None
    return round(float(x), desimaler) if desimaler else int(round(float(x)))


def _serie(inn, navn, n):
    v = inn.get(navn)
    v = np.full(n, np.nan) if v is None else np.asarray(v, dtype=float)
    if v.shape != (n,):
        raise ValueError(f"{navn} has shape {v.shape}, datoer has {n} days")
    return v


def _dag(kilde, navn, d):
    """Value for ski day d from {name: [per day]} or [{name: value} per day]. None if missing."""
    if kilde is None:
        return None
    rad = kilde.get(navn) if isinstance(kilde, dict) else kilde
    if rad is None or d >= len(rad) or rad[d] is None:
        return None
    return rad[d] if isinstance(kilde, dict) else rad[d].get(navn)


def lag_sted(sted, inn, dager, fare, modell):
    """→ (StedPrognose, score per day for the archive).

    sted: type, topp, stengt (contract's Sted). dager: today … +8. fare: the contract's Fare for each of them.
    inn: datoer (consecutive, today-45 … today+9), rr rrl tm sd nve_vind ec_vind ec_vind_maks per date, z_celle,
         dagvaer {temp vind vindFra sky} and spredning {t850 ws850 tpg5 tpg10} per ski day.
    State for ski day D is label D. Label D+1 is needed too (snow during the day, rule 5): without it D has no chance.
    """
    datoer = [str(d) for d in inn["datoer"]]
    dager = [str(d) for d in dager]
    forste = dt.date.fromisoformat(datoer[0])
    if datoer != [str(forste + dt.timedelta(i)) for i in range(len(datoer))]:
        raise ValueError("inn['datoer'] must be consecutive days")
    if len(fare) != len(dager):
        raise ValueError("fare must have one entry per ski day")
    n, pos = len(datoer), {d: i for i, d in enumerate(datoer)}
    i_dag = pos[dager[0]]
    p = modell["params"]
    rr, rrl, tm, sd, nve_vind, ec_vind, ec_maks = (_serie(inn, k, n) for k in ("rr", "rrl", "tm", "sd", "nve_vind", "ec_vind", "ec_vind_maks"))
    z_celle = np.nan if inn.get("z_celle") is None else float(inn["z_celle"])
    h = hoyde(z_celle, sted["topp"])

    # Row 0 is the model. The other rows are the same place without one effect each, for the reasons.
    antall = len(grunner.KJORINGER)
    uten = grunner.uten_matrise()
    serier = [np.repeat(x, antall, axis=0) for x in start_etter_hull([rr, tm, sd, vindserie(nve_vind, ec_vind)], i_dag)]
    alle = kjor(*serier, z_celle, h, p, uten)
    score = poeng(alle, p, uten)
    raa = kalibrer(score, modell)
    t = {k: v[0] for k, v in alle.items()}

    # Day by day, without memory: rule 5 must work even where the history has a hole.
    fritt = {k: v[0] for k, v in nedbor(rr, tm, z_celle, h, p).items()}
    regn = np.fmax(fritt["regn"], rrl)                     # rain according to us at this height or NVE in the cell
    nysno = np.round(fritt["nysno"], 1)                    # rounded first, so the rule agrees with the numbers on screen

    sprik = sprik_serie([{k: _dag(inn.get("spredning"), k, d) for k in ("t850", "ws850", "tpg5", "tpg10")} for d in range(len(dager))],
                        modell["antatt"]["sprik"])
    vind_fra, temp_ski = ({dato: v for d, dato in enumerate(dager) if (v := _dag(inn.get("dagvaer"), x, d)) is not None and np.isfinite(v)}
                          for x in ("vindFra", "temp"))

    ut, arkiv = [], []
    for d, dato in enumerate(dager):
        k = pos.get(dato)
        kjent = k is not None and bool(np.isfinite(score[0, k]))
        neste = k is not None and k + 1 < n
        hel_neste = neste and bool(np.isfinite([rr[k + 1], tm[k + 1], sd[k + 1]]).all())
        sjanse = trekk(float(raa[0, k]), d, sprik[d], modell) if kjent and hel_neste else None
        merker = [] if k is None else [k, k + 1] if neste else [k]
        temp, vind, fra, sky = (_dag(inn.get("dagvaer"), x, d) for x in ("temp", "vind", "vindFra", "sky"))
        fra = _tall(fra)
        ut.append({
            "dato": dato, "fare": fare[d],
            "vent": vent(nysno[merker], regn[merker], sd[merker], ec_maks[merker]) if merker else None,
            "losSno": _tall(t["los"][k]) if kjent else None,
            "sale": _tall(t["sale"][k]) if kjent else None,
            "nysno24": _tall(t["nysno"][k], 1) if kjent else None,
            "nysno72": _tall(t["nysno"][k - 2:k + 1].sum(), 1) if kjent else None,
            "nysnoDag": _tall(nysno[k + 1], 1) if kjent and neste else None,
            "temp": _tall(temp, 1), "vind": _tall(vind, 1), "vindFra": None if fra is None else fra % 360, "sky": _tall(sky),
            "sprik": sprik[d],
            "grunner": [] if sjanse is None else grunner.finn(k, i_dag, t, raa, p["settle"], datoer, ec_vind, vind_fra, temp_ski, sprik[d] if d else None),
            "sjanse": sjanse,
            "modus": {"pudder": sjanse, "blatur": None, "stormdag": None, "varfore": None},
            "rangering": rangering(sted["type"], fare[d], er_stengt(sted.get("stengt"), dato), sjanse),
        })
        arkiv.append(_tall(score[0, k], 1) if kjent else None)
    return {"hoyde": _tall(h), "dager": ut}, arkiv
