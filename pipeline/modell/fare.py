"""SAFETY rules 4 and 5. Nothing else lives here, and nothing here is tuned.

rangering() is the table in docs/SAFETY.md with the open cases decided in ops/specs/phase-0.md §10. Anything we don't recognise
is treated as the strictest case, never as a mild one.
"""
import math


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


def er_stengt(perioder, dato):
    """perioder: the contract's Stengt[], yearly "MM-DD" to "MM-DD", both included. May run over New Year. dato: "YYYY-MM-DD"."""
    md = str(dato)[5:10]
    return any(p["fra"] <= md <= p["til"] if p["fra"] <= p["til"] else md >= p["fra"] or md <= p["til"] for p in perioder or ())


def vent(nysno, regn, sale, vind_maks):
    """SAFETY rule 5 for ski day D. Each argument: the values for the labels to look at (D and D+1). A sentence, not a level.

    - Snow and rain are compared per 24 h, never summed over two days.
    - Wind is the highest of the days, whichever day the snow fell: wind on Sunday moves Saturday's snow. Unknown counts as strong.
    - Rain on snow of unknown depth counts as rain on snow.
    Several apply: rain first, then wind.
    """
    def kjente(x):
        return [float(v) for v in x if v is not None and math.isfinite(v)]

    mest = max(kjente(nysno), default=0.0)
    dybder = kjente(sale)
    if max(kjente(regn), default=0.0) >= 1 and (len(dybder) < len(sale) or max(dybder) > 0):
        return "regn-pa-sno"
    vinder = kjente(vind_maks)
    if mest >= 20 and (len(vinder) < len(vind_maks) or max(vinder) > 10):
        return "nysno-og-vind"
    return "mye-nysno" if mest >= 30 else None
