"""Phase 2b: best day, areas, the modes beside Pudder and the snow profile. Synthetic weather, one thing changed at a time."""
import datetime as dt
import json
from pathlib import Path

import numpy as np
import pytest
from jsonschema import Draft7Validator

from pipeline import kjor as pipeline
from pipeline.modell import lag_omrader, lag_profil, lag_sted, les_modell, modus, normal_for
from pipeline.modell.bestedag import beste_dag
from pipeline.modell.fare import kan_vaere_best
from pipeline.modell.tilpasning import sesongdag
from pipeline.modell.usikkerhet import ENIG, MYE, UKJENT, trekk

ROT = Path(__file__).resolve().parents[2]
DEFS = json.loads((ROT / "schema/kontrakt.schema.json").read_text())["definitions"]
MODELL = les_modell()
I_DAG = dt.date(2026, 12, 31)
DAGER = [str(I_DAG + dt.timedelta(i)) for i in range(9)]
DATOER = [str(I_DAG + dt.timedelta(i)) for i in range(-45, 10)]
T, N = 45, 55
STED = {"type": "tur", "topp": 1000, "stengt": []}
FARE = {"status": "varslet", "niva": 2, "region": 3022, "publisert": "2026-12-31T15:00:00Z", "lenke": "https://www.varsom.no/"}
UTEN = {"status": "ikke-vurdert", "niva": None, "region": 3022, "publisert": None, "lenke": "https://www.varsom.no/"}
ALLE = np.ones(9, dtype=bool)


def gyldig(obj, type_):
    json.dumps(obj, allow_nan=False)
    Draft7Validator({"$ref": f"#/definitions/{type_}", "definitions": DEFS}).validate(obj)
    return obj


def lag_inn(**endret):
    """Cold, calm, 150 cm base, clear enough, forecasts agree. endret: field={index: value}, or a whole new value."""
    inn = {"datoer": DATOER, "z_celle": 1000, "rr": [0.0] * N, "rrl": [0.0] * N, "tm": [-8.0] * N, "sd": [150.0] * N, "nve_vind": [1.0] * N,
           "ec_vind": [3.0] * N, "ec_vind_maks": [5.0] * N,
           "dagvaer": {"temp": [-7.0] * 9, "vind": [3.0] * 9, "vindFra": [225.0] * 9, "sky": [20.0] * 9, "vindTopp": [4.0] * 9},
           "spredning": {"t850": [0.5] * 9, "ws850": [1.0] * 9, "tpg5": [2.0] * 9, "tpg10": [0.0] * 9}}
    for felt, v in endret.items():
        if felt in inn["dagvaer"]:
            inn["dagvaer"][felt] = v
        elif isinstance(v, dict) and all(isinstance(k, int) for k in v):
            for i, x in v.items():
                inn[felt][i] = x
        else:
            inn[felt] = v
    return inn


def sted(fare=None, sted_=STED, **endret):
    return gyldig(lag_sted(sted_, lag_inn(**endret), DAGER, fare or [FARE] * 9, MODELL)[0], "StedPrognose")


def vis(raa, dag, sprik, dato=None):
    """The shown number of a raw chance on lead day `dag`, today being 31 December unless a date is given."""
    return int(trekk([raa], dag, sprik, [dato or DAGER[dag]], MODELL)[0])


# ───────── best day ─────────

def best(raa, sprik=ENIG, kan=ALLE, modell=MODELL):
    raa, sprik = np.array(raa, dtype=float) / 100, np.broadcast_to(sprik, 9)
    return beste_dag(raa, trekk(raa, np.arange(9), sprik, DAGER, modell), kan, sprik, DAGER, modell)


@pytest.mark.parametrize("raa", [5, 20, 50, 80])
@pytest.mark.parametrize("sprik", [ENIG, MYE, UKJENT])
def test_jevn_serie_har_ingen_beste_dag(raa, sprik):
    assert best([raa] * 9, sprik) is None


def test_trekket_mot_normalen_lager_ingen_beste_dag():
    """The trap: a steady raw 20 % is shown as more and more, and would look best on day 8."""
    vist = trekk(np.full(9, .2), np.arange(9), np.full(9, ENIG), DAGER, MODELL)
    assert vist[8] - np.median(vist) >= 8 and best(vist) is not None and best([20] * 9) is None


def test_sikker_70_i_morgen_slaar_vill_90_paa_dag_6():
    raa, sprik = [50, 70, 50, 50, 50, 50, 90, 50, 50], [ENIG] * 6 + [MYE] * 3
    assert np.median(raa) == 50 and best(raa, sprik) == 1
    assert best([50] * 6 + [90, 50, 50], sprik) == 6                                       # alone it still stands out


def test_samme_topp_paa_dag_2_og_8_gir_dag_2():
    for topp in (30, 45, 90):
        assert best([20, 20, topp, 20, 20, 20, 20, 20, topp]) == 2


def test_lik_verdi_gir_den_foerste():
    flat = {**MODELL, "antatt": {**MODELL["antatt"], "w_dag": [1] * 9}}
    assert best([20, 20, 20, 60, 20, 60, 20, 20, 60], modell=flat) == 3


@pytest.mark.parametrize("topp,ventet", [(57.9, None), (58, 4), (58.1, 4)])
def test_maa_ligge_8_poeng_over_medianen(topp, ventet):
    assert best([50] * 4 + [topp] + [50] * 4) == ventet


def test_beste_dag_viser_ikke_et_mye_lavere_tall_enn_en_annen_dag():
    """Live 1 January: "Beste dag framover: fr 8, 56 %" beside 75 % tomorrow. Day 8 stood out on the raw chance only."""
    raa, sprik = [78, 77, 72, 72, 72, 70, 70, 70, 90], [ENIG] * 6 + [MYE] * 3
    assert vis(.77, 1, ENIG) - vis(.90, 8, MYE) > 8 and best(raa, sprik) is None
    assert best([70] * 8 + [90], sprik) is None                                            # the same when no other day stands out


