"""lag_sted: one place in the contract's format. Synthetic weather, one thing changed at a time."""
import datetime as dt
import json
import math
from pathlib import Path

import numpy as np
import pytest
from jsonschema import Draft7Validator

from pipeline.modell import lag_sted, les_modell, normal_for, sjanse_raa, usikkerhet
from pipeline.modell.bestedag import beste_dag
from pipeline.modell.grunner import _mer_enn_salen

SKJEMA = json.loads((Path(__file__).parents[2] / "schema/kontrakt.schema.json").read_text())
SJEKK = Draft7Validator({"$ref": "#/definitions/StedPrognose", "definitions": SKJEMA["definitions"]})
MODELL = les_modell()
I_DAG = dt.date(2026, 12, 31)
DAGER = [str(I_DAG + dt.timedelta(i)) for i in range(9)]
DATOER = [str(I_DAG + dt.timedelta(i)) for i in range(-45, 10)]
T = 45                                                       # index of today
STED = {"id": "x", "type": "tur", "topp": 1000, "stengt": []}
VARSLET = {"status": "varslet", "niva": 2, "region": 3022, "publisert": "2026-12-31T15:00:00Z", "lenke": "https://www.varsom.no/"}
SNO = {T - 2: 12.0, T - 1: 12.0, T: 12.0}


def lag_inn(**endret):
    """Cold, calm, deep base, forecasts agree. endret: field={index: value}, or a whole new value."""
    n = len(DATOER)
    inn = {"datoer": DATOER, "z_celle": 1000, "rr": [0.0] * n, "rrl": [0.0] * n, "tm": [-8.0] * n, "sd": [150.0] * n, "nve_vind": [1.0] * n,
           "ec_vind": [3.0] * n, "ec_vind_maks": [5.0] * n,
           "dagvaer": {"temp": [-7.0] * 9, "vind": [4.0] * 9, "vindFra": [225.0] * 9, "sky": [40] * 9},
           "spredning": {"t850": [0.5] * 9, "ws850": [1.0] * 9, "tpg5": [2.0] * 9, "tpg10": [0.0] * 9}}
    for felt, v in endret.items():
        if isinstance(v, dict) and all(isinstance(k, int) for k in v):
            for i, x in v.items():
                inn[felt][i] = x
        else:
            inn[felt] = v
    return inn


def kjor(sted=STED, fare=None, **endret):
    p, score = lag_sted(sted, lag_inn(**endret), DAGER, fare or [VARSLET] * 9, MODELL)
    json.dumps(p, allow_nan=False)
    feil = list(SJEKK.iter_errors(p))
    assert not feil, feil[0]
    assert len(p["dager"]) == len(score) == 9
    for d, s in zip(p["dager"], score):
        assert d["modus"] == {"pudder": d["sjanse"], "blatur": None, "stormdag": None, "varfore": None}      # no vindTopp here: test_modell_2b.py
        assert s is None or 0 <= s <= 100
        assert not (d["rangering"]["rangert"] and d["sjanse"] is None)
    return p, score


def koder(dag, retning=None):
    return [g["kode"] for g in dag["grunner"] if retning in (None, g["retning"])]


def test_en_god_dag():
    p, score = kjor(rr=SNO)
    d = p["dager"][0]
    assert p["hoyde"] == 1000 and [x["dato"] for x in p["dager"]] == DAGER
    assert d["sjanse"] >= 75 and d["sjanse"] <= 95 and score[0] > 80
    assert d["rangering"] == {"rangert": True, "faktor": 1} and d["vent"] is None and d["sprik"] == "enig"
    assert koder(d, "for") == ["NYSNO", "KALDT_TORT", "GOD_SALE"] and koder(d, "mot") == []
    assert d["nysno72"] == pytest.approx(3 * d["nysno24"], abs=0.2) and d["losSno"] > 20 and d["sale"] == 150
    assert (d["temp"], d["vind"], d["vindFra"], d["sky"]) == (-7.0, 4.0, 225, 40)


