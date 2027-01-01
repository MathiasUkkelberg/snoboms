"""lag_celler against lag_sted: the map must say what the list says, for the same input. Every fixture place × 9 days, then random
weather with holes, rain, storms and thin snow, which the New Year fixtures don't have."""
import copy
import datetime as dt
import re
from pathlib import Path

import numpy as np
import pytest

from pipeline import kjor, modell
from pipeline.modell import grunner, lag_celler, lag_sted
from pipeline.modell.kjerne import hoyde

ROT = Path(__file__).resolve().parents[2]
MODELL = modell.les_modell()
SERIER = ("rr", "rrl", "tm", "sd", "nve_vind", "ec_vind", "ec_vind_maks")
SPREDNING = ("t850", "ws850", "tpg5", "tpg10")
I_DAG = dt.date(2026, 12, 31)
DATOER = [str(I_DAG + dt.timedelta(i)) for i in range(-45, 10)]
DAGER = DATOER[45:54]
T = 45
FARE = [{"status": "ikke-vurdert", "niva": None, "region": 3022, "publisert": None, "lenke": "x"}] * 9


def som_celler(steder, vindu=None):
    """[(sted, inn)] → the arrays lag_celler takes. vindu: the other precipitation window (n, days), for tpg5 and tpg10."""
    def stable(rader):
        return np.array([[np.nan if x is None else x for x in r] for r in rader], dtype=float)
    z_celle = np.array([np.nan if i["z_celle"] is None else i["z_celle"] for _, i in steder], dtype=float)
    spredning = {k: stable([i["spredning"][k] for _, i in steder]) for k in SPREDNING}
    for k in ("tpg5", "tpg10"):
        spredning[k] = np.stack([spredning[k], np.full_like(spredning[k], np.nan) if vindu is None else vindu], axis=-1)
    return {"datoer": steder[0][1]["datoer"], **{k: stable([i[k] for _, i in steder]) for k in SERIER}, "z_celle": z_celle,
            "z": hoyde(z_celle, np.array([s["topp"] for s, _ in steder], dtype=float)),
            "temp_ski": stable([i["dagvaer"]["temp"] for _, i in steder]), "spredning": spredning}


def fra_sted(steder, dager):
    """What the list says, in the cells' format."""
    ut = {"sjanse": [], "vent": [], "for_": [], "mot": []}
    for sted, inn in steder:
        rad = lag_sted(sted, inn, dager, FARE, MODELL)[0]["dager"]
        ut["sjanse"].append([-1 if d["sjanse"] is None else d["sjanse"] for d in rad])
        ut["vent"].append([d["vent"] is not None for d in rad])
        for felt, retning, liste in (("for_", "for", grunner.CELLE_FOR), ("mot", "mot", grunner.CELLE_MOT)):
            ut[felt].append([liste.index(next((g["kode"] for g in d["grunner"] if g["retning"] == retning and "modus" not in g), None)) for d in rad])
    return {k: np.array(v) for k, v in ut.items()}


def lik(a, b):
    for k in ("sjanse", "vent", "for_", "mot"):
        np.testing.assert_array_equal(a[k], b[k], err_msg=k)


@pytest.fixture(scope="module")
def opptak(tmp_path_factory):
    """(steder, dager): exactly what the pipeline gives lag_sted for every place in the recording."""
    steder, dager_sett = [], []

    def spion(sted, inn, dager, fare, m):
        steder.append((sted, copy.deepcopy(inn)))
        dager_sett.append(list(dager))
        return lag_sted(sted, inn, dager, fare, m)
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(modell, "lag_sted", spion)
        ut = tmp_path_factory.mktemp("celler") / "data"
        assert kjor.main(["--ut", str(ut), "--opptak", str(ROT / "tests/fixtures/pipeline"), "--na", "2026-12-31T15:45:00Z"]) == 0
    return steder, dager_sett[0]