@pytest.mark.parametrize("vist_best,ventet", [(67, 6), (66, None), (80, 6)])
def test_grensen_for_det_viste_tallet_er_8_poeng(vist_best, ventet):
    raa, vist = np.full(9, .5), np.full(9, 50)
    raa[6], vist[1], vist[6] = .9, 75, vist_best
    assert beste_dag(raa, vist, ALLE, [ENIG] * 9, DAGER, MODELL) == ventet
    uten_1 = np.arange(9) != 1
    assert beste_dag(raa, vist, uten_1, [ENIG] * 9, DAGER, MODELL) == 6                       # a day that can't be chosen sets no mark
    raa[1] = np.nan
    assert beste_dag(raa, vist, ALLE, [ENIG] * 9, DAGER, MODELL) == 6                         # nor one without data


def test_dager_som_ikke_kan_velges_teller_heller_ikke_i_medianen():
    raa, kan = [90, 90, 90, 90, 90, 20, 20, 35, 20], np.array([False] * 5 + [True] * 4)
    assert best(raa, kan=kan) == 7 and best(raa) is None
    assert best([np.nan] * 5 + [20, 20, 35, 20]) == 7
    assert best([np.nan] * 9) is None and best(raa, kan=~ALLE) is None and best([np.nan] * 8 + [90]) is None


@pytest.mark.parametrize("fare,kan", [
    *[({"status": s, "niva": n}, n <= 3) for s in ("varslet", "tendens") for n in (1, 2, 3, 4, 5)],
    ({"status": "ikke-vurdert", "niva": None}, True), ({"status": "utenfor-norge", "niva": None}, True),
    ({"status": "mangler", "niva": None}, False), ({"status": "noe-nytt", "niva": None}, False), ({"status": "varslet", "niva": 6}, False), ({}, False)])
def test_hvilken_fare_en_beste_dag_kan_ha(fare, kan):
    assert kan_vaere_best(fare) is kan and kan_vaere_best(fare, None, None) is kan
    assert not any(kan_vaere_best(fare, *v) for v in (("mye-nysno",), ("regn-pa-sno", None), (None, "regn-pa-sno")))


def test_beste_dag_paa_et_sted():
    """Snow in the 24 h before day 3, and wind takes it before day 5: two good days, and the first is the best."""
    assert sted()["besteDag"] is None
    # Follows from §6: snow that comes early and stays good lifts the median too, so no single day stands out.
    assert sted(rr={T + 3: 20})["besteDag"] is None
    sno = {"rr": {T + 3: 20}, "nve_vind": {T + 5: 20}}
    assert sted(**sno)["besteDag"] == DAGER[3]
    for daarlig in ({**FARE, "niva": 4}, {**FARE, "status": "tendens", "niva": 5}, {"status": "mangler", "niva": None, "region": 3022, "publisert": None, "lenke": "x"}):
        b = sted([FARE] * 3 + [daarlig] + [FARE] * 5, **sno)["besteDag"]
        assert b != DAGER[3]
    assert sted(sted_={**STED, "stengt": [{"fra": "01-03", "til": "01-03"}]}, **sno)["besteDag"] != DAGER[3]
    assert sted(sted_={**STED, "type": "bratt"}, fare=[FARE] * 2 + [UTEN] * 7, **sno)["besteDag"] == DAGER[3]      # the web hides it until the warning is out
    assert sted(rr=[None] * N)["besteDag"] is None


def test_en_dag_med_vent_er_aldri_stedets_beste_dag():
    """SAFETY rule 5: "Friday stands out" must never sit above "wait for the avalanche warning". 20 and 35 cm give the same kind of day,
    but only 35 cm has the sentence."""
    lite, mye = (sted(rr={T + 3: mm}, nve_vind={T + 5: 20}) for mm in (20, 35))
    assert lite["besteDag"] == DAGER[3] and lite["dager"][3]["vent"] is None
    assert mye["dager"][3]["vent"] == "mye-nysno" and mye["dager"][3]["sjanse"] >= lite["dager"][3]["sjanse"]
    assert {d["dato"]: d["vent"] for d in mye["dager"]}.get(mye["besteDag"]) is None


def test_vent_i_skogen_stopper_ogsaa_stedets_beste_dag():
    sno = {"sted_": {**STED, "skog": {"ha": 40, "hoyde": 400}}, "rr": {T + 3: 20}, "nve_vind": {T + 5: 20}}
    torr, regn = sted(**sno, rrl_skog=[0.0] * N), sted(**sno, rrl_skog=[4.0 if i == T + 3 else 0.0 for i in range(N)])
    assert torr["besteDag"] == DAGER[3]
    assert (regn["dager"][3]["vent"], regn["dager"][3]["ventSkog"]) == (None, "regn-pa-sno") and regn["besteDag"] != DAGER[3]


# ───────── Blåtur ─────────

def test_blatur_formelen():
    assert modus.blatur(.95, 95, 0, 0, -5) == 100
    assert modus.blatur(.45, 45, 50, 7.9, -17.9) == 25
    assert modus.blatur(.70, 70, 20, 4, -5) == round(50 * .8 + 30 * .5 + 20 * .5)


@pytest.mark.parametrize("endret", [{"raa": .44}, {"sky": 51}, {"vind_topp": 8.0}, {"vind_topp": 7.96}, {"temp": -18.0}, {"temp": -30}])
def test_blatur_null_naar_ett_vilkaar_ryker(endret):
    bra = {"raa": .7, "sjanse": 70, "sky": 50, "vind_topp": 7.9, "temp": -17.9}
    assert modus.blatur(**bra) > 0 and modus.blatur(**bra | endret) == 0


