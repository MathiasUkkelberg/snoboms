"""The real hits: what was shown against what was said. Small invented archives with answers worked out by hand, and no network."""
import json
import re

import pytest

from pipeline.fasit import treff as t

KJORT, MODELL = "2027-02-20T15:45:00Z", json.loads(t.BAKPROVE.read_text(encoding="utf-8"))["modell"]
DAGER = ["2027-02-10", "2027-02-11", "2027-02-12"]
STEDER = [{"id": "a", "navn": "Afjellet", "status": "godkjent", "lat": 62.5, "lon": 9.0}, {"id": "b", "navn": "Bfjellet", "status": "avvist", "lat": 62.5, "lon": 9.001}]


@pytest.fixture(autouse=True)
def steder(tmp_path, monkeypatch):
    fil = tmp_path / "steder.json"
    fil.write_text(json.dumps(STEDER), encoding="utf-8")
    monkeypatch.setattr(t, "STEDER", fil)


def dag(dager, sjanse, modell=MODELL, hoyde=1000, sno=None):
    def sted(x):
        return {"hoyde": hoyde, "sjanse": x, "losSno": sno or [10.0] * len(dager)}
    return {"dag": {"modell": modell, "dager": dager, "steder": {"a": sted(sjanse), "b": sted([1] * len(dager))}}, "celler": None}


def vurdering(nr, fore, tid="2027-02-10T11:00:00Z", **mer):
    return {"id": nr, "tid": tid, "lat": 62.5, "lon": 9.0005, "hoyde": 1100, "region": 3022, "fore": fore, "overflate": None, "nysno24": None,
            "snodybde": None, "lenke": f"https://www.regobs.no/Registration/{nr}"} | mer


def kjor(arkiv, vurderinger):
    return t.treff(KJORT, {"versjon": MODELL}, arkiv, vurderinger)


def test_uten_arkiv_eller_vurderinger_er_det_bare_tilbakeblikket():
    for a, v in ((None, None), ({DAGER[0]: dag(DAGER, [80, 80, 80])}, None), (None, [vurdering(1, 5)])):
        fil = kjor(a, v)
        assert fil["varsler"] == [] and fil["bom"] == [] and fil["bakprove"]


def test_49_gir_ikke_tall_og_50_gir():
    a = {DAGER[0]: dag(DAGER, [80, 40, 50])}
    v = [vurdering(i, 3 if i < 30 else 2) for i in range(49)]
    assert kjor(a, v)["varsler"] == [{"dagerFrem": 0, "n": 49, "andelRett": None, "losSnoAvvikCm": None, "losSnoDager": 0}]
    assert kjor(a, [*v, v[0], vurdering(99, 1)])["varsler"][0] | {"n": 50, "andelRett": 60.0} == kjor(a, [*v, v[0], vurdering(99, 1)])["varsler"][0]


def test_oslodato_og_en_gang_per_dag_fram():
    a = {DAGER[0]: dag(DAGER, [10, 20, 30]), DAGER[1]: dag(DAGER[1:], [70, 90])}
    par = t.sammenlign(a, [vurdering(1, 1, "2027-02-10T23:30:00Z")])           # 00:30 on the 11th in Oslo
    assert [(p["dato"], p["varslet"], p["frem"], p["sagt"]) for p in par] == [("2027-02-11", DAGER[0], 1, 20), ("2027-02-11", DAGER[1], 0, 70)]
    assert [b["varsletDato"] for b in t.bommer(par)] == [DAGER[1]]


def test_avstand_hoyde_og_bare_godkjente_steder():
    a = {DAGER[0]: dag(DAGER, [80, 80, 80])}
    assert t.sammenlign(a, [vurdering(1, 1)])[0]["sted"] == "Afjellet"          # Bfjellet is as near, but was never shown
    for feil in ({"hoyde": 1251}, {"hoyde": 749}, {"hoyde": None}, {"lat": 62.5185}, {"tid": "2027-02-15T11:00:00Z"}):
        assert t.sammenlign(a, [vurdering(1, 1, **feil)]) == [], feil
    assert t.sammenlign({DAGER[0]: dag(DAGER, [None, 80, 80])}, [vurdering(1, 1)]) == []


