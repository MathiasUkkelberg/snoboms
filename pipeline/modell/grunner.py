"""Reasons for and against, as codes. The interface turns them into text.

Two kinds (ops/specs/phase-1.md §4):
1. VINDSKADE, REGN, MILDVAER, SKARE, TYNT_DEKKE: the model is run again without that effect. The reason is given if the raw chance
   then rises by at least STIGNING points, so a reason always explains the number.
   Rain and thaw usually come together, and either alone would have ruined the snow, so removing just one can change nothing. Each of
   them therefore counts with the larger of two rises: removed alone, or removed after the other is already gone.
2. Plain limits, all in GRENSER. They describe the snow and are not tested against ratings.

styrker() decides which reasons apply and how strong they are, for places and cells alike. finn() adds numbers and dates, for places.
STYRKE sorts kind 2 among the others. For kind 1 the strength is the rise in points. Only the order depends on it.
"""
import datetime as dt

import numpy as np

from .usikkerhet import MYE

STIGNING = 8.0
GRENSER = {
    "NYSNO": "≥ 5 cm loose snow left, and ≥ 10 cm new snow in 72 h, with the sum as `tall` unless it is larger than the base in whole cm: "
             "a sum of fresh snow ignores settling. Never a `siden`",
    "LOSSNO": "≥ 5 cm loose snow left, when NYSNO doesn't apply. `tall` = the loose snow now, in the same whole cm as `losSno`, unless it is "
              "larger than the base. `siden` = the first day of the latest snowfall of ≥ 10 cm. Days with ≥ 1 cm in a row are one snowfall, so "
              "small falls later don't move the date. It is left out when loose snow has been < 5 cm since that snowfall (then most of "
              "today's snow came later), and when the snowfall began more than 21 days back or before the data",
    "KALDT_TORT": "≤ -5 °C each of the last three days, no rain in them, and ≥ 5 cm loose snow. For days after today the ski-hour "
                  "temperature on the card must be ≤ -5 °C too, and there is no `tall`: NVE's forecast is often colder than the card",
    "GOD_SALE": "≥ 100 cm base",
    "LITE_LOSSNO": "< 5 cm loose snow (the model already rates 5 cm on a good base above normal)",
    "SPRIK": "forecasts spread 'mye', from tomorrow on",
}
NYSNO_CM, LOS_CM, KALDT_C, SALE_CM = 10.0, 5.0, -5.0, 100.0
SNOFALL_DAGER, SNODAG_CM = 21, 1.0
STYRKE = {"NYSNO": 30.0, "LOSSNO": 30.0, "KALDT_TORT": 15.0, "GOD_SALE": 10.0, "LITE_LOSSNO": 7.0, "SPRIK": 6.0}
RETNINGER = ("N", "NØ", "Ø", "SØ", "S", "SV", "V", "NV")

# The contract's numbers for the cell files (contracts.ts). 0 = none.
CELLE_FOR = (None, "NYSNO", "LOSSNO", "KALDT_TORT", "GOD_SALE")
CELLE_MOT = (None, "VINDSKADE", "REGN", "MILDVAER", "SKARE", "TYNT_DEKKE", "LITE_LOSSNO", "SPRIK")
# The last axis of styrker(). Equally strong reasons keep this order, and CELLE_FOR and CELLE_MOT follow it.
KODER = ("VINDSKADE", "REGN", "MILDVAER", "SKARE", "TYNT_DEKKE", "NYSNO", "LOSSNO", "KALDT_TORT", "GOD_SALE", "LITE_LOSSNO", "SPRIK")

# The runs that felles.regn_ut needs, in this order. The first is the model itself.
KJORINGER = ((), ("VINDSKADE",), ("REGN",), ("MILDVAER",), ("SKARE",), ("TYNT_DEKKE",), ("REGN", "MILDVAER"))


def uten_matrise():
    """{effect: bool per run} for kjerne.kjor and kjerne.poeng."""
    return {e: np.array([e in k for k in KJORINGER]) for e in ("VINDSKADE", "REGN", "MILDVAER", "SKARE", "TYNT_DEKKE")}


def styrker(k, i_dag, t, raa, temp_kort, sprik):
    """→ (n, days, codes) in the order of KODER, 0 = the reason doesn't apply.

    k: label per ski day (days,). i_dag: today's label. t: state arrays (n, dates) of the real run. raa: raw chance (n, runs, days).
    temp_kort: the card's ski-hour °C (n, dates), at the label AFTER the ski day, where most of that day belongs. sprik: class (n, days).
    """
    stiger = {kj: 100 * (raa[:, i] - raa[:, 0]) for i, kj in enumerate(KJORINGER) if kj}
    regn, mild, begge = stiger["REGN",], stiger["MILDVAER",], stiger["REGN", "MILDVAER"]
    virkning = {"VINDSKADE": stiger["VINDSKADE",], "REGN": np.maximum(regn, begge - mild), "MILDVAER": np.maximum(mild, begge - regn),
                "SKARE": stiger["SKARE",], "TYNT_DEKKE": stiger["TYNT_DEKKE",]}

    her = np.minimum(k, t["los"].shape[1] - 1)                          # a day past the end has no chance, so its reasons are dropped
    los, sale = t["los"][:, her], t["sale"][:, her]
    tre = her[:, None] + np.array([-2, -1, 0])                          # the last three labels of each day
    nysno72 = t["nysno"][:, tre].sum(axis=-1)
    kortet_kaldt = ((tre <= i_dag) | (temp_kort[:, tre] <= KALDT_C)).all(axis=-1)
    loest = los >= LOS_CM
    nysno = loest & (nysno72 >= NYSNO_CM)
    gjelder = {
        "NYSNO": nysno, "LOSSNO": loest & ~nysno,
        "KALDT_TORT": loest & (t["temp"][:, tre] <= KALDT_C).all(axis=-1) & (t["regn"][:, tre] == 0).all(axis=-1) & kortet_kaldt,
        "GOD_SALE": sale >= SALE_CM, "LITE_LOSSNO": los < LOS_CM,
        "SPRIK": (sprik == MYE) & (k > i_dag),
    }
    return np.stack([np.where(virkning[kode] >= STIGNING, virkning[kode], 0) if kode in virkning else np.where(gjelder[kode], STYRKE[kode], 0)
                     for kode in KODER], axis=-1)