def test_alle_steder_i_opptaket(opptak):
    steder, dager = opptak
    celler, liste = lag_celler(som_celler(steder), dager, MODELL), fra_sted(steder, dager)
    lik(celler, liste)
    assert len(steder) > 50 and liste["vent"].any() and (liste["sjanse"] >= 0).any() and len(set(liste["for_"].flat)) > 2


def tilfeldige(n, seed=3):
    rng, ut = np.random.default_rng(seed), []
    for _ in range(n):
        inn = {"rr": rng.gamma(.4, 14, 55), "rrl": rng.gamma(.05, 5, 55), "tm": rng.normal(rng.uniform(-10, 1), 4, 55),
               "sd": np.clip(rng.uniform(0, 160) + np.cumsum(rng.normal(0, 5, 55)), 0, None), "nve_vind": rng.gamma(2, 1.5, 55),
               "ec_vind": rng.gamma(3, 2, 55), "ec_vind_maks": rng.gamma(3, 3, 55)}
        for v in inn.values():
            if rng.random() < .15:
                v[rng.integers(55)] = np.nan
        if rng.random() < .1:
            inn[("rr", "tm", "sd")[rng.integers(3)]][54] = np.nan                       # NVE's label D+9 is not there yet
        spredning = {"t850": rng.gamma(2, .6, 9), "ws850": rng.gamma(2, .8, 9), "tpg5": rng.uniform(0, 40, 9), "tpg10": rng.uniform(0, 20, 9)}
        if rng.random() < .3:
            spredning[SPREDNING[rng.integers(4)]][rng.integers(9)] = np.nan
        z = rng.uniform(300, 1500)
        temp = rng.normal(-6, 4, 9)
        temp[rng.integers(9)] = np.nan
        ut.append(({"type": "tur", "topp": z + rng.uniform(-200, 600)}, {**inn, "datoer": DATOER, "z_celle": z, "dagvaer": {"temp": temp}, "spredning": spredning}))
    return ut


def test_tilfeldig_vaer_med_hull():
    steder = tilfeldige(400)
    celler, liste = lag_celler(som_celler(steder), DAGER, MODELL), fra_sted(steder, DAGER)
    lik(celler, liste)
    mangler = celler["sjanse"] < 0
    assert 100 < mangler.sum() < mangler.size / 2
    sett = {liste[i] for felt, liste in (("for_", grunner.CELLE_FOR), ("mot", grunner.CELLE_MOT)) for i in celler[felt].flat}
    assert sett >= {None, *grunner.KODER} - {"SKARE", "KALDT_TORT"}
    # Crust: not in this sample, normally tied with the thaw or rain that made it, which comes first. Cold and dry: always behind NYSNO or LOSSNO
    assert not celler["for_"][mangler].any() and not celler["mot"][mangler].any()         # nothing to explain
    assert (celler["vent"] & mangler).any()                                               # but rule 5 still speaks
    assert celler["sjanse"].max() <= 95 and (celler["sjanse"][~mangler] >= 0).all()


def test_format_og_blokker():
    inn = som_celler(tilfeldige(50))
    hel = lag_celler(inn, DAGER, MODELL)
    assert {k: v.dtype.name for k, v in hel.items()} == {"sjanse": "int16", "vent": "bool", "for_": "uint8", "mot": "uint8"}
    assert {v.shape for v in hel.values()} == {(50, 9)}
    for blokk in (1, 7, 50):
        lik(lag_celler(inn, DAGER, MODELL, blokk), hel)
    assert lag_celler({**inn, **{k: v[:0] for k, v in inn.items() if k not in ("datoer", "spredning")}, "spredning": None}, DAGER, MODELL)["sjanse"].shape == (0, 9)


def test_z_brukes_som_den_er():
    """The height of the skiable slopes, not a third of the way to the summit: a place whose own height is z gives the same."""
    steder = tilfeldige(40)
    inn = som_celler(steder)
    inn["z"] = inn["z_celle"] + 250
    like = [({**s, "topp": i["z_celle"] + 250 / .35}, i) for s, i in steder]
    lik(lag_celler(inn, DAGER, MODELL), fra_sted(like, DAGER))


