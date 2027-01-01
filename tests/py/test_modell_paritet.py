"""The rewrite against the frozen prototype: 95 places × 9 days, with the prototype's own parameters and calibration.

The score, and the chance BEFORE the season term: the prototype has no season term (ops/specs/phase-3.md, WP1)."""
import datetime as dt
import gzip
import json
from pathlib import Path

import numpy as np
import pytest

from pipeline.modell import poeng, tilstand
from pipeline.modell.tilpasning import kalibrer

FX = Path(__file__).parents[1] / "fixtures/prototype"


@pytest.fixture(scope="module")
def par():
    """→ (our numbers, the prototype's), both {field: (95, 9)}."""
    inn = json.loads(gzip.open(FX / "model_inputs.json.gz").read())
    fasit = {(r["navn"], r["omrade"]): r for r in json.loads((FX / "ranking.json").read_text())}   # Skarven and Ruten occur twice
    p, c = (json.loads((FX / f).read_text()) for f in ("params.json", "calib.json"))
    s = inn["spots"]
    assert len(s) == len(fasit) == 95
    i = (dt.date(2026, 12, 31) - dt.date.fromisoformat(inn["start"])).days
    t = tilstand(*([x[k] for x in s] for k in ("rr", "tm", "sd", "wind", "z_cell", "z")), p)
    score = poeng(t, p)
    vaart = {"score": score, "p": kalibrer(score, {"kal": {"x": c["x"], "y": c["p_bra"]}}), "pool": t["los"], "base": t["sale"], "t": t["temp"]}
    vaart = {k: v[:, i:i + 9] for k, v in vaart.items()}
    deres = {k: np.array([np.resize(fasit[x["navn"], x["omrade"]][k], 9) for x in s], dtype=float) for k in vaart}
    return vaart, deres


def test_score_innen_2_poeng(par):
    avvik = np.abs(par[0]["score"] - par[1]["score"])
    print(f"score: max {avvik.max():.3f}, median {np.median(avvik):.3f}")
    assert avvik.shape == (95, 9) and avvik.max() <= 2
    assert avvik.max() <= 0.051                              # what is left is the prototype's rounding to 0.1


def test_sjanse_innen_2_prosentpoeng(par):
    avvik = 100 * np.abs(par[0]["p"] - par[1]["p"])
    print(f"chance: max {avvik.max():.3f}, median {np.median(avvik):.3f}")
    assert avvik.shape == (95, 9) and avvik.max() <= 2
    assert avvik.max() <= 0.51


def test_tilstanden_bak_tallene_er_lik(par):
    assert np.abs(par[0]["pool"] - par[1]["pool"]).max() <= 0.501
    assert np.abs(par[0]["base"] - par[1]["base"])[:, 0].max() <= 0.501       # base and t are only given for the first day
    assert np.abs(par[0]["t"] - par[1]["t"])[:, 0].max() <= 0.051
