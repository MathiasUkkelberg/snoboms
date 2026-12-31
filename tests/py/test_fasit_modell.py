"""check:modell must see only the training winter, and must fail when the model is worthless."""
import copy
import random

import numpy as np
import pytest

from pipeline.fasit import check_modell as c
from pipeline.fasit.treff import treff
from pipeline.modell import les_modell


@pytest.fixture(scope="module")
def h():
    return c.les_historikk()


@pytest.fixture(scope="module")
def fold(h):
    """Fitted on 2024/25, tested on 2025/26: (model, test rows, share of good ratings in the training winter)."""
    klima = float(np.mean([r["ski"] >= c.BRA for r in c.lag_rader(h, c.V1)]))
    return c.tilpass_paa(h, (c.V1,)), c.lag_rader(h, c.V2), klima


def feilet(m):
    return {hva for hva, ok, _ in c.dom(m) if not ok}


def odelagt(h, sesong):
    """The history with other weather AND other ratings in one season."""
    ny = {**h, "themes": {**h["themes"], sesong: copy.deepcopy(h["themes"][sesong])}}
    for tema in ny["themes"][sesong].values():
        for celle in tema.values():
            celle[1] = [None if v is None else v * 0.5 + 3 for v in celle[1]]
    slutt = dict(h["seasons"])[sesong]
    ny["observations"] = [{**o, "ski": 60 - o["ski"]} if o["ski"] and sesong <= o["t"][:10] <= slutt else o for o in h["observations"]]
    return ny


def test_modellen_ser_bare_treningsvinteren(h, fold):
    andre = odelagt(odelagt(h, c.V2), c.V3)
    assert c.lag_rader(andre, c.V2) != c.lag_rader(h, c.V2)
    assert c.tilpass_paa(andre, (c.V1,)) == fold[0]
    assert c.tilpass_paa(odelagt(h, c.V1), (c.V1,)) != fold[0]        # and the test above could have failed


def test_radene(h):
    antall = {s: c.lag_rader(h, s) for s in (c.V1, c.V2, c.V3)}
    assert [len(r) for r in antall.values()] == [759, 917, 134]
    for start, rader in antall.items():
        assert all(start <= r["inn"]["dato"] <= dict(h["seasons"])[start] and "ski" not in r["inn"] for r in rader)
        assert all(1 <= len(r["inn"]["rr"]) <= 46 for r in rader)


def test_siste_vaerdag_er_observasjonsdagen(h):
    """Label D is the 24 h ending 06 UTC on D. One day too many would let the model see the weather after the trip."""
    o = next(o for o in h["observations"] if o["ski"] and o["t"][:10] == "2025-02-15")
    rad = next(r for r in c.lag_rader(h, c.V1) if r["inn"]["dato"] == "2025-02-15" and r["inn"]["z"] == o["z"] and r["ski"] == o["ski"])
    serie = h["themes"][c.V1]["tm"][str(o["cell"])][1]
    assert rad["inn"]["tm"][-1] == serie[106] and len(rad["inn"]["tm"]) == 46       # 1 November + 106 days


def test_den_ekte_modellen_bestaar(fold):
    modell, rader, klima = fold
    assert feilet(c.maal(c.spaa(rader, modell), rader, klima)) == set()


def test_stokkede_vurderinger_feiler(h, fold):
    """Broken on purpose: the ratings are dealt out again at random, in training and test."""
    ski = [o["ski"] for o in h["observations"] if o["ski"]]
    random.Random(1).shuffle(ski)
    trekk = iter(ski)
    stokket = {**h, "observations": [{**o, "ski": next(trekk)} if o["ski"] else o for o in h["observations"]]}
    rader = c.lag_rader(stokket, c.V2)
    klima = float(np.mean([r["ski"] >= c.BRA for r in c.lag_rader(stokket, c.V1)]))
    m = c.maal(c.spaa(rader, c.tilpass_paa(stokket, (c.V1,))), rader, klima)
    assert abs(m["rho"]) < 0.1 and "rank correlation" in feilet(m)