def test_blatur_ser_paa_raa_sjanse_ikke_den_viste():
    """In April raw 30 % is shown as 45 % or more on day 8. The snow is no better for that."""
    vist = vis(.30, 8, MYE, "2027-04-15")
    assert vist >= 45 and modus.blatur(.30, vist, 0, 0, -5) == 0


def test_blatur_mer_usikkert_gir_mindre_for_snoeen():
    assert modus.blatur(.9, vis(.9, 6, MYE), 20, 3, -5) < modus.blatur(.75, vis(.75, 1, ENIG), 20, 3, -5)


@pytest.mark.parametrize("felt", ["sky", "vindTopp", "temp"])
def test_blatur_mangler_noe(felt):
    ny = {T - 2: 12, T - 1: 12, T: 12}
    for hull in ([None] * 9, [float("nan")] * 9):
        for d in sted(rr=ny, **{felt: hull})["dager"]:
            assert d["modus"]["blatur"] is None and d["sjanse"] is not None and not any("modus" in g for g in d["grunner"])
    d = sted(rr=[None] * N)["dager"][0]
    assert set(d["modus"].values()) == {None} and d["grunner"] == []


def test_blatur_bruker_vinden_paa_toppen():
    ny = {i: 12.0 for i in range(T - 2, T + 10)}
    assert all(d["modus"]["blatur"] > 0 for d in sted(rr=ny)["dager"])
    for d in sted(rr=ny, vindTopp=[12.0] * 9)["dager"]:
        assert d["vind"] == 3.0 and d["modus"]["blatur"] == 0 and not any(g["kode"] == "LITE_VIND" for g in d["grunner"])


def test_blatur_grunnene_er_merket_og_kommer_sist():
    d = sted(rr={T - 2: 12, T - 1: 12, T: 12})["dager"][0]
    egne = [g for g in d["grunner"] if "modus" in g]
    assert egne == [{"kode": "SOL", "retning": "for", "modus": "blatur"}, {"kode": "LITE_VIND", "retning": "for", "tall": 4.0, "modus": "blatur"}]
    assert d["grunner"][-2:] == egne and len(d["grunner"]) > 2
    assert modus.blatur_grunner(26, 4.1, -18.2) == [{"kode": "STERK_KULDE", "retning": "mot", "tall": -18.2, "modus": "blatur"}]


def test_danger_changes_no_mode():
    ny = {T - 2: 12, T - 1: 12, T: 12}
    assert [d["modus"] for d in sted(rr=ny)["dager"]] == [d["modus"] for d in sted([{**FARE, "niva": 5}] * 9, rr=ny)["dager"]]


# ───────── Stormdag ─────────

SKOG = {"ha": 10, "hoyde": 1000}                                                           # the same height as the card, unless a test moves it
SNO = {T - 2: 12, T - 1: 12, T: 12}


def storm(skog=SKOG, **endret):
    return sted(sted_={**STED, "skog": skog}, **endret)["dager"]


def verdier(dager, navn):
    return [d["modus"][navn] for d in dager]


def verdier_(dager, felt):
    return [d[felt] for d in dager]


def test_stormdag_uten_vind_er_pudder_i_samme_hoyde():
    """Same model, same pull: with no wind to take away, and the forest at the card's height, the two must agree every day."""
    dager = storm(rr=SNO, spredning={"t850": [2.0] * 9, "ws850": [1.0] * 9, "tpg5": [2.0] * 9, "tpg10": [0.0] * 9})
    assert verdier(dager, "stormdag") == verdier(dager, "pudder") and len(set(verdier(dager, "pudder"))) > 1


def test_stormdag_taaler_vind_og_pudder_ikke():
    stille, blaser = storm(rr=SNO), storm(rr=SNO, nve_vind={i: 12.0 for i in range(T - 2, N)}, ec_vind={i: 20.0 for i in range(T - 2, N)})
    assert verdier(blaser, "stormdag") == verdier(stille, "stormdag")
    assert blaser[0]["sjanse"] < stille[0]["sjanse"] - 20
    assert {"kode": "I_SKOGEN", "retning": "for", "modus": "stormdag"} in blaser[0]["grunner"]
    assert any(g["kode"] == "VINDSKADE" and "modus" not in g for g in blaser[0]["grunner"])  # still explains the chance


def test_stormdag_regn_i_skogen_og_sno_hoyere_oppe():
    """Today -1 °C and snow at 1000 m is +2.6 °C and rain at 400 m, on good snow. The card's reasons don't know, so the mode says it itself."""
    d = storm({"ha": 40, "hoyde": 400}, rr=SNO, tm={T: -1.0})[0]
    assert d["modus"]["stormdag"] < d["sjanse"] - 20
    mot = [g for g in d["grunner"] if g.get("modus") == "stormdag" and g["retning"] == "mot"]
    assert {"REGN", "MILDVAER"} & {g["kode"] for g in mot} and not any("tall" in g for g in mot)
    vanlige = {g["kode"] for g in d["grunner"] if "modus" not in g}
    assert not vanlige & {g["kode"] for g in mot}


def test_stormdag_det_som_taler_mot_skogen_kommer_foer_vinden():
    """The web shows the first reason against. Wind up high isn't what ruins the snow in the forest, and the other modes see no change."""
    vaer = {"rr": SNO, "tm": {T: -1.0}, "nve_vind": {T: 20.0}}
    g = storm({"ha": 40, "hoyde": 400}, **vaer)[0]["grunner"]
    mot = [x["kode"] for x in g if x["retning"] == "mot" and x.get("modus") in (None, "stormdag")]
    assert mot[0] in ("REGN", "MILDVAER") and "VINDSKADE" in mot
    assert [x for x in g if x.get("modus") != "stormdag"] == sted(**vaer)["dager"][0]["grunner"]


