"""Next 3–6 days per area (Omrade): medians over its places. Trend and best day are judged before the pull towards normal."""
import numpy as np

from .bestedag import beste_dag
from .fare import VENT, kan_vaere_best
from .tilpasning import sjanse_av
from .usikkerhet import ENIG, KLASSER, UKJENT

MIN_STEDER = 3
ENDRING = 8.0                                             # points, ASSUMED: smaller changes are `likt`
NAA, SENERE = slice(0, 2), slice(3, 7)                    # days 0–1 against days 3–6
VALGBARE = slice(0, 7)                                    # the best day is one the section shows weather for: today and the six after it


def _tabell(steder, navn):
    """(places, days), NaN = missing. Only from days with a chance: what the place has data for."""
    return np.array([[np.nan if d["sjanse"] is None or d[navn] is None else d[navn] for d in s["prognose"]["dager"]] for s in steder], dtype=float)


def _median(x):
    """Per day over the places that have a value, NaN if fewer than MIN_STEDER have one."""
    return np.array([np.median(kol[np.isfinite(kol)]) if np.isfinite(kol).sum() >= MIN_STEDER else np.nan for kol in x.T])


def _tall(x, desimaler=0):
    if not np.isfinite(x):
        return None
    return round(float(x), desimaler) if desimaler else int(np.floor(x + 0.5))


def _retning(raa):
    """raa: the area's raw chance per day in points."""
    if len(raa) < SENERE.stop or not np.isfinite(np.r_[raa[NAA], raa[SENERE]]).all():
        return None
    endring = round(float(raa[SENERE].mean() - raa[NAA].mean()), 6)
    return "bedre" if endring >= ENDRING else "verre" if endring <= -ENDRING else "likt"


def _vent(dag, skog=False):
    """SAFETY rule 5 for the area. dag: every place's StedDag. The most common `vent` when at least a quarter of the places have one.

    A place with neither a chance nor a `vent` that day says nothing either way, so it isn't counted among the places.
    skog: a place's `ventSkog` counts where it has no `vent`. Only for the choice of best day: the area's own sentence is about `vent`.
    """
    vent = [x["vent"] or (x.get("ventSkog") if skog else None) for x in dag]
    har = [v for v in vent if v is not None]
    antall = sum(v is not None or x["sjanse"] is not None for v, x in zip(vent, dag))
    return max(VENT[1:], key=har.count) if har and 4 * len(har) >= antall else None      # a tie: the first in VENT, rain first


def _omrade(region, steder, modell):
    sjanse = _tabell(steder, "sjanse")
    nysno, vind, temp = (_median(_tabell(steder, navn)) for navn in ("nysnoDag", "vind", "temp"))
    score = np.array([[np.nan if x is None else x for x in s["score"]] for s in steder], dtype=float)
    datoer = [d["dato"] for d in steder[0]["prognose"]["dager"]]
    raa = _median(np.where(np.isfinite(sjanse), sjanse_av(score, datoer, modell), np.nan))

    dager, klasser, kan = [], [], []
    for d, sj in enumerate(_median(sjanse)):
        dag = [s["prognose"]["dager"][d] for s in steder]
        med = [x for x in dag if x["sjanse"] is not None]
        kjent = np.isfinite(sj)                            # the same days have a raw chance
        sprik = [KLASSER.index(x["sprik"]) for x in med if x["sprik"] is not None]
        # The median class, rounded towards worse (enig and mye: litt). Unknown at more than half the places: unknown.
        klasse = int(np.ceil(np.median(sprik))) if kjent and 2 * len(sprik) >= len(med) else UKJENT
        klasser.append(klasse)
        kan.append(all(kan_vaere_best(x["fare"], _vent(dag, skog=True)) for x in dag))
        dager.append({
            "dato": dag[0]["dato"], "sjanse": _tall(sj), "nysno": _tall(nysno[d], 1), "vind": _tall(vind[d], 1), "temp": _tall(temp[d], 1),
            # Rain comes first in rule 5, so `vent` always says it. A place with a chance has known precipitation.
            "regn": 2 * sum(x["vent"] == "regn-pa-sno" for x in med) >= len(med) if kjent else None,
            "sprik": KLASSER[klasse] if klasse >= ENIG else None,
            "vent": _vent(dag),
        })
    vist = [d["sjanse"] for d in dager]                    # None only where the raw chance is missing too
    best = beste_dag(raa[VALGBARE], vist[VALGBARE], kan[VALGBARE], klasser[VALGBARE], datoer[VALGBARE], modell)
    return {"region": region, "navn": steder[0]["navn"], "antall": len(steder), "dager": dager, "retning": _retning(100 * raa),
            "besteDag": None if best is None else dager[best]["dato"]}


def lag_omrader(rader, modell):
    """→ Omrade[], sorted by region.

    rader: one per place that isn't `avvist`: {region: Varsom id, or 9001 in Sweden, navn: the AREA's name, prognose, score: both from lag_sted}.
    Places without any data don't count, and an area needs three that do. Closed places do count: the snow is the same, and leaving them
    out on the closed days alone would look like a change in the weather.
    """
    grupper = {}
    for rad in rader:
        if any(d["sjanse"] is not None for d in rad["prognose"]["dager"]):
            grupper.setdefault(int(rad["region"]), []).append(rad)
    return [_omrade(region, steder, modell) for region, steder in sorted(grupper.items()) if len(steder) >= MIN_STEDER]