def test_sjanse_paa_dag_0_er_modellens_raa_sjanse():
    inn = lag_inn(rr=SNO)
    rad = {k: inn[k][:T + 1] for k in ("rr", "tm", "sd")} | {"vind": inn["nve_vind"][:T + 1], "z_celle": 1000, "z": 1000, "dato": DAGER[0]}
    assert kjor(rr=SNO)[0]["dager"][0]["sjanse"] == round(100 * sjanse_raa([rad], MODELL)[0])


# ───────── missing data ─────────

@pytest.mark.parametrize("felt", ["rr", "tm", "sd"])
def test_hull_i_prognosen_gir_null_fra_den_dagen(felt):
    p, score = kjor(**{felt: {T + 4: None}})
    s = [d["sjanse"] for d in p["dager"]]
    assert None not in s[:3] and s[3:] == [None] * 6             # day 3 needs label 4 (rule 5)
    assert None not in score[:4] and score[4:] == [None] * 5
    assert p["dager"][3]["losSno"] is not None and p["dager"][3]["grunner"] == []
    for d in p["dager"][4:]:
        assert all(d[k] is None for k in ("losSno", "sale", "nysno24", "nysno72", "nysnoDag"))
        assert d["rangering"] == {"rangert": False, "hvorforIkke": "mangler-data"} and d["grunner"] == []
        assert d["temp"] == -7.0                                 # the weather is still known


def test_siste_dag_trenger_merkelapp_9():
    p, _ = kjor(rr={T + 9: None})
    assert p["dager"][7]["sjanse"] is not None and p["dager"][8]["sjanse"] is None
    inn = lag_inn()
    for k in ("datoer", "rr", "rrl", "tm", "sd", "nve_vind", "ec_vind", "ec_vind_maks"):
        inn[k] = inn[k][:-1]
    p, _ = lag_sted(STED, inn, DAGER, [VARSLET] * 9, MODELL)
    assert p["dager"][7]["sjanse"] is not None and p["dager"][8]["sjanse"] is None and p["dager"][8]["nysnoDag"] is None


@pytest.mark.parametrize("hull,ok", [(T - 21, True), (T - 20, False), (T - 1, False), (T, False)])
def test_serien_starter_etter_hullet_og_trenger_20_dager(hull, ok):
    p, score = kjor(rr=SNO | {hull: None})
    assert (p["dager"][0]["sjanse"] is not None) is ok
    if not ok:
        assert score == [None] * 9 and all(d["sjanse"] is None and d["losSno"] is None for d in p["dager"])


def test_vind():
    p, _ = kjor(nve_vind={i: None for i in range(T + 5, T + 10)})                       # NVE's wind ends, ECMWF takes over
    assert None not in [d["sjanse"] for d in p["dager"]]
    p, _ = kjor(nve_vind={T + 5: None}, ec_vind={T + 5: None})                          # neither: no stand-in
    assert [d["sjanse"] is None for d in p["dager"]] == [False] * 5 + [True] * 4


def test_ingen_celle_gir_null_overalt():
    p, score = kjor(z_celle=None, rr=[None] * 55, tm=[None] * 55, sd=[None] * 55, rrl=None, nve_vind=None)
    assert p["hoyde"] == 1000 and score == [None] * 9 and {d["sjanse"] for d in p["dager"]} == {None}


def test_alt_mangler():
    tom = dict.fromkeys(("z_celle", "rr", "rrl", "tm", "sd", "nve_vind", "ec_vind", "ec_vind_maks", "dagvaer", "spredning"))
    p, score = kjor(**tom)
    assert score == [None] * 9
    for d in p["dager"]:
        assert all(d[k] is None for k in ("sjanse", "losSno", "sale", "temp", "vind", "vindFra", "sky", "sprik", "nysnoDag"))


def test_feil_lengde_eller_hull_i_datoene_stopper():
    with pytest.raises(ValueError, match="rr"):
        kjor(rr=[0.0] * 54)
    with pytest.raises(ValueError, match="consecutive"):
        kjor(datoer=DATOER[:10] + DATOER[9:-1])
    with pytest.raises(ValueError, match="fare"):
        kjor(fare=[VARSLET] * 8)


# ───────── danger ─────────