@pytest.mark.parametrize("skog, ok", [(None, False), ({"ha": 9, "hoyde": 1000}, False), ({"ha": 10, "hoyde": 1000}, True)])
def test_stormdag_trenger_skog(skog, ok):
    dager = storm(skog, rr=SNO)
    assert all((v > 0) == ok and v is not None for v in verdier(dager, "stormdag"))
    assert ok or not any(g.get("modus") == "stormdag" for d in dager for g in d["grunner"])


def test_stormdag_saalen_maales_i_skogen():
    """The base shrinks 6 % per 100 m down from the cell: 70 cm at 1000 m is 49 cm at 500 m and 50 cm at 524 m."""
    def dag(hoyde, sd):
        return storm({"ha": 40, "hoyde": hoyde}, rr=SNO, sd=[sd] * N)[0]
    assert dag(500, 70.0)["modus"]["stormdag"] == 0 < dag(524, 70.0)["modus"]["stormdag"]
    assert dag(1000, 49.4)["modus"]["stormdag"] == 0 < dag(1000, 49.5)["modus"]["stormdag"]
    assert not any(g["kode"] == "I_SKOGEN" for g in dag(500, 70.0)["grunner"])


def test_stormdag_mangler():
    assert verdier(sted(rr=SNO)["dager"], "stormdag") == [None] * 9                         # forest not computed for the place
    assert verdier(storm(rr=[None] * N), "stormdag") == [None] * 9
    assert verdier(storm(None, rr=[None] * N), "stormdag") == [None] * 9
    assert verdier(storm(rr={T + 4: None}), "stormdag")[3:] == [None] * 6


def test_regn_bare_i_skogen_gir_vent_i_stormdag():
    """SAFETY rule 5: snow at the card's height and, by rrl_skog alone, rain on the snow in the forest. Nothing else may notice."""
    skog, regn = {"ha": 40, "hoyde": 800}, [0.0] * N
    regn[T + 4] = 4.3
    uten, med = storm(skog, rr={T + 4: 4.3}), storm(skog, rr={T + 4: 4.3}, rrl_skog=regn)
    assert verdier_(uten, "ventSkog") == verdier_(uten, "vent") == verdier_(med, "vent") == [None] * 9
    assert verdier_(med, "ventSkog") == [None] * 3 + ["regn-pa-sno"] * 2 + [None] * 4        # label D+1, then D
    assert [{**d, "ventSkog": None} for d in med] == uten


def test_regn_i_skogen_ogsaa_uten_rrl_skog():
    """Our own rain at the forest's height counts too, and without rrl_skog the forest at least gets the cell's rrl."""
    d = storm({"ha": 40, "hoyde": 400}, rr={T: 12}, tm={T: -1.0})[0]
    assert (d["vent"], d["ventSkog"]) == (None, "regn-pa-sno")
    d = storm(rrl={T: 4.3}, rrl_skog=None)[0]
    assert d["vent"] == d["ventSkog"] == "regn-pa-sno"


def test_vent_i_skogen_trenger_ikke_sjanse_men_skog():
    regn = [4.3] * N
    dager = storm(rr=[None] * N, rrl_skog=regn)
    assert verdier_(dager, "sjanse") == [None] * 9 and verdier_(dager, "ventSkog") == ["regn-pa-sno"] * 9
    for skog in (None, {"ha": 9, "hoyde": 1000}):
        assert not any("ventSkog" in d for d in storm(skog, rrl_skog=regn))
    assert not any("ventSkog" in d for d in sted(rrl_skog=regn)["dager"])


def test_stormdag_og_fare():
    fem = [{**FARE, "niva": 5}] * 9
    a, b = (lag_sted({**STED, "skog": SKOG}, lag_inn(rr=SNO), DAGER, f, MODELL)[0]["dager"] for f in ([FARE] * 9, fem))
    assert verdier(a, "stormdag") == verdier(b, "stormdag") and not any(d["rangering"]["rangert"] for d in b)


# ───────── Vårføre ─────────

VAAR = {"nattTemp": -5.0, "nattSky": 80.0, "temp12": 3.0}
HENG = {"N": 20, "Ø": 20, "SØ": 20, "S": 30, "SV": 10}                                     # 60 % on the sunny side


def vaar(i_dag="2027-03-20", sted_=None, **endret):
    """One place from `i_dag` on. Cold nights, mild days, clear, 150 cm base."""
    start = dt.date.fromisoformat(i_dag)
    inn = lag_inn(**{k: v for k, v in endret.items() if k not in VAAR})
    inn["datoer"] = [str(start + dt.timedelta(i)) for i in range(-45, 10)]
    inn["dagvaer"] |= {k: endret.get(k, [v] * 9) for k, v in VAAR.items()}
    dager = [str(start + dt.timedelta(i)) for i in range(9)]
    return gyldig(lag_sted({**STED, "heng": HENG, **(sted_ or {})}, inn, dager, [FARE] * 9, MODELL)[0], "StedPrognose")["dager"]


