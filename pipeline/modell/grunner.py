"""Reasons for and against, as codes. The interface turns them into text.

Two kinds (ops/specs/phase-1.md §4):
1. VINDSKADE, REGN, MILDVAER, SKARE, TYNT_DEKKE: the model is run again without that effect. The reason is given if the raw chance
   then rises by at least STIGNING points, so a reason always explains the number.
   Rain and thaw usually come together, and either alone would have ruined the snow, so removing just one can change nothing. Each of
   them therefore counts with the larger of two rises: removed alone, or removed after the other is already gone.
2. Plain limits, all in GRENSER. They describe the snow and are not tested against ratings.

STYRKE sorts kind 2 among the others. For kind 1 the strength is the rise in points. Only the order depends on it.
"""
import datetime as dt

import numpy as np

STIGNING = 8.0
GRENSER = {
    "NYSNO": "≥ 5 cm soft snow left, and ≥ 10 cm new snow in 72 h, with the sum as `tall` unless it is larger than the base in whole cm: "
             "a sum of fresh snow ignores settling. Less than that in 72 h: the latest snowfall that gives ≥ 10 cm up to now, with `siden` and "
             "no `tall`. Days with ≥ 1 cm in a row are one snowfall. Only 7 days are counted: a snowfall that began earlier gets the first of them",
    "KALDT_TORT": "≤ -5 °C each of the last three days, no rain in them, and ≥ 5 cm soft snow. For days after today the ski-hour "
                  "temperature on the card must be ≤ -5 °C too, and there is no `tall`: NVE's forecast is often colder than the card",
    "GOD_SALE": "≥ 100 cm base",
    "LITE_LOSSNO": "< 5 cm soft snow (the model already rates 5 cm on a good base above normal)",
    "SPRIK": "forecasts spread 'mye', from tomorrow on",
}
NYSNO_CM, LOS_CM, KALDT_C, SALE_CM = 10.0, 5.0, -5.0, 100.0
SNOFALL_DAGER, SNODAG_CM = 7, 1.0
STYRKE = {"NYSNO": 30.0, "KALDT_TORT": 15.0, "GOD_SALE": 10.0, "LITE_LOSSNO": 7.0, "SPRIK": 6.0}
RETNINGER = ("N", "NØ", "Ø", "SØ", "S", "SV", "V", "NV")

# The runs that lag_sted needs, in this order. The first is the model itself.
KJORINGER = ((), ("VINDSKADE",), ("REGN",), ("MILDVAER",), ("SKARE",), ("TYNT_DEKKE",), ("REGN", "MILDVAER"))


def uten_matrise():
    """{effect: bool per run} for kjerne.kjor and kjerne.poeng."""
    return {e: np.array([e in k for k in KJORINGER]) for e in ("VINDSKADE", "REGN", "MILDVAER", "SKARE", "TYNT_DEKKE")}


