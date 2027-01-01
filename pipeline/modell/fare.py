"""SAFETY rules 4 and 5. Nothing else lives here, and nothing here is tuned.

rangering() is the table in docs/SAFETY.md with the open cases decided in ops/specs/phase-0.md §10. Anything we don't recognise
is treated as the strictest case, never as a mild one.
"""
import math

import numpy as np


def _nei(hvorfor):
    return {"rangert": False, "hvorforIkke": hvorfor}


def rangering(type, fare, stengt, sjanse):
    """type: tur | heis | bratt. fare: the contract's Fare. stengt: closed that day. sjanse: None = missing data.

    The first reason that applies, in the contract's order: faregrad · mangler-varsel · bratt-uten-varsel · stengt · mangler-data.
    """
    bratt = type not in ("tur", "heis")                          # unknown type counts as steep
    status, niva = fare.get("status"), fare.get("niva")
    har_niva = status in ("varslet", "tendens")
    if har_niva and niva in (4, 5) or har_niva and niva == 3 and bratt:
        return _nei("faregrad")
    if status not in ("varslet", "tendens", "ikke-vurdert", "utenfor-norge") or har_niva and niva not in (1, 2, 3):
        return _nei("mangler-varsel")
    if bratt and status != "varslet":
        return _nei("bratt-uten-varsel")
    if stengt:
        return _nei("stengt")
    if sjanse is None or not math.isfinite(sjanse):
        return _nei("mangler-data")
    if har_niva and niva == 3:
        return {"rangert": True, "faktor": 0.7}
    return {"rangert": True, "faktor": 1 if status == "varslet" else 0.9}


def kan_vaere_best(fare, *vent):
    """Whether a day may be anyone's best day: not level 4–5, a warning we have, a status we know, and no rule 5 sentence. Level 3 is the
    web's to judge, because it shows a best day only if rangeringNa() ranks it.

    vent: every rule 5 answer for the day (`vent`, `ventSkog`), None = the rule doesn't apply. We never point at a day we say to wait on."""
    return not any(vent) and fare.get("status") in ("varslet", "tendens", "ikke-vurdert", "utenfor-norge") and fare.get("niva") in (None, 1, 2, 3)


def er_stengt(perioder, dato):
    """perioder: the contract's Stengt[], yearly "MM-DD" to "MM-DD", both included. May run over New Year. dato: "YYYY-MM-DD"."""
    md = str(dato)[5:10]
    return any(p["fra"] <= md <= p["til"] if p["fra"] <= p["til"] else md >= p["fra"] or md <= p["til"] for p in perioder or ())


VENT = (None, "regn-pa-sno", "nysno-og-vind", "mye-nysno")    # vent_kode() gives the index


def vent_kode(nysno, regn, sale, vind_maks, finnes=True):
    """SAFETY rule 5 for many ski days at once. Arrays (..., labels): the labels to look at for that day (D and D+1). NaN = unknown.

    finnes: False where the label lies outside the series, so it is not looked at. A sentence, not a level.
    - Snow and rain are compared per 24 h, never summed over two days.
    - Wind is the highest of the days, whichever day the snow fell: wind on Sunday moves Saturday's snow. Unknown counts as strong.
    - Rain on snow of unknown depth counts as rain on snow.
    Several apply: rain first, then wind.
    """
    nysno, regn, sale, vind = (np.asarray(x, dtype=float) for x in (nysno, regn, sale, vind_maks))

    def noen(x, grense):                                       # an unknown snow or rain amount can't trigger the rule by itself
        return (finnes & np.isfinite(x) & grense(x)).any(axis=-1)

    def ukjent(x):
        return (finnes & ~np.isfinite(x)).any(axis=-1)

    snodekt = noen(sale, lambda x: x > 0) | ukjent(sale)
    sterk_vind = noen(vind, lambda x: x > 10) | ukjent(vind)
    return np.select([noen(regn, lambda x: x >= 1) & snodekt, noen(nysno, lambda x: x >= 20) & sterk_vind, noen(nysno, lambda x: x >= 30)],
                     [1, 2, 3], 0)


def vent(nysno, regn, sale, vind_maks):
    """vent_kode() for one day, as the contract's Vent or None. Each argument: the values for the labels to look at."""
    return VENT[int(vent_kode(nysno, regn, sale, vind_maks))]