def test_fare_endrer_rangeringen_men_aldri_sjansen():
    uendret = [d["sjanse"] for d in kjor(rr=SNO)[0]["dager"]]
    fare = [{**VARSLET, "niva": n} for n in (1, 2, 3, 4, 5)] + [{"status": "ikke-vurdert", "niva": None, "region": 3022, "publisert": None, "lenke": "x"}] * 4
    p, _ = kjor(rr=SNO, fare=fare)
    assert [d["sjanse"] for d in p["dager"]] == uendret and [d["fare"] for d in p["dager"]] == fare
    assert [d["rangering"].get("faktor") for d in p["dager"]] == [1, 1, 0.7, None, None, 0.9, 0.9, 0.9, 0.9]


def test_stengt_periode():
    p, _ = kjor({**STED, "stengt": [{"fra": "01-02", "til": "01-04"}]})
    assert [d["rangering"].get("hvorforIkke") for d in p["dager"]] == [None, None, "stengt", "stengt", "stengt", None, None, None, None]


def test_regel_5_ser_paa_merkelapp_d_og_d_pluss_1():
    p, _ = kjor(rr={T + 3: 40})
    assert [d["vent"] for d in p["dager"]] == [None, None, "mye-nysno", "mye-nysno"] + [None] * 5
    assert p["dager"][2]["nysnoDag"] == p["dager"][3]["nysno24"] >= 30
    p, _ = kjor(rr={T + 3: 25}, ec_vind_maks={T + 3: 12})
    assert [d["vent"] for d in p["dager"]][1:5] == [None, "nysno-og-vind", "nysno-og-vind", None]
    p, _ = kjor(rr={T + 3: 25}, ec_vind_maks={T + 3: None})
    assert p["dager"][2]["vent"] == "nysno-og-vind"


def test_regn_paa_sno_fra_modellen_eller_nve():
    assert kjor(rr={T + 1: 5}, tm={T + 1: 3})[0]["dager"][0]["vent"] == "regn-pa-sno"
    assert kjor(rrl={T + 1: 1.5})[0]["dager"][0]["vent"] == "regn-pa-sno"               # NVE says rain in the cell, we say snow
    assert kjor(rr={T + 1: 5}, tm={T + 1: 3}, sd=[0.0] * 55)[0]["dager"][0]["vent"] is None


def test_regel_5_virker_selv_uten_historikk():
    p, _ = kjor(rr={T - 5: None, T: 40})
    assert p["dager"][0]["sjanse"] is None and p["dager"][0]["vent"] == "mye-nysno"


# ───────── reasons ─────────

def test_vindskade_forklarer_med_ekte_vind():
    p, _ = kjor(rr=SNO, nve_vind={T + 2: 14}, ec_vind={T + 2: 17.0})
    g = p["dager"][2]["grunner"]
    assert next(x for x in g if x["kode"] == "VINDSKADE") == {"kode": "VINDSKADE", "retning": "mot", "tall": 17.0, "siden": DAGER[1], "vindFra": "SV"}
    p, _ = kjor(rr=SNO, nve_vind={T: 14}, ec_vind={T: None})                              # real wind unknown: no number, never the scaled one
    g = next(x for x in p["dager"][0]["grunner"] if x["kode"] == "VINDSKADE")
    assert g == {"kode": "VINDSKADE", "retning": "mot", "siden": str(I_DAG - dt.timedelta(1))}
    assert "VINDSKADE" not in koder(kjor(rr=SNO)[0]["dager"][0])


def test_regn_og_mildvaer():
    regn = kjor(rr=SNO | {T: 6}, tm={T: 1.2})[0]["dager"][0]                              # sleet just above zero
    mild = kjor(rr={T - 3: 12, T - 2: 12, T - 1: 12}, tm={T: 4})[0]["dager"][0]
    assert "MILDVAER" in koder(mild, "mot") and "REGN" not in koder(mild)
    assert next(g for g in mild["grunner"] if g["kode"] == "MILDVAER")["tall"] == 4.0
    assert {"REGN", "MILDVAER"} & set(koder(regn, "mot"))


