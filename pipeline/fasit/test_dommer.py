"""The verdict script: geometry with known answers, and rules that can both pass and fail. No network."""
import datetime as dt

import numpy as np
import pytest

from pipeline.fasit import check_modell as c
from pipeline.fasit import dommer as d
from pipeline.fasit import hent_met as m
from pipeline.fasit.hent_terreng import terreng
from pipeline.modell import les_modell


def test_porten_ser_sesongleddet():
    levert = les_modell()
    assert c.samme_modell(levert, levert) == []
    assert c.samme_modell({**levert, "sesong": {"m": -0.1, "k": 1.1, "d": 0.3}}, {**levert, "sesong": {"m": -0.1, "k": 1.1, "d": 0.5}})
    assert c.samme_modell({k: v for k, v in levert.items() if k != "sesong"}, {**levert, "sesong": {"m": 0.0, "k": 1.0, "d": 0.0}})
    assert c.samme_modell({**levert, "sesong": {"m": float("nan"), "k": 1.0, "d": 0.0}}, {**levert, "sesong": {"m": 0.0, "k": 1.0, "d": 0.0}})


def test_projeksjon_og_dreining_mot_pyproj():
    from pyproj import Proj
    p = Proj(proj="lcc", lat_0=63.3, lat_1=63.3, lat_2=63.3, lon_0=15, R=6371000)
    for lat, lon in ((61.1, 6.0), (62.5, 8.0), (66.2, 14.4), (63.0, 17.0)):
        x, y = m.grid_xy(lat, lon)
        assert np.allclose((x, y), p(lon, lat), atol=0.01)
        nord = np.subtract(p(lon, lat + 0.001), (x, y))         # a wind from the south, along the grid's axes
        ost, nordover = m.til_nord(*(nord / np.hypot(*nord)), lon)
        assert ost == pytest.approx(0, abs=1e-4) and nordover == pytest.approx(1, abs=1e-4)


def test_bilineaer_gir_planet_tilbake():
    x, y = m.X0 + 2500 * np.array([101.3, 130.9]), m.Y0 + 2500 * np.array([202.7, 240.1])
    rute = m.boks(x, y, 4)
    (a, b), (e, f) = rute
    yy, xx = np.meshgrid(np.arange(a, b + 1, 4), np.arange(e, f + 1, 4), indexing="ij")
    assert np.allclose(m.punkt(3.0 * xx + yy, rute, 4, x, y), 3 * np.array([101.3, 130.9]) + [202.7, 240.1])


def test_manglende_800_endrer_ikke_vinden_i_en_hoyde():
    u, z = np.array([[[20.0], [12.0], [5.0]]]), np.array([[[3000.0], [1450.0], [760.0]]])
    u4, z4 = (m.fyll_800(x, [700, 850, 925])[0, :, 0] for x in (u, z))
    assert len(u4) == 4 and z4[0] > z4[1] > z4[2]
    for h in (900, 1800, 2400):
        assert np.interp(h, z4[::-1], u4[::-1]) == pytest.approx(np.interp(h, z[0, ::-1, 0], u[0, ::-1, 0]))


def test_dods_avvises_naar_den_er_kuttet():
    hode = b"Dataset {\n    Float32 a[a = 2];\n    Float64 t[t = 1];\n} x;\n\nData:\n"
    kropp = b"\0\0\0\2" * 2 + np.array([1.5, 2], ">f4").tobytes() + b"\0\0\0\1" * 2 + np.array([7], ">f8").tobytes()
    ut = m.les_dods(hode + kropp)
    assert ut["a"].tolist() == [1.5, 2] and ut["t"].tolist() == [7]
    for feil in (hode + kropp[:-4], hode + kropp + b"\0", b"<html>"):
        with pytest.raises(ValueError):
            m.les_dods(feil)