def rolig(**endret):
    """One cell: 12 mm on each of the last three days, cold, calm, deep, forecasts agree."""
    inn = {"datoer": DATOER, "z_celle": np.array([1000.0]), "z": np.array([1000.0]), **{k: np.zeros((1, 55)) for k in SERIER},
           "temp_ski": np.full((1, 9), -7.0), "spredning": {k: np.zeros((1, 9)) for k in ("t850", "ws850")} | {k: np.zeros((1, 9, 2)) for k in ("tpg5", "tpg10")}}
    inn["tm"] -= 8
    inn["sd"] += 150
    inn["rr"][0, T - 2:T + 1] = 12
    for felt, verdier in endret.items():
        for i, v in verdier.items():
            inn[felt][0, i] = v
    return inn


def test_manglende_data_gir_minus_1_og_aldri_et_tall():
    god = lag_celler(rolig(), DAGER, MODELL)
    assert god["sjanse"][0, 0] >= 75 and grunner.CELLE_FOR[god["for_"][0, 0]] == "NYSNO" and not god["vent"].any()
    r = lag_celler(rolig(sd={T + 4: np.nan}), DAGER, MODELL)
    assert (r["sjanse"][0, :3] >= 0).all() and (r["sjanse"][0, 3:] == -1).all()           # day 3 needs label D+1
    r = lag_celler(rolig(rr={T - 5: np.nan, T + 2: 45}), DAGER, MODELL)
    assert (r["sjanse"] == -1).all() and r["vent"][0].tolist() == [False, True, True] + [False] * 6
    tom = lag_celler({"datoer": DATOER, "z": np.zeros(3)}, DAGER, MODELL)
    assert (tom["sjanse"] == -1).all() and not tom["vent"].any() and not tom["mot"].any()


def test_ett_kjent_nedboersvindu_er_nok():
    """Today one of the two windows often began before the ECMWF run. That must not make every later day unknown."""
    inn = rolig()
    inn["spredning"]["tpg5"][0, 0, 0] = np.nan
    lik(lag_celler(inn, DAGER, MODELL), lag_celler(rolig(), DAGER, MODELL))
    inn["spredning"]["tpg5"][0, 0, 1] = np.nan                                            # none known: pulled like "mye", without the reason
    r, vill = lag_celler(inn, DAGER, MODELL), rolig()
    vill["spredning"]["t850"][:] = 9
    v = lag_celler(vill, DAGER, MODELL)
    np.testing.assert_array_equal(r["sjanse"], v["sjanse"])
    assert "SPRIK" not in [grunner.CELLE_MOT[i] for i in r["mot"][0]] and "SPRIK" in [grunner.CELLE_MOT[i] for i in v["mot"][0]]


def test_feil_form_stopper():
    inn = som_celler(tilfeldige(5))
    for navn, v in (("rr", inn["rr"][:, :54]), ("tm", inn["tm"][:4]), ("temp_ski", inn["temp_ski"][:, :8]), ("spredning", {"t850": np.zeros((4, 9))})):
        with pytest.raises(ValueError):
            lag_celler({**inn, navn: v}, DAGER, MODELL)
    with pytest.raises(ValueError, match="consecutive"):
        lag_celler({**inn, "datoer": DATOER[:10] + DATOER[9:-1]}, DAGER, MODELL)


def test_tallene_er_kontraktens():
    ts = (ROT / "web/src/contracts.ts").read_text(encoding="utf-8")
    for navn in ("CELLE_FOR", "CELLE_MOT"):
        liste = re.search(rf"export const {navn}:.*?=\s*\[(.*?)\];", ts, re.S).group(1)
        assert tuple(re.findall(r"null|[A-Z_]+", liste)) == ("null", *getattr(grunner, navn)[1:])
    assert set(grunner.CELLE_FOR[1:] + grunner.CELLE_MOT[1:]) == set(grunner.KODER)
