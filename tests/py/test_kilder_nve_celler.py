"""The terrain cells: which day a value belongs to, whole sets only, the byte format, that a cell and a place are given the
same weather, and that nothing about the cells can touch the places. No network."""
import datetime as dt
import json
import shutil
from pathlib import Path

import numpy as np
import pytest

from pipeline import kjor
from pipeline import modell as m
from pipeline.kilder import ecmwf, nve, nve_celler
from pipeline.kilder.nett import Nett, Svar
from pipeline.kilder.opptak import Opptak

ROT = Path(__file__).resolve().parents[2]
OPPTAK = ROT / "tests" / "fixtures" / "pipeline"
NA = "2026-12-31T15:45:00Z"
I_DAG = dt.date(2026, 12, 31)
GTS = [11, 22, 33, 44, 55]


def kl(tekst):
    return dt.datetime.fromisoformat(tekst.replace("Z", "+00:00"))


def verdi(tema, celle, dato):
    """A value that says which cell and day it is, with NVE's one decimal and inside every theme's limits."""
    return ((dato - dt.date(2026, 11, 1)).days + 20 * (celle // 11)) / 10


class Nve:
    """NVE with our own values, through the recorded transport's request handling. Fails after `kall_igjen` calls."""

    def __init__(self, celler=GTS, kall_igjen=10**9, til=I_DAG + dt.timedelta(20)):
        start = dt.date(2026, 11, 1)
        o = Opptak.__new__(Opptak)
        dager = [start + dt.timedelta(i) for i in range((til - start).days + 1)]
        o.nve = {"start": str(start), "hoyde": {str(c): 1000 + c for c in celler},
                 "themes": {t: {str(c): [verdi(t, c, d) for d in dager] for c in celler} for t in nve_celler.TEMAER}}
        self.o, self.kall_igjen, self.spurt = o, kall_igjen, []

    def __call__(self, metode, url, **kw):
        if self.kall_igjen <= 0:
            return Svar(500, b"nede")
        self.kall_igjen -= 1
        self.spurt.append(kw["data"])
        return self.o(metode, url, **kw)


def celler(versjon="v1", gts=GTS):
    return {"versjon": versjon, "gts": np.array(gts, "uint32")}


def hent(tmp, transport, na=NA, **kw):
    t = kl(na)
    return nve_celler.hent(Nett(transport), tmp, celler(**kw), t.date(), t)


def sjekk_dager(sett, i_dag, fra=None):
    """Index i is label today - 45 + i, for every theme and cell, wherever there is a value."""
    start = i_dag - dt.timedelta(45)
    for t in nve_celler.TEMAER:
        for r, c in enumerate(GTS):
            for i in np.flatnonzero(np.isfinite(sett.serier[t][r])):
                assert sett.serier[t][r, i] == verdi(t, c, start + dt.timedelta(int(i))), (t, c, i)


# ───────── Days, sets, cache ─────────

def test_labels_keep_their_day_also_when_the_cached_set_is_from_yesterday(tmp_path):
    sett, _ = hent(tmp_path, Nve())
    sjekk_dager(sett, I_DAG)
    assert np.isfinite(sett.serier["tm"]).all() and list(sett.z) == [1011, 1022, 1033, 1044, 1055]
    assert np.isnan(sett.serier["rrl"][:, :45]).all() and np.isfinite(sett.serier["rrl"][:, 45:]).all()    # rain from today only
    gammel, melding = hent(tmp_path, Nve(kall_igjen=0), "2027-01-01T04:40:00Z")
    sjekk_dager(gammel, I_DAG + dt.timedelta(1))                    # moved one day, not relabelled
    assert np.isnan(gammel.serier["tm"][:, -1]).all() and gammel.hentet == NA and "using the set of" in melding


def test_a_young_set_is_not_fetched_again_and_after_that_only_the_last_days(tmp_path):
    hent(tmp_path, Nve())
    o = Nve()
    _, melding = hent(tmp_path, o, "2026-12-31T21:00:00Z")
    assert not o.spurt and "younger than 5.5 h" in melding
    sett, _ = hent(tmp_path, o, "2026-12-31T21:15:00Z")
    assert sett.hentet == "2026-12-31T21:15:00Z" and np.isfinite(sett.serier["sd"]).all()
    assert {(q["Theme"], q["StartDate"]) for q in o.spurt} == {(t, "2026-12-31" if t == "rrl" else "2026-12-21") for t in nve_celler.TEMAER}
    sjekk_dager(sett, I_DAG)


def test_a_half_fetched_set_is_not_used_and_the_next_run_goes_on(tmp_path, monkeypatch):
    monkeypatch.setattr(nve, "BOLK", 2)                             # 3 batches per theme, 15 in all
    hent(tmp_path, Nve())
    nede = Nve(kall_igjen=7)
    sett, melding = hent(tmp_path, nede, "2027-01-01T04:40:00Z")
    assert sett.hentet == NA and "batches, goes on next run" in melding      # the old whole set, with its old time
    o = Nve()
    sett, melding = hent(tmp_path, o, "2027-01-01T07:40:00Z")
    assert len(o.spurt) == 15 - len(nede.spurt) and "new complete set" in melding
    assert sett.hentet == "2027-01-01T04:40:00Z"                    # the oldest batch in it
    sjekk_dager(sett, I_DAG + dt.timedelta(1))
    assert np.isfinite(sett.serier["tm"]).all() and not list((tmp_path / "celler" / "ny").iterdir())


def test_no_complete_set_yet_gives_none_and_another_version_starts_over(tmp_path, monkeypatch):
    monkeypatch.setattr(nve, "BOLK", 2)
    assert hent(tmp_path, Nve(kall_igjen=3))[0] is None
    o = Nve()
    assert hent(tmp_path, o, versjon="v2")[0] is not None and len(o.spurt) == 15
    assert hent(tmp_path, Nve(kall_igjen=0), versjon="v3")[0] is None          # a set of other cells is no set


def test_a_set_that_does_not_reach_today_plus_8_is_not_taken_into_use(tmp_path):
    sett, melding = hent(tmp_path, Nve(til=I_DAG + dt.timedelta(7)))
    assert sett is None and "do not reach today + 8" in melding


def test_a_sea_cell_is_missing_and_the_others_are_there(tmp_path):
    sett, _ = hent(tmp_path, Nve(celler=GTS[:-1]))
    assert np.isnan(sett.serier["tm"][4]).all() and np.isnan(sett.z[4]) and np.isfinite(sett.serier["tm"][:4]).all()


def test_the_cache_refuses_to_round(tmp_path):
    with pytest.raises(nve_celler.Feil):
        nve_celler.kode(np.array([1.25]))
    v = np.array([np.nan, -55.9, 0.3, 2000.0])
    np.testing.assert_array_equal(nve_celler.dekod(nve_celler.kode(v)), v)


def test_the_cells_share_nves_queue_but_not_its_clock_or_counters():
    nett = Nett(frist={"nve-celler": 900})
    assert nett._plass["nve-celler"] is nett._plass["nve-gts"]
    assert nett.igjen("nve-celler") > 890 and nett.igjen("nve-gts") <= 120 and set(nett.kall) >= {"nve-gts", "nve-celler"}


# ───────── The map is given what the list is given ─────────

@pytest.fixture(scope="module")
def grunnlag(tmp_path_factory):
    tmp, o = tmp_path_factory.mktemp("cache"), Opptak(OPPTAK)
    steder, _ = kjor.les_steder(OPPTAK)
    blokker = {s["id"]: nve.blokk(s["lat"], s["lon"]) for s in steder}
    data, _ = nve.hent(Nett(o), tmp, [c for b in blokker.values() for c in b], I_DAG, NA)
    vaer, _ = ecmwf.hent(Nett(o), tmp, kl(NA), I_DAG)
    return steder, blokker, data, vaer, [str(I_DAG + dt.timedelta(q)) for q in range(9)]


def test_a_place_among_all_places_gets_what_it_gets_alone(grunnlag):
    steder, blokker, data, vaer, dager = grunnlag
    alle = kjor.lag_alle_inn(steder, data, blokker, vaer, dager)
    for i in (0, len(steder) // 2, len(steder) - 1):
        a, n = alle[i]
        b, k = kjor.lag_inn(steder[i], data, blokker[steder[i]["id"]], vaer, dager)
        assert n == k and a["z_celle"] == b["z_celle"]
        for navn in ("rr", "rrl", "tm", "sd", "nve_vind", "ec_vind", "ec_vind_maks"):
            np.testing.assert_array_equal(a[navn], b[navn])
        assert ("rrl_skog" in a) == ("rrl_skog" in b) == bool(steder[i].get("skog"))
        np.testing.assert_array_equal(a.get("rrl_skog", []), b.get("rrl_skog", []))
        for navn in ("dagvaer", "spredning"):
            for felt in a[navn]:
                np.testing.assert_array_equal(a[navn][felt], b[navn][felt])


@pytest.mark.parametrize("skogen,kortet", [(1.0, -5.0), (-5.0, 1.0)], ids=["thaw in the forest", "inversion"])
def test_rain_in_the_forest_is_judged_at_the_height_of_the_forest(grunnlag, monkeypatch, skogen, kortet):
    steder, blokker, data, vaer, dager = grunnlag
    SKOG = 123.0                                                     # a height nothing else has
    ekte = vaer.ved

    def ved(lat, lon, z):
        z = np.broadcast_arrays(np.asarray(z, float), np.asarray(lat, float))[0]
        ut = ekte(lat, lon, z)
        ut["temp"] = np.broadcast_to(np.where(z == SKOG, skogen, kortet)[..., None], ut["temp"].shape).copy()
        return ut

    monkeypatch.setattr(vaer, "ved", ved)
    uten = [{k: v for k, v in s.items() if k != "skog"} for s in steder]
    assert len(uten) > 3
    blandet = [s | {"skog": {"hoyde": SKOG, "ha": 100}} if i % 3 == 0 else s | {"skog": None} if i % 3 == 1 else s
               for i, s in enumerate(uten)]                          # forest, looked and found none, never looked
    alle, bare = kjor.lag_alle_inn(blandet, data, blokker, vaer, dager), kjor.lag_alle_inn(uten, data, blokker, vaer, dager)
    frem, loftet = data.datoer().index(dager[0]) + 1, False
    for i, ((inn, _), (foer, _)) in enumerate(zip(alle, bare)):
        assert ("rrl_skog" in inn) == (i % 3 == 0)
        for navn in ("rr", "rrl", "tm", "sd", "nve_vind", "ec_vind", "ec_vind_maks"):
            np.testing.assert_array_equal(inn[navn], foer[navn])     # the forest moves nothing else, so no chance
        if i % 3:
            continue
        raa = nve.velg_celle(data, blokker[steder[i]["id"]])[2]
        ventet = raa["rrl"].copy()
        if skogen >= 0:
            ventet[frem:] = np.fmax(raa["rrl"], raa["rr"])[frem:]    # from tomorrow on; today and before are NVE's own
        np.testing.assert_array_equal(inn["rrl_skog"], ventet)
        assert inn["rrl_skog"].shape == inn["rrl"].shape
        loftet = loftet or bool((np.nan_to_num(inn["rrl_skog" if skogen >= 0 else "rrl"])
                                 > np.nan_to_num(inn["rrl" if skogen >= 0 else "rrl_skog"])).any())
    assert loftet                                                    # the two heights really did disagree


def test_a_cell_with_a_places_data_gets_the_places_chance_and_rule_5(grunnlag):
    steder, blokker, data, vaer, dager = grunnlag
    modell = m.les_modell()
    valg = [(s, *nve.velg_celle(data, blokker[s["id"]])) for s in steder]
    valg = [v for v in valg if v[1] is not None]
    c = {"versjon": "v", "gts": np.array([v[1] for v in valg]), "lat": np.array([v[0]["lat"] for v in valg]),
         "lon": np.array([v[0]["lon"] for v in valg]), "topp": np.array([v[0]["topp"] for v in valg], float),
         "hoyde": np.array([m.hoyde(v[2], v[0]["topp"]) for v in valg])}
    sett = nve_celler.Sett(NA, np.array([v[2] for v in valg]), {t: np.stack([v[3][t] for v in valg]) for t in nve.TEMAER})
    filer, arkiv = kjor.lag_skann(c, sett, vaer, data.datoer(), dager, modell, NA)
    n = len(valg)
    assert len(arkiv) == 9 * n and filer["celler.json"] == {"kjort": NA, "hentet": NA, "versjon": "v", "antall": n, "dager": dager}
    fare = [{"status": "ikke-vurdert", "niva": None, "region": 3022, "publisert": None, "lenke": ""}] * 9
    vent = 0
    for i, (sted, *_) in enumerate(valg):
        prognose, _ = m.lag_sted(sted, kjor.lag_inn(sted, data, blokker[sted["id"]], vaer, dager)[0], dager, fare, modell)
        for q, d in enumerate(prognose["dager"]):
            byte = filer[f"celler/{dager[q]}.bin"][i]
            assert (byte & 127, bool(byte & 128)) == (127 if d["sjanse"] is None else d["sjanse"], d["vent"] is not None), (sted["id"], q)
            assert arkiv[q * n + i] == byte
            vent += d["vent"] is not None
    assert n > 80 and vent                                           # rule 5 was actually tried


def test_the_byte_format(grunnlag, monkeypatch):
    vaer, data, dager = grunnlag[3], grunnlag[2], grunnlag[4]
    svar = {"sjanse": np.array([[95] * 9, [-1] * 9, [0] * 9], "int16"), "vent": np.array([[False] * 9, [True] * 9, [True] * 9]),
            "for_": np.array([[4] * 9, [0] * 9, [1] * 9], "uint8"), "mot": np.array([[7] * 9, [0] * 9, [2] * 9], "uint8")}
    monkeypatch.setattr(kjor.m, "lag_celler", lambda *a: svar)
    en = np.full(3, 63.0)
    sett = nve_celler.Sett(NA, en * 10, {t: np.zeros((3, nve_celler.ANTALL)) for t in nve.TEMAER})
    c = {"versjon": "v", "gts": np.arange(3), "lat": en, "lon": en - 53, "hoyde": en * 10, "topp": en * 20}
    filer, _ = kjor.lag_skann(c, sett, vaer, data.datoer(), dager, {}, NA)
    assert list(filer["celler/2026-12-31.bin"]) == [95, 255, 128, 4 | 7 << 4, 0, 1 | 2 << 4]
    assert sorted(filer) == ["celler.json", *(f"celler/{d}.bin" for d in dager)]


# ───────── Nothing about the cells touches the places ─────────

def kjoer(ut, *ekstra, na=NA):
    return kjor.main(["--ut", str(ut), "--opptak", str(OPPTAK), "--na", na, *ekstra])


def steder_og_meta(ut):
    return {f: (ut / f"{f}.json").read_bytes() for f in ("meta", "steder", "prognose", "varsom", "obs")}


@pytest.mark.parametrize("art", ["500", "tidsavbrudd", "soppel", "tom"])
def test_dead_cells_change_nothing_else(tmp_path, art):
    cache, senere = tmp_path / "cache", "2026-12-31T21:45:00Z"        # old enough to be fetched again
    assert kjoer(tmp_path / "a", "--cache", str(cache)) == 0
    shutil.copytree(cache, tmp_path / "cache2")
    assert kjoer(tmp_path / "frisk", "--cache", str(cache), na=senere) == 0
    assert kjoer(tmp_path / "med", "--cache", str(tmp_path / "cache2"), "--brudd", f"nve-celler={art}", na=senere) == 0
    assert steder_og_meta(tmp_path / "med") == steder_og_meta(tmp_path / "frisk")
    assert json.loads((tmp_path / "med" / "celler.json").read_text())["hentet"] == NA          # the old set, with its old time
    assert kjoer(tmp_path / "uten", "--brudd", f"nve-celler={art}", "--arkiv", str(tmp_path / "arkiv"), na=senere) == 0
    assert steder_og_meta(tmp_path / "uten") == steder_og_meta(tmp_path / "frisk")
    assert not (tmp_path / "uten" / "celler.json").exists() and not (tmp_path / "uten" / "celler").exists()
    assert [f.name for f in (tmp_path / "arkiv" / "2026").iterdir()] == ["2026-12-31.json"]


@pytest.mark.parametrize("hvor", ["hent", "regn", "fil"])
def test_a_bug_or_a_broken_cell_file_leaves_out_the_scan_only(tmp_path, monkeypatch, capsys, hvor):
    assert kjoer(tmp_path / "frisk") == 0

    def krasj(*a, **k):
        raise RuntimeError("Ola Nordmann wrote this")

    ekstra = []
    if hvor == "hent":
        monkeypatch.setattr(nve_celler, "hent", krasj)
    elif hvor == "regn":
        monkeypatch.setattr(kjor, "lag_skann", krasj)
    else:
        shutil.copytree(OPPTAK, tmp_path / "steder")
        (tmp_path / "steder" / "celler.npz").write_bytes(b"not a zip")
        ekstra = ["--steder", str(tmp_path / "steder")]
    assert kjoer(tmp_path / "data", *ekstra) == 0
    assert steder_og_meta(tmp_path / "data") == steder_og_meta(tmp_path / "frisk")
    assert not (tmp_path / "data" / "celler.json").exists()
    feil = capsys.readouterr().err
    assert "terrain scan left out" in feil and "Ola Nordmann" not in feil


def test_the_cells_are_archived_once_with_the_days_file(tmp_path):
    arkiv = tmp_path / "arkiv"
    assert kjoer(tmp_path / "data", "--arkiv", str(arkiv)) == 0
    meta = json.loads((tmp_path / "data" / "celler.json").read_text())
    fil = arkiv / "2026" / f"2026-12-31.celler.{meta['versjon']}.bin"
    n = meta["antall"]
    assert fil.read_bytes() == b"".join((tmp_path / "data" / "celler" / f"{d}.bin").read_bytes()[:n] for d in meta["dager"])
    assert (tmp_path / "data" / f"celler-index.{meta['versjon']}.bin").stat().st_size == 9 * n
    fil.write_bytes(b"first")
    assert kjoer(tmp_path / "data", "--arkiv", str(arkiv)) == 0 and fil.read_bytes() == b"first"
    dag = json.loads((arkiv / "2026" / "2026-12-31.json").read_text())
    assert all(len(s["sky"]) == 9 == len(s["vindTopp"]) for s in dag["steder"].values())