def test_varfore_formelen():
    def f(natt=-5, natt_sky=80, temp12=3, sky=0, regn=(0, 0, 0, 0), sale=150, heng=HENG, dato="2027-03-20"):
        return modus.varfore(dato, natt, natt_sky, temp12, sky, regn, sale, heng)
    assert f(heng={"S": 10}) == 100 and f() == 92 and f(natt=-12) == 92
    assert f(natt=-2.5, sky=50) == 20 + 20 + 12
    assert f(natt=1, natt_sky=10) == 52                                                     # a clear night is enough, but it isn't full frost
    for brudd in ({"natt": -1.9}, {"natt": 1, "natt_sky": 26}, {"temp12": 0}, {"sky": 61}, {"sale": 49}, {"regn": (1, 0, 0, 0)}, {"regn": (0, 0, 0, 1)}):
        assert f(**brudd) == 0, brudd
    for paa_grensen in ({"natt": -2}, {"natt": 1, "natt_sky": 25}, {"temp12": .1}, {"sky": 60}, {"sale": 50}, {"regn": (.9, .9, .9, .9)}):
        assert f(**paa_grensen) > 0, paa_grensen
    for hull in ({"natt": None}, {"natt_sky": float("nan")}, {"temp12": None}, {"sky": None}, {"regn": (0, 0, 0, None)}, {"regn": (0, 0, 0)},
                 {"sale": None}, {"heng": None}, {"heng": {}}, {"heng": {"S": 0}}):
        assert f(**hull) is None, hull


def test_varfore_bare_fra_mars_og_ut_august():
    """The ski day's own date decides, not today's."""
    assert [v is None for v in verdier(vaar("2027-02-25"), "varfore")] == [True] * 4 + [False] * 5
    assert [v is None for v in verdier(vaar("2027-08-28"), "varfore")] == [False] * 4 + [True] * 5
    for d in ("2027-01-15", "2026-12-31", "2027-10-10"):
        dager = vaar(d)
        assert verdier(dager, "varfore") == [None] * 9 and not any(g.get("modus") == "varfore" for x in dager for g in x["grunner"])


def test_varfore_en_dag_i_mars():
    dager = vaar()
    assert verdier(dager, "varfore") == [round(40 + 40 * .8 + 20 * .6)] * 9
    egne = [g for g in dager[0]["grunner"] if g.get("modus") == "varfore"]
    assert [g["kode"] for g in egne] == ["TINE_FRYSE", "SOL"]
    assert [g["kode"] for g in vaar(sky=[40.0] * 9)[0]["grunner"] if g.get("modus") == "varfore"] == ["TINE_FRYSE"]
    assert not any(g.get("modus") == "varfore" for g in vaar(temp12=[-1.0] * 9)[0]["grunner"])
    for felt in VAAR:
        hull = vaar(**{felt: [3.0 if felt == "temp12" else -5.0 if felt == "nattTemp" else 80.0] + [None] * 8})
        assert hull[0]["modus"]["varfore"] > 0 and verdier(hull, "varfore")[1:] == [None] * 8 and all(d["sjanse"] is not None for d in hull)
    assert verdier(vaar(rr=[None] * N), "varfore") == [None] * 9
    assert verdier(sted()["dager"], "varfore") == [None] * 9


@pytest.mark.parametrize("felt", ["rr", "rrl"])
def test_varfore_tre_doegn_uten_regn(felt):
    """Rain at label T+3 falls on ski day 2 and lies within three days for days 3-5. NVE's own rain in the cell counts too, as in rule 5."""
    dager = vaar(**{felt: {T + 3: 6.0}}, **({"tm": {T + 3: 4.0}} if felt == "rr" else {}))
    assert [v == 0 for v in verdier(dager, "varfore")] == [False, False, True, True, True, True, False, False, False]
    assert all(d["modus"]["varfore"] == 0 for d in dager if d["vent"] == "regn-pa-sno") and dager[2]["vent"] == "regn-pa-sno"


def test_modusene_roerer_ikke_resten():
    """With forest, aspects and night weather, everything else on the card is the same as without them."""
    def uten_modus(dager):
        return [{**{k: v for k, v in d.items() if k != "ventSkog"}, "modus": {k: d["modus"][k] for k in ("pudder", "blatur")},
                 "grunner": [g for g in d["grunner"] if g.get("modus") not in ("stormdag", "varfore")]} for d in dager]
    for endret in ({"rr": SNO}, {"rr": SNO, "nve_vind": {T: 15.0}}, {"rr": SNO, "tm": {T + 2: 4.0}}, {"sd": [30.0] * N}):
        med = vaar(sted_={"skog": {"ha": 40, "hoyde": 500}}, **endret)
        bar = vaar(sted_={"heng": None}, nattTemp=[None] * 9, **endret)
        assert uten_modus(med) == uten_modus(bar) and med != bar


# ───────── snow profile ─────────

def profil(sted_=STED, **endret):
    p = lag_profil(sted_, lag_inn(**endret), DAGER, MODELL)
    gyldig({"id": "x", "kjort": "2026-12-31T15:45:00Z", "dager": p}, "Profil")
    assert [d["dato"] for d in p] == [str(I_DAG + dt.timedelta(i)) for i in range(-6, 9)]
    assert [d["prognose"] for d in p] == [False] * 7 + [True] * 8
    return p


def lag(dag):
    return {x["type"]: x["cm"] for x in dag["lag"]}


def sum_(dag):
    return sum(x["cm"] for x in dag["lag"])


def test_profil_i_ro():
    for d in profil():
        assert lag(d) == {"gammel": 150}
        assert d["spenn"] == (None if not d["prognose"] else [150, 150])


def test_profil_snoefall_legger_seg_og_synker():
    p = profil(rr={T - 3: 20})
    assert lag(p[2]) == {"gammel": 150} and lag(p[3])["nysno"] >= 20
    topp = [lag(d).get("los", 0) + lag(d).get("nysno", 0) for d in p]
    assert topp[3] >= 20 and topp[3] > topp[4] > topp[6] > topp[9] > 0
    assert "nysno" not in lag(p[4])                                                        # new snow is the last 24 h