def test_regn_i_mildvaer_blir_ikke_uforklart():
    """Each alone would have ruined the snow, so taking away only one of them can change nothing. Both must still be given."""
    d = kjor(rr={T - 3: 12, T - 2: 12, T - 1: 12, T: 20}, tm={T: 4})[0]["dager"][0]
    g = {x["kode"]: x for x in d["grunner"]}
    assert d["sjanse"] < 40 and g["REGN"]["tall"] == 20.0 and g["MILDVAER"]["tall"] == 4.0
    assert g["REGN"]["siden"] == g["MILDVAER"]["siden"] == str(I_DAG - dt.timedelta(1))


def test_skare():
    d = kjor(rr={T - 6: 12, T: 3}, tm={T - 2: 3})[0]["dager"][0]
    g = next(x for x in d["grunner"] if x["kode"] == "SKARE")
    assert g == {"kode": "SKARE", "retning": "mot", "siden": str(I_DAG - dt.timedelta(2))}    # froze in label T-1


def test_tynt_dekke_lite_losno():
    d = kjor(rr=SNO, sd=[25.0] * 55)[0]["dager"][0]
    assert {"kode": "TYNT_DEKKE", "retning": "mot", "tall": 25.0} in d["grunner"] and "GOD_SALE" not in koder(d)
    d = kjor()[0]["dager"][0]
    assert koder(d) == ["GOD_SALE", "LITE_LOSSNO"] and d["grunner"][1]["tall"] == 0.0


def test_lite_losno_sies_ikke_om_en_god_dag():
    """Reasons must not contradict the number: 5-10 cm on a deep base is a good day in this model."""
    d = kjor(rr=SNO, nve_vind={T: 14})[0]["dager"][0]
    assert 5 <= d["losSno"] < 10 and d["sjanse"] >= 60 and "LITE_LOSSNO" not in koder(d) and "NYSNO" in koder(d, "for")


def grunn(dag, kode):
    return next((g for g in dag["grunner"] if g["kode"] == kode), None)


def kort_temp(temp):
    return {"temp": temp, "vind": [4.0] * 9, "vindFra": [225.0] * 9, "sky": [40] * 9}


def test_kaldt_trenger_at_kortet_ogsaa_er_kaldt():
    """NVE's forecast can say -8 while the card says -3. Then "cold and dry" is not given for any day after today."""
    ny = {i: 12.0 for i in range(T - 2, T + 10)}                                          # loose snow on every day
    kaldt = kjor(rr=ny)[0]["dager"]
    assert grunn(kaldt[0], "KALDT_TORT") == {"kode": "KALDT_TORT", "retning": "for", "tall": -8.0}
    assert all(grunn(d, "KALDT_TORT") == {"kode": "KALDT_TORT", "retning": "for"} for d in kaldt[1:])      # no number after today
    mildt = kjor(rr=ny, dagvaer=kort_temp([-3.0] * 9))[0]["dager"]
    assert [grunn(d, "KALDT_TORT") is not None for d in mildt] == [True] + [False] * 8
    assert [d["sjanse"] for d in mildt] == [d["sjanse"] for d in kaldt]


@pytest.mark.parametrize("verdi", [-4.9, None, float("nan")])
def test_kortets_temperatur_gjelder_dagen_foer_merkelappen(verdi):
    ny = {i: 12.0 for i in range(T - 2, T + 10)}
    dager = kjor(rr=ny, dagvaer=kort_temp([verdi] + [-7.0] * 8))[0]["dager"]              # today's card → label T+1, in days 1-3
    assert [grunn(d, "KALDT_TORT") is not None for d in dager] == [True] + [False] * 3 + [True] * 5
    dager = kjor(rr=ny, dagvaer=kort_temp([-7.0] * 8 + [verdi]))[0]["dager"]              # day 8's card → label T+9, used by none
    assert all(grunn(d, "KALDT_TORT") for d in dager)


def losno(**endret):
    """LOSSNO per day, or None."""
    return [grunn(d, "LOSSNO") for d in kjor(**endret)[0]["dager"]]


def dag(i):
    """The calendar day that label T+i mostly belongs to."""
    return str(I_DAG + dt.timedelta(i - 1))


