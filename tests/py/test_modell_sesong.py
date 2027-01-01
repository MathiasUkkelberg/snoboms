"""The season term (ops/specs/phase-3.md §3): the same snow is called good less often in December than in April."""
import datetime as dt
import math
from pathlib import Path

import numpy as np
import pytest
from sklearn.linear_model import LogisticRegression

from pipeline.modell import lag_celler, lag_omrader, lag_sted, les_modell, normal_for, sjanse_raa, tilpass
from pipeline.modell.bestedag import beste_dag
from pipeline.modell.tilpasning import BRA, kalibrer, poeng_rader, sesongdag, sesongledd, sjanse_av, treningsrader
from pipeline.modell.usikkerhet import ENIG, MYE, trekk

HISTORIKK = Path(__file__).parents[2] / "tests/fixtures/historikk/nve_history_obs.json.gz"
MODELL = les_modell()
FARE = {"status": "varslet", "niva": 2, "region": 3022, "publisert": "2026-12-31T15:00:00Z", "lenke": "https://www.varsom.no/"}
T, N = 45, 55
FELT = ("rr", "rrl", "tm", "sd", "nve_vind", "ec_vind", "ec_vind_maks")


def fasit(p, dag):
    """§3 as written there, one number at a time and without our code."""
    s = MODELL["sesong"]
    p = min(max(p, .02), .98)
    x = s["m"] + s["k"] * math.log(p / (1 - p)) + s["d"] * (dag - 100) / 50
    return min(.95, 1 / (1 + math.exp(-x)))


def dager(i_dag):
    return [str(dt.date.fromisoformat(i_dag) + dt.timedelta(i)) for i in range(9)]


def inn(i_dag, snofall=(), mildt=()):
    """A cold and calm place. snofall, mildt: labels (T = today) with 12 mm, and with +4 °C."""
    start = dt.date.fromisoformat(i_dag) - dt.timedelta(T)
    serier = {"rr": [12.0 if i in snofall else 0.0 for i in range(N)], "rrl": [0.0] * N, "tm": [4.0 if i in mildt else -8.0 for i in range(N)], "sd": [150.0] * N,
              "nve_vind": [1.0] * N, "ec_vind": [3.0] * N, "ec_vind_maks": [5.0] * N}
    return {"datoer": [str(start + dt.timedelta(i)) for i in range(N)], "z_celle": 1000, **serier,
            "dagvaer": {"temp": [-7.0] * 9, "vind": [3.0] * 9, "vindFra": [225.0] * 9, "sky": [20.0] * 9, "vindTopp": [4.0] * 9},
            "spredning": {"t850": [0.5] * 9, "ws850": [1.0] * 9, "tpg5": [2.0] * 9, "tpg10": [0.0] * 9}}


def sted(i_dag, snofall=(), mildt=()):
    return lag_sted({"type": "tur", "topp": 1000, "stengt": []}, inn(i_dag, snofall, mildt), dager(i_dag), [FARE] * 9, MODELL)


@pytest.mark.parametrize("dato,dag", [
    ("2026-11-01", 30), ("2026-11-30", 30), ("2026-12-01", 30), ("2026-12-02", 31), ("2026-12-31", 60), ("2027-01-01", 61), ("2027-02-09", 100),
    ("2027-05-31", 211), ("2027-06-01", 212), ("2027-06-02", 212), ("2028-06-01", 212), ("2027-08-31", 212),
    ("2027-09-01", 30), ("2027-10-31", 30), ("2027-11-01", 30)])
def test_dagen_er_klemt_i_begge_ender(dato, dag):
    assert sesongdag(dato) == sesongdag(dt.date.fromisoformat(dato)) == dag


def test_formelen():
    for p in (0, .01, .2195, .5382, .9, .95, 1):
        for dato, dag in (("2026-11-10", 30), ("2026-12-31", 60), ("2027-02-09", 100), ("2027-07-10", 212)):
            assert sesongledd([p], [dato], MODELL)[0] == pytest.approx(fasit(p, dag), abs=1e-12)
    assert normal_for("2026-12-31", MODELL) == pytest.approx(fasit(MODELL["normal"], 60)) and isinstance(normal_for("2026-12-31", MODELL), float)


def test_aldri_over_95_og_nan_er_nan():
    score = np.array([[0, 30, 60, 100, np.nan]] * 2)
    for dato in ("2026-12-01", "2027-02-15", "2027-06-01"):
        q = sjanse_av(score, [dato] * 5, MODELL)
        assert q.shape == (2, 5) and np.isnan(q[:, 4]).all() and q[:, :4].min() >= 0 and q[:, :4].max() <= .95
        assert (np.diff(q[:, :4]) > 0).all()                                               # better snow is still better
    assert sjanse_av([100], ["2027-06-01"], MODELL)[0] == .95