def test_profil_storm_pakker_halvparten_av_det_vinden_tok():
    rolig, storm = profil(rr={T - 2: 25}), profil(rr={T - 2: 25}, nve_vind={T: 14})
    los, igjen = lag(rolig[6])["los"], lag(storm[6]).get("los", 0)
    assert igjen < los / 2 and lag(storm[6])["vindpakket"] == pytest.approx((los - igjen) / 2, abs=1)
    assert "vindpakket" not in lag(storm[5]) and lag(storm[8])["vindpakket"] < lag(storm[6])["vindpakket"]      # settles like the rest
    assert [x["type"] for x in storm[6]["lag"]] == ["gammel", "vindpakket", "los"]


def test_profil_regn_og_frost_gir_skare():
    p = profil(rr={T - 4: 15, T - 2: 10}, tm={T - 2: 3})
    assert lag(p[2])["nysno"] > 10 and lag(p[4]).get("los", 0) < 3
    assert "skare" not in lag(p[4]) and lag(p[5])["skare"] == 1                            # wet first, crust when it freezes
    styrke = profil(rr={T - 4: 15, T - 2: 10, T: 20}, tm={T - 2: 3})[6]["lag"]
    assert [x["type"] for x in styrke][:2] == ["gammel", "skare"] and styrke[-1]["type"] == "nysno"      # the new snow buries it


@pytest.mark.parametrize("fall,vind,frys,ventet", [
    ({T - 3: 20, T: 12}, T - 3, T - 1, ["vindpakket", "skare"]), ({T - 6: 20, T: 12}, T, T - 4, ["skare", "vindpakket"])])
def test_profil_skaren_ligger_over_det_som_laa_der_foer(fall, vind, frys, ventet):
    p = profil(rr=fall, nve_vind={vind: 14}, tm={frys - 1: 1})
    assert [x["type"] for x in p[6]["lag"] if x["type"] in ("skare", "vindpakket")] == ventet


def test_profil_bar_mark_er_ikke_manglende_data():
    assert all(d["lag"] == [] for d in profil(sd=[0.0] * N))
    p = profil(rr={T + 3: None})
    assert all(d["lag"] is not None for d in p[:9]) and all(d["lag"] is None and d["spenn"] is None for d in p[9:])
    assert all(d["lag"] is None for d in profil(sd=[None] * N))
    p = profil(rr={T - 21: None})                                                          # 20 whole days after the hole: enough
    assert all(d["lag"] is not None for d in p)


def test_profil_spenn_vokser_med_snoe_og_sprik():
    def bredde(**endret):
        b = [d["spenn"][1] - d["spenn"][0] for d in profil(**endret)[7:]]
        assert all(y >= x for x, y in zip(b, b[1:]))
        return b
    def spredt(t850):
        return {"t850": [t850] * 9, "ws850": [1] * 9, "tpg5": [0] * 9, "tpg10": [0] * 9}
    lite, mye = {i: 3 for i in range(T + 1, T + 9)}, {i: 15 for i in range(T + 1, T + 9)}
    assert bredde(rr=lite)[-1] < bredde(rr=mye)[-1]
    enig, litt, sprik = (bredde(rr=mye, spredning=spredt(x)) for x in (.5, 2, 4))
    assert enig[-1] < litt[-1] < sprik[-1] == bredde(rr=mye, spredning=None)[-1]           # unknown counts as mye
    assert bredde(spredning=spredt(4))[-1] > 0                                             # the one forecast we have may miss the snow


def test_profilen_sier_det_samme_som_kortet():
    """Random weather with holes and thin snow: layers add up to the card's `sale`, loose snow is the card's, nothing is negative."""
    rng, sett = np.random.default_rng(5), set()
    for _ in range(150):
        serier = {"rr": rng.gamma(.5, 12, N), "tm": rng.normal(rng.uniform(-9, 1), 4, N), "nve_vind": rng.gamma(2, 2, N),
                  "sd": np.clip(rng.uniform(-10, 120) + np.cumsum(rng.normal(0, 5, N)), 0, None)}
        if rng.random() < .3:
            serier["rr"][rng.integers(N)] = np.nan
        endret = {k: [None if np.isnan(x) else float(x) for x in v] for k, v in serier.items()}
        p, kort = profil({**STED, "topp": 1300}, **endret), sted(sted_={**STED, "topp": 1300}, **endret)["dager"]
        for d in p:
            if d["lag"] is not None:
                assert all(x["cm"] > 0 for x in d["lag"]) and len(lag(d)) == len(d["lag"])
                sett |= set(lag(d))
        for d, k in zip(p[6:], kort):
            assert (d["lag"] is None) == (k["sale"] is None)
            if d["lag"] is not None:
                assert sum_(d) == pytest.approx(k["sale"], abs=1e-6)
                assert lag(d).get("los", 0) + lag(d).get("nysno", 0) == pytest.approx(min(k["losSno"], k["sale"]), abs=1e-6)
                assert d["spenn"] is None or 0 <= d["spenn"][0] <= k["sale"] <= d["spenn"][1]
    assert sett == {"gammel", "skare", "vindpakket", "los", "nysno"}


# ───────── areas ─────────

def rad(region=3022, fare=None, sted_=STED, **endret):
    prognose, score = lag_sted(sted_, lag_inn(**endret), DAGER, fare or [FARE] * 9, MODELL)
    return {"region": region, "navn": f"Område {region}", "prognose": prognose, "score": score}


def omrader(rader):
    return [gyldig(o, "Omrade") for o in lag_omrader(rader, MODELL)]


