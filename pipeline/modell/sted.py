"""One place, today to +8, in the contract's format (StedPrognose). Missing input gives None, never a number."""
import numpy as np

from . import grunner, modus
from .bestedag import beste_dag
from .fare import VENT, er_stengt, kan_vaere_best, rangering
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


def regn_sted(sted, inn, dager, modell, h=None, uten_alltid=()):
    """→ (regn_ut for this one place, the height the numbers are for). lag_sted and lag_profil both start here, so they can't disagree.

    h and uten_alltid: another height, and effects left out. For the modes only."""
    antall, spredning = len(dager), inn.get("spredning")
    z_celle = np.nan if inn.get("z_celle") is None else float(inn["z_celle"])
    h = hoyde(z_celle, sted["topp"]) if h is None else float(h)
    return regn_ut({"datoer": [str(d) for d in inn["datoer"]], "z_celle": [z_celle], "z": [h],
                    **{navn: None if inn.get(navn) is None else np.asarray(inn[navn], dtype=float)[None] for navn in SERIER},
                    "temp_ski": _per_dag(inn.get("dagvaer"), "temp", antall),
                    "spredning": {**{navn: _per_dag(spredning, navn, antall) for navn in ("t850", "ws850")},
                                  **{navn: _vinduer(spredning, navn, antall) for navn in ("tpg5", "tpg10")}}}, dager, modell, uten_alltid), h


def lag_sted(sted, inn, dager, fare, modell):
    """→ (StedPrognose, score per day for the archive).

    sted: type, topp, stengt, heng, skog (contract's Sted; without heng or skog there is no Vårføre or Stormdag).
    dager: today … +8. fare: the contract's Fare for each of them.
    inn: datoer (consecutive, today-45 … today+9), rr rrl tm sd nve_vind ec_vind ec_vind_maks per date, z_celle,
         rrl_skog per date: rrl with the thaw judged at the height of `skog` (absent or None: rrl is used there too),
         dagvaer {temp vind vindFra sky vindTopp, and for Vårføre nattTemp nattSky temp12: see modus.varfore} and
         spredning {t850 ws850 tpg5 tpg10} per ski day.
    State for ski day D is label D. Label D+1 is needed too (snow during the day, rule 5): without it D has no chance.
    """
    datoer = [str(d) for d in inn["datoer"]]
    dager = [str(d) for d in dager]
    if len(fare) != len(dager):
        raise ValueError("fare must have one entry per ski day")
    dagvaer = inn.get("dagvaer")
    r, h = regn_sted(sted, inn, dager, modell)
    score, sjanser, nysno = r["score"][0], r["sjanse"][0], r["nysno"][0]
    t = {navn: v[0] for navn, v in r["t"].items()}
    ec_vind = np.full(len(datoer), np.nan) if inn.get("ec_vind") is None else np.asarray(inn["ec_vind"], dtype=float)
    vind_fra = {dato: v for d, dato in enumerate(dager) if (v := _dag(dagvaer, "vindFra", d)) is not None and np.isfinite(v)}

    stengt = [er_stengt(sted.get("stengt"), dato) for dato in dager]

    skog = sted.get("skog")
    i_skogen = None
    if modus.nok_skog(skog):                               # rrl is used for rule 5 only, so the value of Stormdag doesn't depend on it
        rrl = inn.get("rrl") if inn.get("rrl_skog") is None else inn["rrl_skog"]
        i_skogen = regn_sted(sted, {**inn, "rrl": rrl}, dager, modell, skog["hoyde"], ("VINDSKADE",))[0]

    ut, arkiv = [], []
    for d, dato in enumerate(dager):
        k = int(r["k"][d])
        kjent = bool(np.isfinite(score[d]))
        sjanse = int(sjanser[d]) if sjanser[d] >= 0 else None
        sprik = r["sprik"][0, d]
        temp, vind, fra, sky = (_dag(dagvaer, x, d) for x in ("temp", "vind", "vindFra", "sky"))
        fra = _tall(fra)
        vaer = sky, _dag(dagvaer, "vindTopp", d), temp
        blatur = modus.blatur(r["raa"][0, d], sjanse, *vaer)
        egne = [] if sjanse is None else grunner.finn(r["styrker"][0, d], k, r["k"][0], t, modell["params"]["settle"], datoer, ec_vind, vind_fra)
        stormdag, storm_grunner = None, []
        if sjanse is not None and "skog" in sted:
            stormdag = 0
            if i_skogen is not None:
                ts = {navn: v[0] for navn, v in i_skogen["t"].items()}
                stormdag = modus.stormdag(i_skogen["sjanse"][0, d], ts["sale"][k])
                storm_grunner = modus.stormdag_grunner(stormdag, egne, grunner.finn(
                    i_skogen["styrker"][0, d], k, r["k"][0], ts, modell["params"]["settle"], datoer, ec_vind, vind_fra))
        varfore = None if sjanse is None else modus.varfore(dato, *(_dag(dagvaer, x, d) for x in ("nattTemp", "nattSky", "temp12")), sky,
                                                            r["regn"][0, k - 2:k + 2], t["sale"][k], sted.get("heng"))
        ut.append({
            "dato": dato, "fare": fare[d], "vent": VENT[r["vent"][0, d]],
            "losSno": _tall(t["los"][k]) if kjent else None,
            "sale": _tall(t["sale"][k]) if kjent else None,
            "nysno24": _tall(t["nysno"][k], 1) if kjent else None,
            "nysno72": _tall(t["nysno"][k - 2:k + 1].sum(), 1) if kjent else None,
            "nysnoDag": _tall(nysno[k + 1], 1) if kjent and k + 1 < len(datoer) else None,
            "temp": _tall(temp, 1), "vind": _tall(vind, 1), "vindFra": None if fra is None else fra % 360, "sky": _tall(sky),
            "sprik": None if sprik == UKJENT else KLASSER[sprik],
            # The web shows the first reason each way: in Stormdag what counts against the forest, not the wind higher up.
            "grunner": [g for g in storm_grunner if g["retning"] == "mot"] + egne + ([] if blatur is None else modus.blatur_grunner(*vaer))
            + [g for g in storm_grunner if g["retning"] == "for"] + modus.varfore_grunner(varfore, sky),
            "sjanse": sjanse,
            "modus": {"pudder": sjanse, "blatur": blatur, "stormdag": stormdag, "varfore": varfore},
            "rangering": rangering(sted["type"], fare[d], stengt[d], sjanse),
        })
        if i_skogen is not None:                           # like `vent`, also on days without a chance
            ut[-1]["ventSkog"] = VENT[i_skogen["vent"][0, d]]
        arkiv.append(_tall(score[d], 1))
    kan = [kan_vaere_best(f, x["vent"], x.get("ventSkog")) and not s for f, x, s in zip(fare, ut, stengt)]
    best = beste_dag(r["raa"][0], sjanser, kan, r["sprik"][0], dager, modell)
    return {"hoyde": _tall(h), "dager": ut, "besteDag": None if best is None else dager[best]}, arkiv