def test_konstant_modell_feiler(fold):
    """Broken on purpose: the same chance everywhere. Its correlation is NaN, which must not slip through a comparison."""
    _, rader, klima = fold
    m = c.maal(np.full(len(rader), klima), rader, klima)
    assert np.isnan(m["rho"])
    assert {"rank correlation", "better than new snow last 3 days", "Brier better than climatology"} <= feilet(m)


def test_hver_grense_kan_feile_alene(fold):
    modell, rader, klima = fold
    q = c.spaa(rader, modell)
    assert {f.split()[0] for f in feilet(c.maal(np.clip(q - 0.12, 0, .95), rader, klima))} == {"calibration"}
    hull = q.copy()
    hull[:30] = np.nan                                        # 3 % of the rows
    m = c.maal(hull, rader, klima)
    assert m["tapt"] == 30 and m["n"] == len(rader) - 30 and "rows lost" in feilet(m)
    assert "rows lost" in feilet(c.maal(np.full(len(rader), np.nan), rader, klima))


def test_en_celle_uten_data_teller_som_tapt(h, fold):
    uten = {**h, "themes": {**h["themes"], c.V2: {t: dict(v) for t, v in h["themes"][c.V2].items()}}}
    celle = str(next(o["cell"] for o in h["observations"] if o["ski"] and o["t"][:10] == "2026-02-01"))
    for t in uten["themes"][c.V2].values():
        t.pop(celle, None)
    rader = c.lag_rader(uten, c.V2)
    m = c.maal(c.spaa(rader, fold[0]), rader, fold[2])
    assert len(rader) == 917 and m["tapt"] >= 1 and m["n"] + m["tapt"] == 917


def test_bins_og_smaa_grupper():
    rad = {"inn": {"dato": "2026-01-01"}, "ski": 40, "nysno72": 1.0}
    q = [0.25] * 60 + [0.95] * 49
    m = c.maal(q, [rad] * len(q), 0.5)
    assert [(b["fra"], b["n"]) for b in m["kal"]] == [(25, 60), (75, 49)]          # edges go up, 95 is included, empty bins are left out
    assert [b["faktisk"] for b in c.kontraktrad("a", "b", m)["kalibrering"]] == [100.0, None]
    assert not [d for d in c.dom(m) if d[0] == "calibration 75-95"]                # 49 ratings are not judged


def test_levert_modell_maa_vaere_tilpass_paa_begge_vintre(h):
    levert = les_modell()
    ny = c.tilpass_paa(h, (c.V1, c.V2))
    assert c.samme_modell(levert, ny) == []
    assert c.samme_modell({**levert, "params": {**levert["params"], "wind_k": 0.1}}, ny)
    assert c.samme_modell({**levert, "kal": {"x": [0, 100], "y": [0, .95]}}, ny)
    assert c.samme_modell({**levert, "normal": 0.6}, ny)


def test_ulikt_ser_endringer_som_betyr_noe():
    a = {"modell": "x", "n": 100, "rho": 0.5, "sagt": 50.0, "liste": [1, None]}
    assert c.ulikt(a, {**a, "n": 101, "rho": 0.505, "sagt": 50.8}) == []
    for endring in ({"modell": "y"}, {"n": 110}, {"rho": 0.52}, {"sagt": 52.0}, {"liste": [1]}, {"liste": [1, 0.0]}):
        assert c.ulikt(a, {**a, **endring})


def test_desembersetningen_er_avrundet_fra_raatallet(h):
    """59.494 is 59, not 60 by way of 59.5."""
    rader = c.lag_rader(h, c.V3)
    m = c.maal(c.spaa(rader, les_modell()), rader, 0.5)
    tekst = next(p["tekst"]["nb"] for p in treff("2026-12-31T15:45:00Z", les_modell())["pastander"] if p["id"] == "denne-vinteren")
    assert f"gitt {round(m['sagt'])} % " in tekst and f"bare {round(m['faktisk'])} % av {m['n']} " in tekst
