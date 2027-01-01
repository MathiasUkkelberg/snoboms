"""tilpass makes the shipped parameters, from the two whole winters and nothing else."""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest
from scipy.stats import spearmanr
from sklearn.isotonic import IsotonicRegression

from pipeline.modell import les_modell, sjanse_raa, tilpass
from pipeline.modell.tilpasning import OMRADER, STANDARD, isoton, parametersett, spearman, treningsrader

ROT = Path(__file__).parents[2]
HISTORIKK = ROT / "tests/fixtures/historikk/nve_history_obs.json.gz"


@pytest.fixture(scope="module")
def rader():
    return treningsrader(HISTORIKK, ("2024-11-01", "2025-11-01"))


@pytest.fixture(scope="module")
def modell(rader):
    return tilpass(rader)


def test_treningsrader_er_to_vintre_og_ikke_desember_2026(rader):
    assert len(rader) == 759 + 917 and max(r["dato"] for r in rader) < "2026-06-03"
    assert all(len(r["rr"]) <= 46 and 10 <= r["ski"] <= 50 for r in rader)


def test_params_json_er_det_tilpass_gir(modell):
    """Numbers, not text: another processor may differ in the last digit. `tilpass --sjekk` compares the file exactly."""
    levert = les_modell()
    assert levert.keys() == modell.keys() and levert["antatt"] == modell["antatt"]
    assert levert["params"] == pytest.approx(modell["params"], abs=2e-4) and levert["normal"] == pytest.approx(modell["normal"])
    assert levert["sesong"].keys() == {"m", "k", "d"} and levert["sesong"] == pytest.approx(modell["sesong"], abs=5e-3)
    x = np.linspace(0, 100, 1001)
    avvik = np.abs(np.interp(x, **{"xp": levert["kal"]["x"], "fp": levert["kal"]["y"]}) - np.interp(x, modell["kal"]["x"], modell["kal"]["y"]))
    assert avvik.max() < 0.02


def test_versjon_folger_innholdet(tmp_path):
    m = les_modell()
    assert m["versjon"].startswith("1-") and len(m["versjon"]) == 10
    m["params"]["wind_k"] += 0.01
    (tmp_path / "p.json").write_text(json.dumps(m))
    with pytest.raises(ValueError, match="versjon"):
        les_modell(tmp_path / "p.json")


def test_parametersettene_er_prototypens():
    sett = parametersett()
    assert len(sett) == 161 and sett[0] == STANDARD
    assert all(lo <= s[k] <= hi for s in sett[1:] for k, (lo, hi) in OMRADER.items())
    assert sett[1]["settle"] == pytest.approx(0.8530467, abs=1e-6)     # first draw of Random(4), computed once


def test_kalibreringen_stiger_og_stopper_paa_95(modell):
    assert (np.diff(modell["kal"]["y"]) >= 0).all() and (np.diff(modell["kal"]["x"]) > 0).all()
    assert max(modell["kal"]["y"]) == 0.95 and min(modell["kal"]["y"]) >= 0


def test_radene_kan_komme_i_annen_rekkefolge(rader, modell):
    assert tilpass(rader[::-1]) == modell


def test_sjanse_raa(rader, modell):
    q = sjanse_raa(rader, modell)
    assert q.shape == (1676,) and q.min() >= 0 and q.max() <= 0.95
    r = rader[0]
    hull = {**r, "tm": [None if i == len(r["tm"]) - 3 else x for i, x in enumerate(r["tm"])]}
    kort = {**r, **{k: r[k][-20:] for k in ("rr", "tm", "sd", "vind")}}   # 19 days before the observation day
    ut = sjanse_raa([hull, kort, r], modell)
    assert np.isnan(ut[:2]).all() and ut[2] == q[0]
    assert len(sjanse_raa([], modell)) == 0


def test_for_faa_rader_stopper(rader):
    for faa in ([], rader[:20], [{**r, "ski": None} for r in rader]):
        with pytest.raises(ValueError, match="50 usable rows"):
            tilpass(faa)


def test_egen_statistikk_er_lik_scipy_og_sklearn():
    rng = np.random.default_rng(0)
    a, b = rng.integers(0, 40, 500) / 2.0, rng.integers(0, 6, 500)
    assert spearman(a, b) == pytest.approx(spearmanr(a, b)[0])
    y = (rng.random(500) < a / 25).astype(float)
    x = np.linspace(-1, 21, 500)
    assert np.interp(x, *isoton(a, y)) == pytest.approx(IsotonicRegression(out_of_bounds="clip").fit(a, y).predict(x))


def test_pakken_trenger_bare_numpy():
    """scipy and scikit-learn aren't installed where the pipeline runs."""
    kode = "import sys; sys.modules.update(scipy=None, sklearn=None); import pipeline.modell as m; assert callable(m.tilpass); m.les_modell()"
    subprocess.run([sys.executable, "-c", kode], cwd=ROT, check=True)
