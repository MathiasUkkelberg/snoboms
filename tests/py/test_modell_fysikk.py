"""Does the model behave like snow? Same tests with the shipped parameters and the prototype's."""
import json
from pathlib import Path

import numpy as np
import pytest

from pipeline.modell import hoyde, les_modell, poeng, tilstand, vindserie

PROTO = json.loads((Path(__file__).parents[1] / "fixtures/prototype/params.json").read_text())
SETT = {"levert": les_modell()["params"], "prototype": PROTO}


@pytest.fixture(params=SETT, ids=str)
def p(request):
    return SETT[request.param]


def vaer(dager=30, rr=0.0, tm=-8.0, sd=150.0, vind=1.0, **endret):
    """A calm, cold, dry month on a deep base. endret: rr={day: value}, … on top."""
    ut = {}
    for navn, verdi in (("rr", rr), ("tm", tm), ("sd", sd), ("vind", vind)):
        ut[navn] = np.full(dager, float(verdi))
    for navn, dagverdier in endret.items():
        for dag, verdi in dagverdier.items():
            ut[navn.removeprefix("d_")][dag] = verdi
    return ut


def kjor(v, p, z_celle=1000, z=1000):
    t = tilstand(v["rr"], v["tm"], v["sd"], v["vind"], z_celle, z, p)
    return {k: x[0] for k, x in t.items()}, poeng(t, p)[0]


SNO = {26: 15, 27: 15, 28: 15}                                      # mm: a good dump just before the last day


def test_kald_nysno_gir_bra_fore(p):
    t, s = kjor(vaer(d_rr=SNO), p)
    assert t["los"][-1] > 25 and s[-1] > 80
    assert s[-1] > s[20] + 60


def test_regn_odelegger_los_sno(p):
    for_, uten = kjor(vaer(d_rr=SNO), p)
    t, s = kjor(vaer(d_rr={**SNO, 29: 15}, d_tm={29: 4}), p)
    assert t["regn"][-1] == 15 and t["nysno"][-1] == 0
    assert t["los"][-1] < 0.1 * for_["los"][-1] and s[-1] < 0.2 * uten[-1]


def test_toe_saa_frost_gir_skare(p):
    t, s = kjor(vaer(d_rr={20: 10}, d_tm={25: 3}), p)
    assert t["vat"][25] == 1 and t["skorpe"][25] < 0.1
    assert t["vat"][26] == 0 and t["skorpe"][26] > 0.9               # minus 8 the day after
    assert 0.5 < t["skorpe"][-1] < t["skorpe"][26]                   # fades slowly


def test_vaat_sno_uten_frost_blir_vaat_ikke_skare(p):
    t, _ = kjor(vaer(d_rr={20: 10}, d_tm={i: 2 for i in range(25, 30)}), p)
    assert t["vat"][-1] == 1 and t["skorpe"][-1] < 0.1


def test_40_cm_paa_skare_gaar_fint(p):
    skare = {25: 3}
    _, uten = kjor(vaer(d_tm=skare), p)
    tynn, s_tynn = kjor(vaer(d_tm=skare, d_rr={29: 4}), p)
    tykk, s_tykk = kjor(vaer(d_tm=skare, d_rr={29: 40}), p)
    assert tynn["nysno"][-1] < 6 and tykk["nysno"][-1] > 35
    assert s_tykk[-1] > 85 and s_tynn[-1] < 50 and uten[-1] < 5


def test_sterk_vind_river_bort_loessnoen(p):
    stille, s_stille = kjor(vaer(d_rr=SNO), p)
    blaast, s_blaast = kjor(vaer(d_rr=SNO, d_vind={29: 14}), p)
    assert blaast["los"][-1] < 0.35 * stille["los"][-1] and s_blaast[-1] < 0.6 * s_stille[-1]


def test_mer_vind_er_aldri_bedre(p):
    s = [kjor(vaer(d_rr=SNO, d_vind={29: w}), p)[1][-1] for w in range(0, 25)]
    assert all(b <= a + 1e-9 for a, b in zip(s, s[1:]))