def raa_rad(raa, sprik="enig", fare=None, **felt):
    """A place with a given raw chance per day (whole %), shown chance pulled as usual. The score is found by going backwards: season term
    first, with the day's own date, then the calibration."""
    x, y, s = MODELL["kal"]["x"], MODELL["kal"]["y"], MODELL["sesong"]

    def score_for(r, dato):
        logit = (np.log(r / (100 - r)) - s["m"] - s["d"] * (sesongdag(dato) - 100) / 50) / s["k"]
        return float(np.interp(1 / (1 + np.exp(-logit)), np.maximum.accumulate(np.array(y) + np.arange(len(y)) * 1e-9), x))
    score = [None if r is None else score_for(r, dato) for r, dato in zip(raa, DAGER)]
    klasse = {"enig": 0, "litt": 1, "mye": 2}[sprik]
    dager = [{"dato": DAGER[i], "fare": (fare or [FARE] * 9)[i], "sjanse": None if r is None else vis(r / 100, i, klasse),
              "nysnoDag": 0.0, "vind": 3.0, "temp": -5.0, "vent": None, "sprik": sprik, **felt} for i, r in enumerate(raa)]
    return {"region": 3022, "navn": "X", "prognose": {"dager": dager}, "score": score}


@pytest.mark.parametrize("raa", [25, 40, 54, 80])
@pytest.mark.parametrize("sprik", ["enig", "mye"])
def test_omrade_med_jevn_raa_serie_er_likt(raa, sprik):
    o = omrader([raa_rad([raa] * 9, sprik)] * 3)[0]
    assert o["retning"] == "likt" and o["besteDag"] is None
    vist = [d["sjanse"] for d in o["dager"]]
    assert abs(raa - 100 * normal_for(DAGER[4], MODELL)) < 2 or abs(np.mean(vist[3:7]) - np.mean(vist[:2])) > 2                     # the shown numbers do move


def test_omrade_retning():
    opp, ned = [30] * 3 + [60] * 6, [60] * 3 + [30] * 6
    assert [omrader([raa_rad(r)] * 3)[0]["retning"] for r in (opp, ned)] == ["bedre", "verre"]
    assert omrader([raa_rad([50] * 2 + [57] * 7)] * 3)[0]["retning"] == "likt"
    for hull in (0, 1, 3, 6):
        assert omrader([raa_rad([None if i == hull else x for i, x in enumerate(opp)])] * 3)[0]["retning"] is None
    assert omrader([raa_rad([None if i in (2, 7, 8) else x for i, x in enumerate(opp)])] * 3)[0]["retning"] == "bedre"


def test_omrade_beste_dag():
    raa = [25, 25, 60, 25, 25, 25, 25, 25, 60]
    assert omrader([raa_rad(raa)] * 3)[0]["besteDag"] == DAGER[2]
    fire = [FARE] * 2 + [{**FARE, "niva": 4}] + [UTEN] * 6
    assert omrader([raa_rad(raa, fare=fire)] * 3)[0]["besteDag"] is None                     # level 4, and day 8 is past the section
    assert omrader([raa_rad(raa, fare=[{**FARE, "niva": 5}] * 9)] * 3)[0]["besteDag"] is None
    assert omrader([raa_rad(raa), raa_rad([25] * 9), raa_rad([25] * 9)])[0]["besteDag"] is None      # one place is not the area


@pytest.mark.parametrize("felt", ["vent", "ventSkog"])
def test_en_dag_med_vent_er_aldri_omraadets_beste_dag(felt):
    """From a quarter of the places, like the area's own sentence. `ventSkog` stops the day too, but makes no sentence for the area."""
    def omrade(antall, av):
        rader = [raa_rad([25, 25, 60, 25, 25, 25, 25, 25, 25]) for _ in range(av)]
        for r in rader[:antall]:
            r["prognose"]["dager"][2][felt] = "mye-nysno"
        return omrader(rader)[0]
    assert omrade(0, 4)["besteDag"] == omrade(1, 5)["besteDag"] == DAGER[2]
    o = omrade(1, 4)
    assert o["besteDag"] is None and o["dager"][2]["vent"] == ("mye-nysno" if felt == "vent" else None)


@pytest.mark.parametrize("topp, ventet", [(0, 0), (6, 6), (7, None), (8, None)])
def test_omrade_beste_dag_er_en_dag_seksjonen_viser(topp, ventet):
    raa = [25] * 9
    raa[topp] = 80
    assert omrader([raa_rad(raa)] * 3)[0]["besteDag"] == (None if ventet is None else DAGER[ventet])


def test_omrade_beste_dag_viser_ikke_et_mye_lavere_tall_enn_en_annen_dag():
    raa = [78, 77, 70, 70, 70, 70, 90, 70, 70]
    usikker, sikker = (omrader([raa_rad(raa, sprik)] * 3)[0] for sprik in ("mye", "enig"))
    vist = [d["sjanse"] for d in usikker["dager"]]
    assert vist[0] - vist[6] > 8 and usikker["besteDag"] is None and sikker["besteDag"] == DAGER[6]
    # Level 4 on the days with the higher number: then they can't be chosen, and the day stands.
    assert omrader([raa_rad(raa, "mye", fare=[{**FARE, "niva": 4}] * 3 + [FARE] * 6)] * 3)[0]["besteDag"] == DAGER[6]


def test_beste_dag_i_tilfeldig_vaer_er_aldri_langt_under_den_hoyeste():
    """What the reader sees, on places and areas made the normal way. A day with a rule 5 sentence can't be chosen and sets no mark either."""
    rng, antall = np.random.default_rng(8), 0
    for _ in range(60):
        rader = [rad(rr=(rng.gamma(.5, 12, N)).tolist(), nve_vind=rng.gamma(2, 2, N).tolist(),
                     spredning={"t850": rng.uniform(0, 3, 9).tolist(), "ws850": [1.0] * 9, "tpg5": [2.0] * 9, "tpg10": [0.0] * 9}) for _ in range(3)]
        o = omrader(rader)[0]
        for p, dager in [(r["prognose"], r["prognose"]["dager"]) for r in rader] + [(o, o["dager"][:7])]:
            if p["besteDag"] is not None:
                antall += 1
                vist = {d["dato"]: d["sjanse"] for d in dager if d["sjanse"] is not None and d["vent"] is None}
                assert max(vist.values()) - vist[p["besteDag"]] <= 8
    assert antall > 30