def test_losno_naar_snoefallet_er_ute_av_tre_doegn():
    d = kjor(rr={T - 5: 12, T - 4: 12})[0]["dager"][0]
    assert d["nysno72"] == 0 and d["losSno"] >= 5
    assert grunn(d, "LOSSNO") == {"kode": "LOSSNO", "retning": "for", "tall": d["losSno"], "siden": dag(-5)} and grunn(d, "NYSNO") is None
    inne = kjor(rr=SNO)[0]["dager"][0]                                                    # in 72 h: NYSNO, never with a date
    assert grunn(inne, "NYSNO") == {"kode": "NYSNO", "retning": "for", "tall": inne["nysno72"]} and grunn(inne, "LOSSNO") is None


def test_losno_datoen_staar_stille():
    """Settling snow, and small falls after the big one: the number changes, the date doesn't."""
    for ekstra in ({}, {T - 1: 3, T + 2: 3, T + 6: 3}):
        g = [x for x in losno(rr={T - 5: 25, T - 4: 25, T - 3: 25} | ekstra) if x]
        assert len(g) >= 7 and {x["siden"] for x in g} == {dag(-5)} and len({x["tall"] for x in g}) >= 5


def test_losno_et_nytt_stort_snoefall_flytter_datoen():
    d = kjor(rr={T - 6: 20, T + 1: 20})[0]["dager"]
    assert [grunn(x, "LOSSNO") and grunn(x, "LOSSNO")["siden"] for x in d] == [dag(-6)] + [None] * 3 + [dag(1)] * 5
    assert [grunn(x, "NYSNO") is not None for x in d] == [False] + [True] * 3 + [False] * 5


def test_losno_ser_21_dager_tilbake_og_kutter_ikke_snoefallet():
    """The date is the real first day or nothing. Never the edge of the window, which would move every day."""
    fall = {T - 19: 90, T - 18: 90}
    g = losno(rr=fall)
    assert [x.get("siden") for x in g[:3]] == [dag(-19), dag(-19), None] and g[2]["tall"] >= 5
    lenge = losno(rr={i: 2.0 for i in range(T - 24, T + 1)})                              # began 24 labels back, 2.2 cm a day
    assert lenge[0]["tall"] >= 5 and "siden" not in lenge[0]
    kuttet = {T - 20: 90, T - 19: 90}                                                     # the data begins at T-20: the fall may be older
    assert "siden" in losno(rr=kuttet)[0] and "siden" not in losno(rr=kuttet | {T - 21: None})[0]


def test_losno_uten_dato_naar_snoeen_fra_snoefallet_er_borte():
    """Blown away, then two small falls. The loose snow is there, but it isn't from the big fall, and the date doesn't come back."""
    d = kjor(rr={T - 8: 30, T - 4: 7, T - 2: 7}, nve_vind={T - 6: 20})[0]["dager"]
    assert d[0]["losSno"] >= 5 and grunn(d[0], "LOSSNO") == {"kode": "LOSSNO", "retning": "for", "tall": d[0]["losSno"]}
    assert all("siden" not in (grunn(x, "LOSSNO") or {}) for x in d)
    assert grunn(kjor(rr={T - 8: 30, T - 4: 7, T - 2: 7})[0]["dager"][0], "LOSSNO")["siden"] == dag(-8)


def test_losno_trenger_5_cm_loest_men_ikke_noe_stort_snoefall():
    d = kjor(rr={T - 6: 7, T - 4: 7})[0]["dager"][0]                                      # two small falls are not one large
    assert grunn(d, "LOSSNO") == {"kode": "LOSSNO", "retning": "for", "tall": d["losSno"]}
    d = kjor(rr={T - 4: 12}, nve_vind={T - 3: 20})[0]["dager"][0]                         # blown away
    assert d["losSno"] < 5 and grunn(d, "LOSSNO") is None and grunn(d, "LITE_LOSSNO")


