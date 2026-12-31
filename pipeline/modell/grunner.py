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
    "NYSNO": "≥ 10 cm new snow in 72 h, and ≥ 5 cm soft snow left",
    "KALDT_TORT": "≤ -5 °C each of the last three days, no rain in them, and ≥ 5 cm soft snow",
    "GOD_SALE": "≥ 100 cm base",
    "LITE_LOSSNO": "< 5 cm soft snow (the model already rates 5 cm on a good base above normal)",
    "SPRIK": "forecasts spread 'mye', from tomorrow on",
}
NYSNO_CM, LOS_CM, KALDT_C, SALE_CM = 10.0, 5.0, -5.0, 100.0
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


def finn(k, t, raa, settle, datoer, ec_vind, vind_fra, sprik):
    """Reasons for label k, strongest first.

    t: state arrays (days,) of the real run. raa: raw chance (runs, days). ec_vind: real daily wind per label.
    vind_fra: {date: degrees} in ski hours. sprik: the class if it applies to this day, else None.
    """
    funn = []

    def legg(kode, retning, styrke, tall=None, label=None, **ekstra):
        g = {"kode": kode, "retning": retning}
        if tall is not None and np.isfinite(tall):
            g["tall"] = round(float(tall), 1)
        if label is not None:                              # 18 of the label's 24 hours belong to the calendar day before it
            g["siden"] = str(dt.date.fromisoformat(datoer[label]) - dt.timedelta(1))
        funn.append((styrke, {**g, **ekstra}))

    stiger = {kj: 100 * (raa[i, k] - raa[0, k]) for i, kj in enumerate(KJORINGER) if kj}

    if (s := stiger["VINDSKADE",]) >= STIGNING:
        j = _verste_dag(t["tap_vind"], t["tap_vind"] > 0, settle, k)
        dag = str(dt.date.fromisoformat(datoer[j]) - dt.timedelta(1))
        fra = vind_fra.get(dag)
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
        legg("NYSNO", "for", STYRKE["NYSNO"], nysno72)
    if los >= LOS_CM and t["temp"][k - 2:k + 1].max() <= KALDT_C and t["regn"][k - 2:k + 1].max() == 0:
        legg("KALDT_TORT", "for", STYRKE["KALDT_TORT"], t["temp"][k - 2:k + 1].mean())
    if t["sale"][k] >= SALE_CM:
        legg("GOD_SALE", "for", STYRKE["GOD_SALE"], t["sale"][k])
    if los < LOS_CM:
        legg("LITE_LOSSNO", "mot", STYRKE["LITE_LOSSNO"], los)
    if sprik == "mye":
        legg("SPRIK", "mot", STYRKE["SPRIK"])
    return [g for _, g in sorted(funn, key=lambda f: -f[0])]