def test_hver_dag_har_sin_egen_dato_og_datoen_kan_ikke_glemmes():
    q = sjanse_av([50, 50], ["2026-12-31", "2027-04-15"], MODELL)
    assert q[0] == sjanse_av([50], ["2026-12-31"], MODELL)[0] < q[1] == sjanse_av([50], ["2027-04-15"], MODELL)[0]
    for datoer in (["2026-12-31"], [], ["2026-12-31"] * 3):
        with pytest.raises(ValueError, match="dates"):
            sjanse_av([50, 50], datoer, MODELL)
    rad = {"rr": [0] * 30, "tm": [-8] * 30, "sd": [150] * 30, "vind": [1] * 30, "z_celle": 1000, "z": 1000}
    with pytest.raises(KeyError, match="dato"):
        sjanse_raa([rad], MODELL)
    assert sjanse_raa([rad | {"dato": "2026-12-31"}], MODELL)[0] < sjanse_raa([rad | {"dato": "2027-04-15"}], MODELL)[0]


def test_tilpasningen_er_vanlig_logistisk_regresjon():
    for vinter in ("2024-11-01", "2025-11-01"):
        rader = treningsrader(HISTORIKK, (vinter,))
        m = tilpass(rader)
        p = np.clip(kalibrer(poeng_rader(rader, m), m), .02, .98)
        ok = np.isfinite(p)
        x = np.c_[np.log(p / (1 - p)), [(sesongdag(r["dato"]) - 100) / 50 for r in rader]][ok]
        lr = LogisticRegression(C=1e10, tol=1e-10, max_iter=10_000).fit(x, np.array([r["ski"] >= BRA for r in rader])[ok])
        assert [m["sesong"][k] for k in "mkd"] == pytest.approx([lr.intercept_[0], *lr.coef_[0]], abs=1e-3)
        assert m["sesong"]["k"] > 0


def test_likt_vaer_gir_mer_i_april_enn_i_desember():
    (des, s1), (apr, s2) = sted("2026-12-10"), sted("2027-04-10")
    assert s1 == s2                                                                         # the snow is the same, only the chance differs
    assert all(a["sjanse"] > d["sjanse"] + 5 for d, a in zip(des["dager"], apr["dager"]))


@pytest.mark.parametrize("i_dag", ["2026-11-12", "2026-12-31", "2027-02-26", "2027-04-10", "2027-05-28"])
def test_sted_og_celle_sier_det_samme_hele_vinteren(i_dag):
    d, x = dager(i_dag), inn(i_dag, (T - 1, T, T + 3))
    celle = {"datoer": x["datoer"], "z_celle": np.array([1000.0]), "z": np.array([1000.0]), **{f: np.array([x[f]]) for f in FELT},
             "temp_ski": np.array([x["dagvaer"]["temp"]]),
             "spredning": {k: np.array([v]) if k in ("t850", "ws850") else np.array([v])[..., None] for k, v in x["spredning"].items()}}
    prognose, score = sted(i_dag, (T - 1, T, T + 3))
    vist = [dag["sjanse"] for dag in prognose["dager"]]
    assert lag_celler(celle, d, MODELL)["sjanse"][0].tolist() == vist
    assert vist[0] == pytest.approx(100 * fasit(float(kalibrer(score[0], MODELL)), sesongdag(d[0])), abs=1)


@pytest.mark.parametrize("i_dag", ["2026-12-31", "2027-02-26", "2027-04-10"])
def test_tre_like_steder_gir_omraadet_stedets_beste_dag(i_dag):
    prognose, score = sted(i_dag, (T + 2, T + 3), (T + 5, T + 6))
    rad = {"region": 3022, "navn": "X", "prognose": prognose, "score": score}
    o = lag_omrader([rad] * 3, MODELL)[0]
    assert o["besteDag"] == prognose["besteDag"] is not None and [x["sjanse"] for x in o["dager"]] == [x["sjanse"] for x in prognose["dager"]]


def test_sesongen_alene_lager_verken_trend_eller_beste_dag():
    """The same score nine days in a row rises a little with the date. That isn't news about the snow."""
    for i_dag in ("2026-11-28", "2027-01-20", "2027-04-10"):
        d = dager(i_dag)
        for score in (0, 20, 50, 80, 100):
            raa = sjanse_av([score] * 9, d, MODELL)
            assert 100 * np.ptp(raa) < 3 and beste_dag(raa, trekk(raa, np.arange(9), [ENIG] * 9, d, MODELL), [True] * 9, [ENIG] * 9, d, MODELL) is None
            dagene = [{"dato": x, "fare": FARE, "sjanse": int(s), "nysnoDag": 0.0, "vind": 3.0, "temp": -5.0, "vent": None, "sprik": "enig"}
                      for x, s in zip(d, trekk(raa, np.arange(9), np.zeros(9, dtype=int), d, MODELL))]
            o = lag_omrader([{"region": 1, "navn": "X", "prognose": {"dager": dagene}, "score": [score] * 9}] * 3, MODELL)[0]
            assert o["retning"] == "likt" and o["besteDag"] is None


def test_trekket_gaar_mot_dagens_egen_normal():
    d = ["2026-12-31", "2027-04-15"]
    des, apr = (100 * normal_for(x, MODELL) for x in d)
    vist = trekk([.7, .7], [8, 8], [MYE, MYE], d, MODELL)
    w = MODELL["antatt"]["w_dag"][8] * MODELL["antatt"]["w_sprik"]["mye"]
    assert vist.tolist() == [round(n + w * (70 - n)) for n in (des, apr)] and des < 50 < apr