def test_hengets_retning():
    rad, kol = np.mgrid[:81, :81]
    ost = terreng(1000 - 10.0 * kol, 25.0, 0.0, 0.0, 2025.0, 1012.0, 1012.0)       # falls towards the east
    assert ost["retning"] == 90 and ost["klarhet"] == 1 and ost["helning"] == pytest.approx(21.8, abs=0.1)
    assert terreng(1000 - 10.0 * rad, 25.0, 0.0, 0.0, 2025.0, 1012.0, 1012.0)["retning"] == 180
    topp = terreng(1000 - 10.0 * np.hypot(rad - 40, kol - 40), 25.0, 0.0, 0.0, 2025.0, 1012.0, 1012.0)
    assert topp["klarhet"] < 0.2


def test_le_er_dit_vinden_blaaser():
    vestavind = np.array([[10.0, 0.0], [2.0, 2.0]])              # blows towards the east; the weak step doesn't count
    assert d.leindeks(vestavind, 90) == pytest.approx(1) and d.leindeks(vestavind, 270) == pytest.approx(-1)
    assert d.leindeks(vestavind, 0) == pytest.approx(0) and d.leindeks(np.array([[1.0, 1.0]]), 90) is None


def test_ryggvind_bruker_bare_72_timer_og_hoyden():
    dag = {"u": [[40, 30, 20, 10]] * 8, "v": [[0] * 4] * 8, "z": [[3000, 2000, 1500, 800]] * 8}
    dager = [{**dag, "u": [[900] * 4] * 8}, dag, dag, dag]
    r = {"met": {"flate": 900, "dager": dager}, "ter": {"rygg": 1750}, "inn": {"dato": "2026-02-10"}, "obs": {"t": "2026-02-10T13:00:00+01:00"}}
    w = d.ryggvind(r)
    assert len(w) == 24 and w[-1, 0] == pytest.approx(2.5)       # 1750 m lies between 2 and 3 m/s
    assert (w[:, 0] > 50).sum() == 3                              # 15, 18 and 21 UTC three days before
    assert d.ryggvind({**r, "ter": {"rygg": 100}})[-1, 0] == pytest.approx(2)    # 925 hPa is under the model's ground
    assert d.ryggvind({**r, "met": {"flate": 900, "dager": [None, dag, dag, dag]}}) is None


def test_regelen_kan_gi_alle_fire_dommer():
    def v(tall, lav, hoy):
        return {"tall": tall, "lav": lav, "hoy": hoy}
    assert d.dommen([v(.12, .09, .2), v(.15, .1, .2)], True, .08, 1, 400) == "bevist"
    assert d.dommen([v(.12, .09, .2), v(.15, .1, .2)], True, .08, 1, 40) == "lovende"
    assert d.dommen([v(.12, .02, .2), v(.15, .1, .2)], True, .08, 1, 400) == "lovende"
    assert d.dommen([v(.12, -.01, .2), v(.15, .1, .2)], True, .08, 1, 400) == "ikke-stottet"
    assert d.dommen([v(.12, .09, .2), v(.05, .01, .2)], True, .08, 1, 400) == "ikke-stottet"
    assert d.dommen([v(-.12, -.2, -.09), v(-.1, -.2, -.01)], True, .08, -1, 400) == "lovende"
    assert d.dommen([v(.12, .09, .2), v(.15, .1, .2)], False, .08, 1, 400) == "ikke-testet"


def test_delvis_korrelasjon():
    rng = np.random.default_rng(1)
    g = rng.normal(size=4000)
    a, b = g + rng.normal(size=4000), g + rng.normal(size=4000)
    assert abs(d.delvis(a, b, g)) < 0.05 < c.rho(a, b)            # all they share is g
    assert d.delvis(a, b + 0.5 * a, g) > 0.3
    datoer = [(dt.date(2025, 1, 1) + dt.timedelta(int(i) // 40)).isoformat() for i in range(4000)]
    lav, hoy = d.ukestrekk(datoer, lambda i: d.delvis(a[i], b[i], g[i]))
    assert -0.1 < lav < 0 < hoy < 0.1


def test_radene_er_de_samme_som_i_porten():
    h = c.les_historikk()
    ter = {"obs": {str(o["id"]): {} for o in h["observations"]}}
    for s in (c.V1, c.V2, c.V3):
        rr = d.rader(h, s, {"obs": {}}, ter)
        assert [(r["inn"]["dato"], r["ski"]) for r in rr] == [(r["inn"]["dato"], r["ski"]) for r in c.lag_rader(h, s)]