def sterkest(styrke, liste):
    """Number in `liste` (CELLE_FOR or CELLE_MOT) of the strongest reason, 0 = none. styrke: (..., codes) from styrker()."""
    s = styrke[..., [KODER.index(kode) for kode in liste[1:]]]
    return np.where(s.max(axis=-1) > 0, s.argmax(axis=-1) + 1, 0).astype(np.uint8)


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


def _snofall(nysno, los, k):
    """The first label of the latest snowfall that gives ≥ NYSNO_CM up to and including k, if today's loose snow can be dated by it.

    None if there is no such snowfall, or
    - if its snow is gone: loose snow has been below LOS_CM since it ended, so most of what lies there now came later
    - if it began before the last SNOFALL_DAGER labels or before the data. Cutting it at the window's edge would move the date every day.
    So for one snowfall the date stays the same from day to day, or is left out.
    """
    snor = nysno[:k + 1] >= SNODAG_CM                                   # NaN is not snow
    j = k
    while j >= 0:
        slutt = j
        while j >= 0 and snor[j]:
            j -= 1
        if j < slutt and nysno[j + 1:slutt + 1].sum() >= NYSNO_CM:
            kjent_start = j >= 0 and np.isfinite(nysno[j])
            ligger = los[slutt:k + 1].min() >= LOS_CM
            return j + 1 if kjent_start and ligger and j + 1 > k - SNOFALL_DAGER else None
        j -= 1
    return None


def _mer_enn_salen(sno, sale):
    """In whole cm as on screen: the interface rounds `tall` half up from one decimal, and `sale` is rounded in sted.py."""
    return np.floor(round(float(sno), 1) + 0.5) > round(float(sale))


def finn(styrke, k, i_dag, t, settle, datoer, ec_vind, vind_fra):
    """Reasons for label k at one place, strongest first, with numbers and dates.

    styrke: (codes,) from styrker(). i_dag: today's label. t: state arrays (dates,) of the real run. ec_vind: real daily wind per label.
    vind_fra: {date: degrees} in ski hours, as on the card.
    """
    def grunn(kode):
        """(tall, label, extra fields)"""
        los, sale = t["los"][k], t["sale"][k]
        match kode:
            case "VINDSKADE":
                j = _verste_dag(t["tap_vind"], t["tap_vind"] > 0, settle, k)
                fra = vind_fra.get(_dagen_for(datoer[j]))
                return ec_vind[j], j, {} if fra is None else {"vindFra": himmelretning(fra)}
            case "REGN" | "MILDVAER":
                tap, verdi, grense = ("tap_regn", "regn", 1) if kode == "REGN" else ("tap_mild", "temp", 0)
                j = _verste_dag(t[tap], t[verdi] > grense, settle, k)
                return None if j is None else t[verdi][j], j, {}
            case "SKARE":
                frosset = np.flatnonzero(t["fros"][:k + 1] == 1)
                return None, int(frosset[-1]) if len(frosset) else None, {}
            case "NYSNO":
                nysno72 = t["nysno"][k - 2:k + 1].sum()
                return None if _mer_enn_salen(nysno72, sale) else nysno72, None, {}
            case "LOSSNO":
                hele = round(float(los))                                # as losSno on the card
                return None if _mer_enn_salen(hele, sale) else hele, _snofall(t["nysno"], t["los"], k), {}
            case "KALDT_TORT":
                return None if k > i_dag else t["temp"][k - 2:k + 1].mean(), None, {}
            case "TYNT_DEKKE" | "GOD_SALE":
                return sale, None, {}
            case "LITE_LOSSNO":
                return los, None, {}
        return None, None, {}

    ut = []
    for i in np.argsort(-styrke, kind="stable"):
        if styrke[i] <= 0:
            break
        tall, label, ekstra = grunn(KODER[i])
        g = {"kode": KODER[i], "retning": "for" if KODER[i] in CELLE_FOR else "mot"}
        if tall is not None and np.isfinite(tall):
            g["tall"] = round(float(tall), 1)
        if label is not None:
            g["siden"] = _dagen_for(datoer[label])
        ut.append({**g, **ekstra})
    return ut