def test_ellers_cellen_vurderingen_ligger_i():
    from pyproj import Transformer
    indeks = t.les_indeks("7cc58438")
    gts, (i, hoyde) = list(indeks.items())[17]
    lon, lat = Transformer.from_crs(25833, 4326, always_xy=True).transform(gts % 1195 * 1000 - 74500, 7999500 - gts // 1195 * 1000)
    b = bytearray([127] * 1200)
    b[400 + i], b[800 + i] = 128 + 83, 0
    a = {DAGER[0]: dag(DAGER, [5, 5, 5]) | {"celler": ("7cc58438", bytes(b))}}
    v = vurdering(7, 2, "2027-02-11T10:00:00Z", lat=lat, lon=lon, hoyde=hoyde + 200)
    par = t.sammenlign(a, [v])
    assert [(p["frem"], p["sagt"], p["sted"]) for p in par] == [(1, 83, None)]    # the rule 5 bit is not part of the chance
    assert t.bommer(par)[0]["sted"] == "Trollheimen"
    assert t.sammenlign(a, [v | {"tid": "2027-02-10T10:00:00Z"}]) == []           # 127 = missing
    assert t.sammenlign(a, [v | {"hoyde": hoyde + 251}]) == []
    assert t.sammenlign({DAGER[0]: a[DAGER[0]] | {"celler": ("7cc58438", bytes(b[:-3]))}}, [v]) == []
    assert t.sammenlign({DAGER[0]: a[DAGER[0]] | {"celler": ("finnesikke", bytes(b))}}, [v]) == []


def test_bommer_er_klare_nyeste_forst_og_uten_navn():
    a = {DAGER[0]: dag(DAGER, [65, 35, 64])}
    v = [vurdering(1, 2), vurdering(2, 3), vurdering(3, 4, "2027-02-11T09:00:00Z"), vurdering(4, 3, "2027-02-11T09:00:00Z"), vurdering(5, 1, "2027-02-12T09:00:00Z")]
    bom = kjor(a, v)["bom"]
    assert [(b["dato"], b["varsletDato"], b["sagt"], b["fore"]) for b in bom] == [("2027-02-11", DAGER[0], 35, 4), (DAGER[0], DAGER[0], 65, 2)]
    assert set(bom[0]) == {"dato", "varsletDato", "sted", "sagt", "fore", "forklaring", "lenke"}
    assert len(kjor(a, [vurdering(i, 1) for i in range(30)])["bom"]) == 10


def test_los_sno_mot_dagens_egen_fil_og_sju_dager():
    alle = [f"2027-02-{d:02d}" for d in range(1, 12)]
    a = {d: dag(alle[i:i + 2], [50, 50], sno=[10.0, 13.0]) for i, d in enumerate(alle[:8])}
    assert kjor(a, [])["varsler"] == [{"dagerFrem": 1, "n": 0, "andelRett": None, "losSnoAvvikCm": 3.0, "losSnoDager": 7}]
    a.pop(alle[7])
    assert kjor(a, [])["varsler"][0] | {"losSnoAvvikCm": None, "losSnoDager": 6} == kjor(a, [])["varsler"][0]


def test_tekstene_faar_tall_forst_ved_50_og_teller_bare_den_nye_modellen():
    def tekst(modell, antall):
        fil = kjor({DAGER[0]: dag(DAGER, [80, 40, 50], modell)}, [vurdering(i, 3 if i % 2 else 2, f"2027-02-1{i % 2}T11:00:00Z") for i in range(antall)])
        return {p["id"]: p for p in fil["pastander"]}
    lite, gammel, ny = tekst(MODELL, 98), tekst("1-gammel", 100), tekst(MODELL, 100)
    assert "ikke testet ennå" in lite["varsler-fram"]["tekst"]["nb"] and "1 dag før, traff 0 av 100 ganger (50 " in ny["varsler-fram"]["tekst"]["nb"]
    for fil in (gammel, ny):       # both show a day 0 hit rate, so the label says "Ikke avgjort"
        assert "ikke testet" not in fil["denne-vinteren"]["tekst"]["nb"] and "not been tested" not in fil["denne-vinteren"]["tekst"]["en"]
    assert "for få nye" in gammel["denne-vinteren"]["tekst"]["nb"] and "ikke konkludert" in ny["denne-vinteren"]["tekst"]["nb"]
    assert "ikke testet" not in ny["varsler-fram"]["tekst"]["nb"] and "sagt 80 % i snitt, og 0 % av 50 " in ny["denne-vinteren"]["tekst"]["nb"]
    for p in ny.values():
        nb, en = p["tekst"]["nb"], p["tekst"]["en"]
        assert re.findall(r"\d+", nb) == re.findall(r"\d+", en) and p["dom"] in ("bevist", "ikke-stottet", "ikke-testet"), p["id"]