def test_nysno_paa_nesten_bar_mark_gir_ikke_tall(monkeypatch):
    """A sum of fresh snow ignores settling, so it can be larger than all the snow on the ground. Then the number isn't given."""
    fall, tynn, dyp = {T - 2: 12, T - 1: 12, T: 12}, [5.0] * (T - 2) + [12.0, 22.0] + [31.0] * 10, [150.0] * 55
    dager = kjor(rr=fall, sd=tynn)[0]["dager"]
    assert dager[0]["nysno72"] > dager[0]["sale"] and grunn(dager[0], "NYSNO") == {"kode": "NYSNO", "retning": "for"}
    senere = next(d for d in dager if grunn(d, "LOSSNO"))                                                  # the fall has left the 72 h
    assert grunn(senere, "LOSSNO") == {"kode": "LOSSNO", "retning": "for", "tall": senere["losSno"], "siden": dag(-2)}
    bar = kjor(rr=fall, sd=[5.0] * 55)[0]["dager"]                                                         # more loose snow than snow
    assert all("tall" not in (grunn(d, k) or {}) for d in bar for k in ("NYSNO", "LOSSNO")) and any(grunn(d, "LOSSNO") for d in bar)
    d = kjor(rr=fall, sd=dyp)[0]["dager"][0]
    assert grunn(d, "NYSNO") == {"kode": "NYSNO", "retning": "for", "tall": d["nysno72"]}                  # deep base: as before
    monkeypatch.setattr("pipeline.modell.grunner.finn", lambda *a: [])
    assert [d["sjanse"] for d in kjor(rr=fall, sd=tynn)[0]["dager"]] == [d["sjanse"] for d in dager]       # the reasons never move a chance


@pytest.mark.parametrize("nysno,sale,storre", [(30.4, 30.0, False), (30.44, 30.0, False), (30.5, 30.0, True), (30.5, 31.0, False), (31.0, 30.5, True), (31.0, 30.6, False)])
def test_nysno_mot_salen_i_hele_cm(nysno, sale, storre):
    assert _mer_enn_salen(nysno, sale) == storre


def test_sterkeste_foerst_og_aldri_nan():
    rng = np.random.default_rng(2)
    for _ in range(60):
        inn = {"rr": list(rng.gamma(.5, 15, 55)), "tm": list(rng.normal(-4, 6, 55)), "sd": list(rng.uniform(0, 250, 55)),
               "nve_vind": list(rng.gamma(2, 2, 55)), "ec_vind": list(rng.gamma(3, 3, 55)), "ec_vind_maks": list(rng.gamma(4, 4, 55))}
        for d in kjor({**STED, "topp": 1400}, **inn)[0]["dager"]:
            assert 0 <= d["sjanse"] <= 95 and len(koder(d)) == len(set(koder(d)))
            assert all(math.isfinite(g.get("tall", 0)) for g in d["grunner"])


# ───────── uncertainty ─────────

GRENSER = MODELL["antatt"]["sprik"]


def navn(klasser):
    return [None if k == usikkerhet.UKJENT else usikkerhet.KLASSER[k] for k in np.ravel(klasser)]


def dagklasse(t850, ws850, tpg5, tpg10):
    tall = [np.array(x, dtype=float) for x in (t850, ws850)]                               # None → NaN
    vinduer = [usikkerhet.naermest_50(np.atleast_1d(np.array(x, dtype=float))) for x in (tpg5, tpg10)]
    return navn(usikkerhet.dagklasse(*tall, *vinduer, GRENSER))[0]


def trekk(raa, dag, sprik, modell=MODELL):
    """One date for all lead days, so that only the lead day and the spread differ."""
    return int(usikkerhet.trekk([raa], dag, usikkerhet.UKJENT if sprik is None else usikkerhet.KLASSER.index(sprik), DAGER[:1], modell)[0])


@pytest.mark.parametrize("t850,ws850,tpg5,tpg10,ventet", [
    (0.5, 1, 2, 0, "enig"), (1.5, 1, 2, 0, "litt"), (3, 1, 2, 0, "mye"), (0.5, 2, 2, 0, "litt"), (0.5, 4, 2, 0, "mye"),
    (0.5, 1, 14.9, 0, "enig"), (0.5, 1, 15, 0, "litt"), (0.5, 1, 30, 0, "mye"), (0.5, 1, 100, 70, "mye"), (0.5, 1, 100, 85, "litt"),
    (0.5, 1, 100, 98, "enig"), (0.5, 1, [2, 40], [0, 10], "mye"), (0.5, 1, 95, 50, "mye"),
    (None, 1, 2, 0, None), (0.5, 1, None, 0, None), (2, float("nan"), 2, 0, None), (None, 5, 2, 0, "mye"), (0.5, 1, [2, None], [0, 0], "enig"),
    (0.5, 1, [None, 40], [0, 0], "mye"), (0.5, 1, [None, None], [0, 0], None),   # one known window is enough
])
def test_dagklasse(t850, ws850, tpg5, tpg10, ventet):
    assert dagklasse(t850, ws850, tpg5, tpg10) == ventet


