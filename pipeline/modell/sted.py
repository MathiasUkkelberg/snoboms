"""One place, today to +8, in the contract's format (StedPrognose). Missing input gives None, never a number."""
import numpy as np

from . import grunner
from .fare import VENT, er_stengt, rangering
from .felles import SERIER, regn_ut
from .kjerne import hoyde
from .usikkerhet import KLASSER, UKJENT


def _tall(x, desimaler=0):
    """→ int or float for JSON, or None if missing."""
    if x is None or not np.isfinite(x):
        return None
    return round(float(x), desimaler) if desimaler else int(round(float(x)))


def _dag(kilde, navn, d):
    """Value for ski day d from {name: [per day]} or [{name: value} per day]. None if missing."""
    if kilde is None:
        return None
    rad = kilde.get(navn) if isinstance(kilde, dict) else kilde
    if rad is None or d >= len(rad) or rad[d] is None:
        return None
    return rad[d] if isinstance(kilde, dict) else rad[d].get(navn)


def _per_dag(kilde, navn, antall):
    """(1, days)"""
    return np.array([[_dag(kilde, navn, d) for d in range(antall)]], dtype=float)


def _vinduer(kilde, navn, antall):
    """(1, days, windows): one number or several per day, padded with NaN."""
    rader = [np.atleast_1d(np.asarray(_dag(kilde, navn, d), dtype=float)) for d in range(antall)]
    ut = np.full((1, antall, max(1, *map(len, rader))), np.nan)
    for d, rad in enumerate(rader):
        ut[0, d, :len(rad)] = rad
    return ut


def lag_sted(sted, inn, dager, fare, modell):
    """→ (StedPrognose, score per day for the archive).

    sted: type, topp, stengt (contract's Sted). dager: today … +8. fare: the contract's Fare for each of them.
    inn: datoer (consecutive, today-45 … today+9), rr rrl tm sd nve_vind ec_vind ec_vind_maks per date, z_celle,
         dagvaer {temp vind vindFra sky} and spredning {t850 ws850 tpg5 tpg10} per ski day.
    State for ski day D is label D. Label D+1 is needed too (snow during the day, rule 5): without it D has no chance.
    """
    datoer = [str(d) for d in inn["datoer"]]
    dager = [str(d) for d in dager]
    if len(fare) != len(dager):
        raise ValueError("fare must have one entry per ski day")
    antall, dagvaer, spredning = len(dager), inn.get("dagvaer"), inn.get("spredning")
    z_celle = np.nan if inn.get("z_celle") is None else float(inn["z_celle"])
    h = hoyde(z_celle, sted["topp"])
    r = regn_ut({"datoer": datoer, "z_celle": [z_celle], "z": [h],
                 **{navn: None if inn.get(navn) is None else np.asarray(inn[navn], dtype=float)[None] for navn in SERIER},
                 "temp_ski": _per_dag(dagvaer, "temp", antall),
                 "spredning": {**{navn: _per_dag(spredning, navn, antall) for navn in ("t850", "ws850")},
                               **{navn: _vinduer(spredning, navn, antall) for navn in ("tpg5", "tpg10")}}}, dager, modell)
    score, sjanser, nysno = r["score"][0], r["sjanse"][0], r["nysno"][0]
    t = {navn: v[0] for navn, v in r["t"].items()}
    ec_vind = np.full(len(datoer), np.nan) if inn.get("ec_vind") is None else np.asarray(inn["ec_vind"], dtype=float)
    vind_fra = {dato: v for d, dato in enumerate(dager) if (v := _dag(dagvaer, "vindFra", d)) is not None and np.isfinite(v)}

    ut, arkiv = [], []
    for d, dato in enumerate(dager):
        k = int(r["k"][d])
        kjent = bool(np.isfinite(score[d]))
        sjanse = int(sjanser[d]) if sjanser[d] >= 0 else None
        sprik = r["sprik"][0, d]
        temp, vind, fra, sky = (_dag(dagvaer, x, d) for x in ("temp", "vind", "vindFra", "sky"))
        fra = _tall(fra)
        ut.append({
            "dato": dato, "fare": fare[d], "vent": VENT[r["vent"][0, d]],
            "losSno": _tall(t["los"][k]) if kjent else None,
            "sale": _tall(t["sale"][k]) if kjent else None,
            "nysno24": _tall(t["nysno"][k], 1) if kjent else None,
            "nysno72": _tall(t["nysno"][k - 2:k + 1].sum(), 1) if kjent else None,
            "nysnoDag": _tall(nysno[k + 1], 1) if kjent and k + 1 < len(datoer) else None,
            "temp": _tall(temp, 1), "vind": _tall(vind, 1), "vindFra": None if fra is None else fra % 360, "sky": _tall(sky),
            "sprik": None if sprik == UKJENT else KLASSER[sprik],
            "grunner": [] if sjanse is None else
            grunner.finn(r["styrker"][0, d], k, r["k"][0], t, modell["params"]["settle"], datoer, ec_vind, vind_fra),
            "sjanse": sjanse,
            "modus": {"pudder": sjanse, "blatur": None, "stormdag": None, "varfore": None},
            "rangering": rangering(sted["type"], fare[d], er_stengt(sted.get("stengt"), dato), sjanse),
        })
        arkiv.append(_tall(score[d], 1))
    return {"hoyde": _tall(h), "dager": ut}, arkiv