def test_tynn_saale_holder_poengene_nede(p):
    dyp, tynn, ingen = (kjor(vaer(sd=d, d_rr=SNO), p)[1][-1] for d in (150, 30, 10))
    assert ingen == pytest.approx(0.35 * dyp) and ingen < tynn < 0.7 * dyp


def test_kaldere_i_hoyden(p):
    """+1 °C and rain in the cell is snow 1000 m higher."""
    lavt, _ = kjor(vaer(d_rr={29: 10}, d_tm={29: 2}), p, 500, 500)
    hoyt, _ = kjor(vaer(d_rr={29: 10}, d_tm={29: 2}), p, 500, 1500)
    assert lavt["regn"][-1] == 10 and hoyt["regn"][-1] == 0 and hoyt["temp"][-1] == pytest.approx(-4)


def test_manglende_data_blir_aldri_et_tall(p):
    for navn in ("rr", "tm", "sd", "vind"):
        v = vaer(d_rr=SNO)
        v[navn][28] = np.nan
        t, s = kjor(v, p)
        assert np.isfinite(s[:28]).all() and np.isnan(s[28:]).all(), navn
        assert all(np.isnan(x[28:]).all() for x in t.values()), navn
    assert np.isnan(tilstand([[None] * 5], [[-5] * 5], [[100] * 5], [[1] * 5], 1000, 1000, p)["los"]).all()
    assert np.isnan(tilstand([[1] * 5], [[-5] * 5], [[100] * 5], [[1] * 5], None, 1000, p)["los"]).all()


def test_serie_kan_starte_sent(p):
    v = vaer(d_rr=SNO)
    kort = {k: np.concatenate([np.full(10, np.nan), x]) for k, x in v.items()}
    assert kjor(kort, p)[1][10:] == pytest.approx(kjor(v, p)[1]) and np.isnan(kjor(kort, p)[1][:10]).all()


def test_alt_mulig_vaer_gir_0_til_100(p):
    rng = np.random.default_rng(1)
    n = 500
    v = [rng.gamma(.5, 15, (n, 50)), rng.normal(-4, 9, (n, 50)), rng.uniform(0, 400, (n, 50)), rng.gamma(2, 4, (n, 50))]
    t = tilstand(*v, rng.uniform(100, 1800, n), rng.uniform(100, 2400, n), p)
    s = poeng(t, p)
    assert np.isfinite(s).all() and s.min() >= 0 and s.max() <= 100
    assert t["los"].min() >= 0 and 0 <= t["skorpe"].min() and t["skorpe"].max() <= 1
    en = tilstand(*(x[7] for x in v), 900, 1100, p)                   # one place alone = the same place among many
    mange = tilstand(*v, np.full(n, 900), np.full(n, 1100), p)
    assert all(np.array_equal(en[k][0], mange[k][7]) for k in en)


def test_hoyde():
    assert hoyde(1000, 2000) == 1350 and hoyde(1500, 1400) == 1400 and hoyde(float("nan"), 1400) == 1400
    assert list(hoyde([1000, 1500], [2000, 1400])) == [1350, 1400]


def test_vindserie():
    nan = np.nan
    ut = vindserie([[2, 4, 3, nan, nan, nan]], [[5, 10, 6, 20, nan, 10]])[0]
    k = 3 / 7
    assert ut[:3].tolist() == [2, 4, 3] and ut[3] == pytest.approx(k * 20) and np.isnan(ut[4]) and ut[5] == pytest.approx(k * 10)
    assert vindserie([[2, 4, nan]], [[5, 10, 8]])[0, 2] == pytest.approx(0.25 * 8)          # fewer than three common days
    assert vindserie([[9, 9, 9, nan]], [[9, 9, 9, 10]])[0, 3] == pytest.approx(6)           # at most 0.6
    assert vindserie([[0, 0, 0, nan]], [[9, 9, 9, 10]])[0, 3] == pytest.approx(1)           # at least 0.1
    assert vindserie([[1, 1, 1, nan]], [[.2, .2, .2, 10]])[0, 3] == pytest.approx(6)        # calm ECMWF doesn't blow k up
