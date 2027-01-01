"""The modes beside Pudder. Sensible rules, NOT tested: every number here is an ASSUMPTION (ops/specs/phase-2.md §6) until Phase 3.

A value is for sorting, 0–100, never a percentage. 0 = the day doesn't meet the mode's conditions. None = something is missing.
"""
import numpy as np

BLATUR = {"sjanse": 45, "sky": 50, "vind": 8, "kulde": -18}    # raw chance ≥ · cloud % ≤ · summit wind m/s < · temperature °C >
KLART, LITE_VIND = 25, 4                                    # cloud % and m/s up to which the weather itself is a reason: half of what is allowed

STORMDAG = {"ha": 10, "sale": 50}                           # skiable forest ≥ · base cm at the height of the forest ≥
# Night °C ≤ (or a clear night, cloud % ≤ KLART) · 12 UTC °C > · rain mm per day < (as SAFETY rule 5) · base cm ≥ · cloud % ≤
VARFORE = {"natt": -2, "dag": 0, "regn": 1, "sale": 50, "sky": 60}
FULL_FROST = -5                                             # °C at night that counts as full frost in the value. 0 °C counts as none
SESONG = range(3, 9)                                        # months with Vårføre, the same as the mode button in the web
SOLSIDE = ("SØ", "S", "SV")


def _mangler(*verdier):
    return any(x is None or not np.isfinite(x) for x in verdier)


def _paa_skjermen(sky, vind_topp, temp):
    """Rounded as on the card and in the archive, so the rule agrees with the numbers people see. None if anything is missing."""
    if _mangler(sky, vind_topp, temp):
        return None
    return round(float(sky)), round(float(vind_topp), 1), round(float(temp), 1)


def blatur(raa, sjanse, sky, vind_topp, temp):
    """Clear, calm and decent snow. raa: chance 0–0.95 before the pull, which decides whether the snow is good enough: after the pull a
    raw 30 % passes on day 8. sjanse: the shown chance, which counts in the value, so a shaky day gets less for its snow. Ski hours."""
    vaer = _paa_skjermen(sky, vind_topp, temp)
    if sjanse is None or vaer is None:
        return None
    sky, vind, temp = vaer
    g = BLATUR
    if round(100 * float(raa), 6) < g["sjanse"] or sky > g["sky"] or vind >= g["vind"] or temp <= g["kulde"]:
        return 0
    return round(50 * (1 - sky / 100) + 30 * (1 - vind / g["vind"]) + 20 * (sjanse - g["sjanse"]) / 50)


def blatur_grunner(sky, vind_topp, temp):
    """Reasons that belong to Blåtur only. They come after the ones that explain the chance.

    DARLIG_SIKT is not given: cloud cover doesn't tell the visibility. The contract has no code for too much cloud or wind.
    """
    sky, vind, temp = _paa_skjermen(sky, vind_topp, temp)
    ut = []
    if sky <= KLART:
        ut.append({"kode": "SOL", "retning": "for"})
    if vind <= LITE_VIND:
        ut.append({"kode": "LITE_VIND", "retning": "for", "tall": vind})
    if temp <= BLATUR["kulde"]:
        ut.append({"kode": "STERK_KULDE", "retning": "mot", "tall": temp})
    return [{**g, "modus": "blatur"} for g in ut]


def nok_skog(skog):
    """skog: the contract's StedTerreng.skog. None = looked, and there is none."""
    return skog is not None and skog["ha"] >= STORMDAG["ha"]


def stormdag(sjanse, sale):
    """Skiing in the forest when it blows, for a place with enough of it. sjanse: whole %, -1 = missing, from the same model and the same
    pull as Pudder, at the height of the forest and without the wind effect. sale: cm there.

    Says nothing about danger: less wind is not less avalanche danger, and the danger table is the same in every mode.
    """
    if sjanse < 0 or _mangler(sale):
        return None
    return int(sjanse) if round(float(sale)) >= STORMDAG["sale"] else 0


def stormdag_grunner(verdi, egne, i_skogen):
    """egne: the reasons for the chance, at the card's height. i_skogen: the same at the forest's height, without wind.

    It can rain in the forest and snow higher up, so what counts against the forest is added when the card doesn't say it already. Without
    `tall`, because the card's numbers are for another height.
    """
    sagt = {g["kode"] for g in egne}
    ut = [{"kode": "I_SKOGEN", "retning": "for"}] if verdi else []
    ut += [{k: v for k, v in g.items() if k != "tall"} for g in i_skogen if g["retning"] == "mot" and g["kode"] not in sagt]
    return [{**g, "modus": "stormdag"} for g in ut]


def varfore(dato, natt_temp, natt_sky, temp12, sky, regn, sale, heng):
    """Frozen at night, softening by day. None outside SESONG, judged on the ski day itself.

    natt_temp, natt_sky: °C and cloud % in the night BEFORE the ski day. temp12: °C at 12 UTC. sky: cloud % in ski hours. regn: mm for
    the labels D-2 … D+1: three days back, and the ski day itself, so the mode never says yes where rule 5 says rain on snow.
    sale: cm. heng: hectares of skiable slope per direction.
    """
    if int(dato[5:7]) not in SESONG:
        return None
    areal = sum((heng or {}).values())
    if areal <= 0 or len(regn) < 4 or _mangler(natt_temp, natt_sky, temp12, sky, sale, *regn):
        return None
    natt, natt_sky, dag, sky, g = round(float(natt_temp), 1), round(float(natt_sky)), round(float(temp12), 1), round(float(sky)), VARFORE
    if (natt > g["natt"] and natt_sky > KLART or dag <= g["dag"] or max(regn) >= g["regn"] or round(float(sale)) < g["sale"] or sky > g["sky"]):
        return 0
    frost = min(1.0, max(0.0, natt / FULL_FROST))
    return round(40 * frost + 40 * (1 - sky / 100) + 20 * sum(heng.get(r, 0) for r in SOLSIDE) / areal)


def varfore_grunner(verdi, sky):
    """Only when the day meets the conditions."""
    if not verdi:
        return []
    return [{"kode": kode, "retning": "for", "modus": "varfore"} for kode in ("TINE_FRYSE", *(["SOL"] if round(float(sky)) <= KLART else []))]