def test_omrade_medianen_er_over_de_samme_dagene():
    """Over all nine days the median would be 60, and nothing would stand out."""
    assert omrader([raa_rad([30] * 4 + [60] * 5)] * 3)[0]["besteDag"] == DAGER[4]


def vent_i_omradet(*vent, raa=50):
    return omrader([raa_rad([raa] * 9, vent=v) for v in vent])[0]["dager"][0]["vent"]


def test_omrade_vent_fra_en_firedel_av_stedene():
    R, V, S = "regn-pa-sno", "nysno-og-vind", "mye-nysno"
    assert vent_i_omradet(*[None] * 4) is None
    assert vent_i_omradet(S, *[None] * 3) == S and vent_i_omradet(S, *[None] * 4) is None
    assert vent_i_omradet(V, R, *[None] * 6) == R and vent_i_omradet(S, V, *[None] * 6) == V   # a tie. Alone neither is a quarter
    assert vent_i_omradet(S, S, R) == S                                                     # the most common wins, also over rain


def test_omrade_vent_uten_sjanse():
    """The sentence stands on a day without a number, and places we know nothing about don't thin it out."""
    def dag(*rader):
        return omrader([*rader])[0]["dager"][5]
    hull = [50] * 5 + [None] * 4
    d = dag(raa_rad(hull, vent="mye-nysno"), raa_rad(hull), raa_rad(hull))
    assert d["sjanse"] is None and d["vent"] == "mye-nysno"
    assert dag(raa_rad([50] * 9, vent="mye-nysno"), *[raa_rad([50] * 9)] * 3, *[raa_rad(hull)] * 4)["vent"] == "mye-nysno"
    assert dag(*[raa_rad(hull)] * 3)["vent"] is None


def test_omrade_trenger_tre_steder_med_data():
    bra, tom = raa_rad([50] * 9), raa_rad([None] * 9)
    assert omrader([]) == [] and omrader([bra, bra]) == [] and omrader([bra, bra, tom, tom]) == []
    assert omrader([bra, bra, bra, tom])[0]["antall"] == 3
    o = omrader([bra, bra, raa_rad([50] * 4 + [None] * 5)])[0]
    assert [d["sjanse"] is None for d in o["dager"]] == [False] * 4 + [True] * 5
    assert all(o["dager"][6][k] is None for k in ("sjanse", "nysno", "vind", "temp", "regn", "sprik"))


def test_omrade_medianer_regn_og_sprik():
    regn, rolig = raa_rad([50] * 9, "mye", vent="regn-pa-sno", nysnoDag=12.0, vind=9.0), raa_rad([50] * 9)
    d = omrader([rolig, rolig, rolig, regn])[0]["dager"][0]
    assert (d["nysno"], d["vind"], d["temp"], d["regn"], d["sprik"]) == (0.0, 3.0, -5.0, False, "enig")
    d = omrader([rolig, rolig, regn, regn])[0]["dager"][0]
    assert (d["nysno"], d["vind"], d["regn"], d["sprik"]) == (6.0, 6.0, True, "litt")       # half is enough
    uten = [raa_rad([50] * 9) for _ in range(3)]
    for r in uten[:2]:
        for x in r["prognose"]["dager"]:
            x["sprik"] = None
    assert omrader(uten)[0]["dager"][0]["sprik"] is None


def test_omrader_av_ekte_steder():
    rader = [rad(r, rr={T + 3: mm}, nve_vind={T + 5: 20}) for r in (9001, 3022) for mm in (15, 20, 25)]
    o = omrader(rader)
    assert [x["region"] for x in o] == [3022, 9001] and o[0]["navn"] == "Område 3022"
    assert o[0]["besteDag"] == DAGER[3] and o[0]["dager"][2]["nysno"] == rader[1]["prognose"]["dager"][2]["nysnoDag"] > 10


def test_opptaket(tmp_path, monkeypatch):
    """Every place of the recording through the real pipeline: valid profiles and areas, and the profile agrees with the card."""
    inndata, ekte = [], pipeline.m.lag_sted

    def spion(sted_, inn, dager, fare, modell):
        svar = ekte(sted_, inn, dager, fare, modell)
        inndata.append((sted_, inn, dager, svar))
        return svar
    monkeypatch.setattr(pipeline.m, "lag_sted", spion)
    assert pipeline.main(["--ut", str(tmp_path / "ut"), "--opptak", str(ROT / "tests/fixtures/pipeline"), "--na", "2026-12-31T15:45:00Z"]) == 0
    rader = []
    for s, inn, dager, (prognose, score) in inndata:
        p = lag_profil(s, inn, dager, MODELL)
        gyldig({"id": s["id"], "kjort": "2026-12-31T15:45:00Z", "dager": p}, "Profil")
        for d, kort in zip(p[6:], prognose["dager"]):
            assert d["lag"] is not None and sum_(d) == pytest.approx(kort["sale"], abs=1e-6)
            assert kort["modus"]["blatur"] is not None
        rader.append({"region": s["varsomRegion"] or 9001, "navn": "X", "prognose": prognose, "score": score})
    o = omrader(rader)
    assert len(o) >= 4 and all(x["retning"] is not None for x in o)