def himmelretning(grader):
    return RETNINGER[int((grader + 22.5) // 45) % 8]


def _verste_dag(tap, hendt, settle, k):
    """The label up to k whose damage matters most now: cm lost, faded as snow settles. No snow lost: the last day it happened."""
    igjen = np.nan_to_num(tap[:k + 1]) * settle ** np.arange(k, -1, -1)
    if igjen.max() > 0.05:
        return int(igjen.argmax())
    dager = np.flatnonzero(hendt[:k + 1])
    return int(dager[-1]) if len(dager) else None


def _dagen_for(dato):
    """18 of a label's 24 hours belong to the calendar day before it."""
    return str(dt.date.fromisoformat(dato) - dt.timedelta(1))


def _snofall(nysno, k):
    """The first label of the latest snowfall that gives ≥ NYSNO_CM up to and including k, or None."""
    eldste = max(0, k - SNOFALL_DAGER + 1)
    for j in range(k, eldste - 1, -1):
        if nysno[j:k + 1].sum() >= NYSNO_CM:
            while j > eldste and nysno[j - 1] >= SNODAG_CM:
                j -= 1
            return j
    return None


def _mer_enn_salen(nysno, sale):
    """In whole cm as on screen: the interface rounds `tall` half up from one decimal, and `sale` is rounded in sted.py."""
    return np.floor(round(float(nysno), 1) + 0.5) > round(float(sale))


def finn(k, i_dag, t, raa, settle, datoer, ec_vind, vind_fra, temp_ski, sprik):
    """Reasons for label k, strongest first.

    i_dag: today's label. t: state arrays (days,) of the real run. raa: raw chance (runs, days). ec_vind: real daily wind per label.
    vind_fra, temp_ski: {date: degrees}, {date: °C} in ski hours, as on the card. sprik: the class if it applies to this day, else None.
    """
    funn = []

    def legg(kode, retning, styrke, tall=None, label=None, **ekstra):
        g = {"kode": kode, "retning": retning}
        if tall is not None and np.isfinite(tall):
            g["tall"] = round(float(tall), 1)
        if label is not None:
            g["siden"] = _dagen_for(datoer[label])
        funn.append((styrke, {**g, **ekstra}))

    stiger = {kj: 100 * (raa[i, k] - raa[0, k]) for i, kj in enumerate(KJORINGER) if kj}

    if (s := stiger["VINDSKADE",]) >= STIGNING:
        j = _verste_dag(t["tap_vind"], t["tap_vind"] > 0, settle, k)
        fra = vind_fra.get(_dagen_for(datoer[j]))
        legg("VINDSKADE", "mot", s, ec_vind[j], j, **({} if fra is None else {"vindFra": himmelretning(fra)}))

    regn, mild, begge = stiger["REGN",], stiger["MILDVAER",], stiger["REGN", "MILDVAER"]
    regn, mild = max(regn, begge - mild), max(mild, begge - regn)
    if regn >= STIGNING:
        j = _verste_dag(t["tap_regn"], t["regn"] > 1, settle, k)
        legg("REGN", "mot", regn, None if j is None else t["regn"][j], j)
    if mild >= STIGNING:
        j = _verste_dag(t["tap_mild"], t["temp"] > 0, settle, k)
        legg("MILDVAER", "mot", mild, None if j is None else t["temp"][j], j)
    if (s := stiger["SKARE",]) >= STIGNING:
        dager = np.flatnonzero(t["fros"][:k + 1] == 1)
        legg("SKARE", "mot", s, None, int(dager[-1]) if len(dager) else None)
    if (s := stiger["TYNT_DEKKE",]) >= STIGNING:
        legg("TYNT_DEKKE", "mot", s, t["sale"][k])

    los, nysno72 = t["los"][k], t["nysno"][k - 2:k + 1].sum()
    if nysno72 >= NYSNO_CM and los >= LOS_CM:
        legg("NYSNO", "for", STYRKE["NYSNO"], None if _mer_enn_salen(nysno72, t["sale"][k]) else nysno72)
    elif los >= LOS_CM and (start := _snofall(t["nysno"], k)) is not None:
        legg("NYSNO", "for", STYRKE["NYSNO"], label=start)
    kortet_kaldt = all(temp_ski.get(_dagen_for(datoer[j]), np.inf) <= KALDT_C for j in range(k - 2, k + 1) if j > i_dag)
    if los >= LOS_CM and t["temp"][k - 2:k + 1].max() <= KALDT_C and t["regn"][k - 2:k + 1].max() == 0 and kortet_kaldt:
        legg("KALDT_TORT", "for", STYRKE["KALDT_TORT"], None if k > i_dag else t["temp"][k - 2:k + 1].mean())
    if t["sale"][k] >= SALE_CM:
        legg("GOD_SALE", "for", STYRKE["GOD_SALE"], t["sale"][k])
    if los < LOS_CM:
        legg("LITE_LOSSNO", "mot", STYRKE["LITE_LOSSNO"], los)
    if sprik == "mye":
        legg("SPRIK", "mot", STYRKE["SPRIK"])
    return [g for _, g in sorted(funn, key=lambda f: -f[0])]