def test_sprik_husker():
    def serie(*t850):
        rolig = np.zeros(len(t850))
        return navn(usikkerhet.sprik_serie(usikkerhet.dagklasse([t850], [rolig + 1], [rolig], [rolig], GRENSER)))
    assert serie(0.5, 2, 0.5, 4, 0.5) == ["enig", "litt", "litt", "mye", "mye"]
    assert serie(0.5, np.nan, 0.5, 4, 0.5) == ["enig", None, None, "mye", "mye"]


def test_trekk_uten_sjanse_gir_mangler():
    assert usikkerhet.trekk([[np.nan, 0.9, np.nan]], np.arange(3), np.array([[0, 0, -1]]), DAGER[:3], MODELL).tolist()[0][::2] == [-1, -1]


@pytest.mark.parametrize("trygg", [70, 75])
@pytest.mark.parametrize("i_dag", ["2026-12-01", "2026-12-31", "2027-02-10", "2027-03-15", "2027-04-15", "2027-05-20"])
def test_vill_90_paa_dag_6_slaar_ikke_trygg_i_morgen(i_dag, trygg):
    """About choosing a day, so it is beste_dag that is asked (phase-3-iter-1, answer 1). The shown 90 % may still be the higher number in spring.

    Whatever the other days are, up to the 8 points below the sure day that it needs to stand out. In late May the shaky day shows more than
    8 points above the sure 70 %: then no day is named. 77 against 75 still gives the sure day."""
    datoer = [str(dt.date.fromisoformat(i_dag) + dt.timedelta(d)) for d in range(9)]
    sprik = [usikkerhet.KLASSER.index(k) for k in ["enig"] * 6 + ["mye"] * 3]
    for ellers in range(0, trygg - 7):
        raa = np.full(9, ellers / 100)
        raa[[1, 6]] = trygg / 100, .90
        vist = usikkerhet.trekk(raa, np.arange(9), sprik, datoer, MODELL)
        assert beste_dag(raa, vist, [True] * 9, sprik, datoer, MODELL) == (None if (i_dag, trygg) == ("2027-05-20", 70) else 1), f"the other days at {ellers} %"


def test_trekk_mot_normalen():
    n = 100 * normal_for(DAGER[0], MODELL)
    assert trekk(0.90, 0, "mye", MODELL) == trekk(0.90, 0, None, MODELL) == 90          # today isn't pulled
    for raa in (0.05, 0.90):
        for sprik in ("enig", "litt", "mye", None):
            avstand = [abs(trekk(raa, d, sprik, MODELL) - n) for d in range(1, 9)]
            assert all(b <= a + 1 for a, b in zip(avstand, avstand[1:])) and avstand[-1] < avstand[0]
    assert trekk(0.90, 3, None, MODELL) == trekk(0.90, 3, "mye", MODELL) < trekk(0.90, 3, "litt", MODELL) < trekk(0.90, 3, "enig", MODELL)


def test_sprik_i_utdata():
    p, _ = kjor(rr=SNO, spredning={"t850": [0.5] * 4 + [4] + [0.5] * 4, "ws850": [1] * 9, "tpg5": [0] * 9, "tpg10": [0] * 9})
    assert [d["sprik"] for d in p["dager"]] == ["enig"] * 4 + ["mye"] * 5
    assert "SPRIK" in koder(p["dager"][4], "mot") and "SPRIK" not in koder(p["dager"][3])
    per_dag = [{"t850": 0.5, "ws850": 1, "tpg5": 0, "tpg10": 0}] * 9                      # a list of days works too
    assert {d["sprik"] for d in kjor(spredning=per_dag)[0]["dager"]} == {"enig"}
