"""The probe's parsers against recorded answers (tests/fixtures/kilder/), and its behaviour when a source is broken.
No network. Works from here or from tests/py/."""
import copy
import datetime as dt
import json
import sys
from pathlib import Path

import pytest
import requests

from pipeline.kilder import sonde as s

ROT = next(p for p in Path(__file__).resolve().parents if (p / "pyproject.toml").exists())
FX = ROT / "tests" / "fixtures" / "kilder"


def les(sti):
    return json.loads((FX / sti).read_text(encoding="utf-8"))


def gts(navn, tema, fra, til, celler=()):
    return s.tolk_gts(les(f"nve-gts/{navn}.json"), tema, list(celler), dt.date.fromisoformat(fra), dt.date.fromisoformat(til))


@pytest.fixture(autouse=True)
def ingen_venting(monkeypatch):
    monkeypatch.setattr(s.time, "sleep", lambda _: None)


# ───────── NVE ─────────

@pytest.mark.parametrize("sak,fra,til", [("normal", "2026-12-28", "2027-01-09"), ("storm", "2025-01-14", "2025-01-21"),
                                         ("regn_pa_sno", "2025-03-02", "2025-03-09")])
def test_gts_scenarios_parse(sak, fra, til):
    for tema in ("rr", "rrl", "tm", "sd", "sdfsw", "lwc", "windSpeed10m24h06", "windDirection10m24h06"):
        for _, verdier in gts(f"{sak}_{tema}", tema, fra, til).values():
            assert s.rens_gts(verdier, tema)[1] == 0


def test_storm_and_rain_on_snow_are_what_they_say():
    assert gts("storm_rr", "rr", "2025-01-14", "2025-01-21")[813108][1][4] > 100        # 18 Jan: 115 mm
    assert gts("regn_pa_sno_rrl", "rrl", "2025-03-02", "2025-03-09")[1208329][1][4] > 100  # 6 Mar: rain, on 1.7 m of snow


def test_gts_refuses_answers_that_do_not_match_the_question():
    svar = les("nve-gts/normal_sd.json")
    fra, til, c = dt.date(2026, 12, 28), dt.date(2027, 1, 9), [1213199, 1283573]
    assert s.tolk_gts(svar, "sd", c, fra, til)
    for endre in (lambda d: d.update(Unit="mm"), lambda d: d.update(Theme="rr"), lambda d: d.update(StartDate="29.12.2026 00:00"),
                  lambda d: d["CellTimeSeries"][0]["Data"].pop(), lambda d: d.update(NoDataValue=255),
                  lambda d: d["CellTimeSeries"].pop()):
        d = copy.deepcopy(svar)
        endre(d)
        with pytest.raises(s.Feil):
            s.tolk_gts(d, "sd", c, fra, til)


def test_no_data_becomes_none_and_reach_is_the_last_real_value():
    fra = dt.date(2026, 12, 28)
    rr = gts("rekkevidde_rr", "rr", "2026-12-28", "2027-01-14")[1213199][1]
    vind = gts("rekkevidde_windSpeed10m24h06", "windSpeed10m24h06", "2026-12-28", "2027-01-14")[1213199][1]
    alder = gts("rekkevidde_age", "age", "2026-12-28", "2027-01-14")[1213199][1]
    assert len(rr) == 18 and rr[-1] is None and alder[-1] is None          # 65535 and the byte themes' 255
    assert s.rekkevidde(rr, fra) == dt.date(2027, 1, 9)
    assert s.rekkevidde(vind, fra) == dt.date(2027, 1, 4)
    assert s.rekkevidde([None, None], fra) is None


def test_impossible_temperatures_from_nve_become_none():
    alle = gts("skarven_tm_gjenskapt", "tm", "2026-12-31", "2027-01-09")
    rene, ute = s.rens_gts(alle[1165354][1], "tm")
    assert min(v for v in alle[1165354][1] if v is not None) == -55.9
    assert ute > 0 and all(v is None or v >= -45 for v in rene)
    assert s.rens_gts(alle[1165353][1], "tm")[1] == 0                      # the neighbour is fine


def _dogn_feil(tema, samle):
    """Mean |24 h from the 3-hourly series - daily value| for each possible first 3-hour label relative to D 00:00."""
    dag = les(f"nve-gts/dogn_{tema}.json")
    time_ = les(f"nve-gts/dogn_{tema}3h.json")
    d0 = s._gts_dato(dag["StartDate"])
    t0 = dt.datetime.combine(s._gts_dato(time_["StartDate"]), dt.time())
    tre = {t0 + dt.timedelta(hours=3 * i): v for i, v in enumerate(time_["CellTimeSeries"][0]["Data"]) if v < 65535}
    feil = {}
    for forskyv in range(-42, 25, 3):
        avvik = []
        for i, v in enumerate(dag["CellTimeSeries"][0]["Data"]):
            start = dt.datetime.combine(d0 + dt.timedelta(i), dt.time()) + dt.timedelta(hours=forskyv)
            biter = [tre.get(start + dt.timedelta(hours=3 * k)) for k in range(8)]
            if None not in biter and v < 65535:
                avvik.append(abs(samle(biter) - v))
        feil[forskyv] = sum(avvik) / len(avvik)
    return feil


@pytest.mark.parametrize("tema,samle", [("rr", sum), ("tm", lambda x: sum(x) / len(x))])
def test_nve_label_d_is_the_day_ending_06_utc_on_d(tema, samle):
    """January 2025, one cell. The window that fits best starts D-1 06:00 (3-hour labels mark the start; -15 h if they
    marked the end). One day earlier or later, and the calendar day, all fit clearly worse. The fit is not exact:
    NVE's 3-hourly and daily series are separate analyses."""
    feil = _dogn_feil(tema, samle)
    beste = min(feil, key=feil.get)
    assert beste in (-18, -15)
    for annet in (beste - 24, beste + 24, 0):
        assert feil[annet] > 1.5 * feil[beste]


def test_daily_index_i_is_start_date_plus_i():
    verdier = gts("normal_rr", "rr", "2026-12-28", "2027-01-09")[1213199][1]
    assert len(verdier) == 13
    assert s.rekkevidde(verdier, dt.date(2026, 12, 28)) == dt.date(2027, 1, 9)


class Svar:
    def __init__(self, status, body="", headers=None):
        self.status_code, self.headers = status, headers or {}
        self.content = body if isinstance(body, bytes) else body.encode()
        self.text = self.content.decode("utf-8", "replace")

    def json(self):
        return json.loads(self.text)


class Okt:
    """Stands in for requests.Session."""

    def __init__(self, svar):
        self.svar, self.kall, self.headers = svar, [], {}

    def request(self, metode, url, **kw):
        self.kall.append((url, kw))
        r = self.svar(url, kw)
        if isinstance(r, Exception):
            raise r
        return r


def falsk_http(svar):
    http, okt = s.Http(pause=0), Okt(svar)
    http._session = lambda: okt
    return http, okt


def test_sea_cell_splits_the_batch_and_keeps_the_land_cell():
    hel = les("nve-gts/normal_sd.json")
    sjo = les("nve-gts/feil.json")["500_sjocelle"]

    def svar(url, kw):
        celler = [int(c) for c in kw["json"]["CellIndexCsv"].split(",")]
        if 0 in celler:
            return Svar(sjo["status"], sjo["body"])
        return Svar(200, json.dumps({**hel, "CellTimeSeries": [c for c in hel["CellTimeSeries"] if c["CellIndex"] in celler]}))

    http, okt = falsk_http(svar)
    ut = s.gts_hent(http, "sd", [1213199, 0], dt.date(2026, 12, 28), dt.date(2027, 1, 9))
    assert list(ut) == [1213199] and len(okt.kall) == 3


@pytest.mark.parametrize("feil", ["500", "429", "tidsavbrudd"])
def test_an_outage_is_retried_but_never_split(feil):
    d = les("nve-gts/feil.json")[feil]
    http, okt = falsk_http(lambda u, k: requests.ConnectTimeout() if "exception" in d else Svar(d["status"], d["body"], d.get("headers")))
    with pytest.raises(s.Feil, match="after 3 attempts"):
        s.gts_hent(http, "sd", list(range(1, 201)), dt.date(2026, 12, 28), dt.date(2027, 1, 9))
    assert len(okt.kall) == 3


def test_the_load_block_is_2000_cells():
    celler = s.gts_blokk()
    assert len(set(celler)) == 2000 and celler == sorted(celler)


# ───────── ECMWF ─────────

KJORING = dt.datetime(2026, 12, 31, tzinfo=s.UTC)


def grib(felt):
    return (FX / f"ecmwf/grib/{felt[0]}{felt[1] or ''}.grib2").read_bytes()


def test_the_index_has_all_18_fields():
    indeks = s.tolk_indeks((FX / "ecmwf/oper_00z_24h.index").read_text())
    assert len(s.velg_felt(indeks, s.EC_FELT)) == 18
    with pytest.raises(s.Feil):
        s.velg_felt([j for j in indeks if j["param"] != "gh"], s.EC_FELT)


@pytest.mark.parametrize("felt", s.EC_FELT, ids=lambda f: f"{f[0]}{f[1] or ''}")
def test_every_field_decodes_over_trondheim(felt):
    s.sjekk_grib(grib(felt), felt, KJORING, 24, s.TRONDHEIM)


def test_grib_that_is_cut_or_wrong_is_refused():
    u = grib(("u", "850"))
    for melding, felt, kjoring, steg in ((u[:100], ("u", "850"), KJORING, 24), (b"<Error/>", ("u", "850"), KJORING, 24),
                                         (u, ("v", "850"), KJORING, 24), (u, ("u", "700"), KJORING, 24),
                                         (u, ("u", "850"), KJORING - dt.timedelta(1), 24), (u, ("u", "850"), KJORING, 48)):
        with pytest.raises(s.Feil):
            s.sjekk_grib(melding, felt, kjoring, steg, s.TRONDHEIM)


def _liste(steg):
    return "<ListBucketResult>" + "".join(f"<Contents><Key>x/y-{h}h-oper-fc.{e}</Key></Contents>"
                                          for h in steg for e in ("index", "grib2")) + "</ListBucketResult>"


def test_06z_is_newest_but_too_short_for_nine_days():
    xml = (FX / "ecmwf/liste_06z_oper.xml").read_text()
    assert max(s.tolk_s3_liste(xml)) == 144
    tom = _liste([])
    http, _ = falsk_http(lambda u, k: Svar(200, {"20261231/06z/ifs/0p25/oper/": xml,
                                                 "20261231/00z/ifs/0p25/oper/": _liste([0, 24, 360])}.get(k["params"]["prefix"], tom)))
    nyeste, lang = s.ec_kjoringer(http, dt.datetime(2026, 12, 31, 15, tzinfo=s.UTC))
    assert (nyeste[0].hour, lang[0].hour, max(lang[2])) == (6, 0, 360)


def test_a_throttled_field_is_fetched_again_on_its_own():
    melding, svar_nr = grib(("u", "850")), []

    def svar(url, kw):
        svar_nr.append(1)
        return Svar(503, "SlowDown") if len(svar_nr) <= 6 else Svar(206, melding)  # every try of the first pass fails

    http, _ = falsk_http(svar)
    assert s.ec_meldinger(http, "u", {("u", "850"): (0, len(melding))}) == {("u", "850"): melding}
    assert len(svar_nr) == 7


def test_data_ecmwf_int_works_when_s3_is_gone():
    indeks = (FX / "ecmwf/oper_00z_24h.index").read_text()
    j = s.velg_felt(s.tolk_indeks(indeks), [("2t", None)])["2t", None]
    hel = grib(("2t", None))
    indeks = indeks.replace(f'"_offset": {j[0]}, "_length": {j[1]}', f'"_offset": 0, "_length": {len(hel)}')

    def svar(url, kw):
        if not url.startswith(s.EC_DATA):
            return Svar(503, "SlowDown")
        if url.endswith(".grib2"):
            return Svar(206, hel)
        return Svar(200, indeks) if "/00z/" in url and "20261231" in url else Svar(404)

    http, okt = falsk_http(svar)

    class Na(dt.datetime):
        @classmethod
        def now(cls, tz=None):
            return dt.datetime(2026, 12, 31, 15, tzinfo=s.UTC).astimezone(tz)

    rapport = s.Rapport()
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(s.dt, "datetime", Na)
        s.kilde_ecmwf_data(http, rapport)
    assert rapport.ok, rapport.sjekker
    assert all(u.startswith(s.EC_DATA) for u, _ in okt.kall)


def test_ensemble_not_yet_published_falls_back_12_hours():
    indeks = (FX / "ecmwf/enfo_00z_240h_ep.index").read_text()
    http, _ = falsk_http(lambda u, k: Svar(404) if "/20261231/00z/" in u else Svar(200, indeks))
    brukt, linjer = s.ec_ensemble(http, KJORING)
    assert brukt == KJORING - dt.timedelta(hours=12) and {"em", "es"} <= {j["type"] for j in linjer}
    http, _ = falsk_http(lambda u, k: Svar(404))
    with pytest.raises(s.Feil):
        s.ec_ensemble(http, KJORING)


# ───────── MET ─────────

def test_opendap_slices_unpack():
    tid = s.tolk_dods((FX / "met/metpp_tid.dods").read_bytes())
    n = tid["time"].size
    d = s.tolk_dods((FX / "met/metpp_utsnitt.dods").read_bytes())
    assert d["air_temperature_2m"].shape == (n, 3, 3)
    s.innenfor(d["air_temperature_2m"], 220, 320, "t")
    s.innenfor(d["wind_speed_10m"], 0, 80, "v")
    assert s.tolk_dods((FX / "met/meps_utsnitt.dods").read_bytes())["x_wind_pl"].shape == (3, 4, 3, 3)  # 700, 800, 850, 925 hPa
    assert 850.0 in s.tolk_dods((FX / "met/meps_trykk.dods").read_bytes())["pressure"]
    with pytest.raises(s.Feil):
        s.tolk_dods((FX / "met/metpp_utsnitt.dods").read_bytes()[:-500])


def test_projections_come_from_the_files_own_attributes():
    assert "+lat_0=63.0 +lon_0=15.0" in s.tolk_lcc((FX / "met/metpp.das").read_text())
    assert "+lat_0=63.3 +lon_0=15.0" in s.tolk_lcc((FX / "met/meps.das").read_text())


def test_locationforecast():
    assert s.tolk_punkt(les("met/locationforecast_snota.json"))["steg"] > 40


# ───────── Varsom ─────────

FRA, TIL = dt.date(2026, 12, 30), dt.date(2027, 1, 8)


def test_warned_tendency_and_not_assessed_stay_apart():
    d = s.tolk_varsom(les("varsom/normal_3022_1.json"), 3022, FRA, TIL)
    assert [x["niva"] for x in d[:5]] == [2, 2, 2, 2, 0]
    assert [x["tendens"] for x in d[:5]] == [False, False, False, True, False]
    assert all(x["publisert"] is None for x in d if x["niva"] == 0)            # NVE invents a time for level 0
    assert d[2]["publisert"].strftime("%Y-%m-%d %H:%MZ") == "2026-12-31 14:36Z"  # 15:36 in Oslo, winter


def test_b_region_is_not_assessed_not_low():
    assert {x["niva"] for x in s.tolk_varsom(les("varsom/normal_3020_1.json"), 3020, FRA, TIL)} == {0}


def test_high_danger_and_the_other_height_codes():
    hoy = s.tolk_varsom(les("varsom/hoy_fare_3022_1.json"), 3022, dt.date(2025, 3, 2), dt.date(2025, 3, 5))
    assert 4 in [x["niva"] for x in hoy]
    koder = {p["ExposedHeightFill"] for f in (FX / "varsom").glob("hoydekode*.json")
             for d in json.loads(f.read_text()) for p in d["AvalancheProblems"] or []}
    assert {2, 3, 4} <= koder


def test_a_shifted_or_changed_answer_is_refused():
    svar = les("varsom/normal_3022_1.json")
    for endre in (lambda d: d.pop(0), lambda d: d[0].update(DangerLevel=2), lambda d: d[0].update(RegionId=3023),
                  lambda d: d[0].update(ValidFrom=d[1]["ValidFrom"]), lambda d: d[0].pop("IsTendency"),
                  lambda d: d[0]["AvalancheProblems"][0].update(ValidExpositions="111")):
        d = copy.deepcopy(svar)
        endre(d)
        with pytest.raises(s.Feil):
            s.tolk_varsom(d, 3022, FRA, TIL)


def test_no_fixture_names_a_person():
    for f in FX.rglob("*.json"):
        tekst = f.read_text(encoding="utf-8")
        for ord_ in ('"Author"', '"NickName"', '"Observer"', '"Photographer"', '"Copyright"', '"Comment"', '"LocationName"', '"UserId"'):
            assert ord_ not in tekst or f.parent.name == "stedsdata", f"{f.name}: {ord_}"


# ───────── Regobs and the rest ─────────

def test_regobs_gives_centimetres_and_no_names():
    raa = les("regobs/sok_14_dogn.json")
    raa[0]["Observer"] = {"NickName": "NOBODY"}
    obs = s.tolk_regobs(raa)
    assert obs and "NOBODY" not in json.dumps(obs, default=str)
    assert set(obs[0]) == {"id", "tid", "lat", "lon", "hoyde", "fore", "overflate", "snodybde_cm", "nysno24_cm"}
    assert max(o["snodybde_cm"] or 0 for o in obs) > 30 and {o["fore"] for o in obs} <= {None, 1, 2, 3, 4, 5}


def test_name_register_tile_and_png():
    assert s.tolk_stedsnavn(les("stedsdata/stedsnavn_snota.json"), "Snota", s.SNOTA) < 0.5
    png = (FX / "fliser/nve_bratthet_snota.png").read_bytes()
    assert s.sjekk_png(png) == (256, 256)
    for daarlig in (png[:-20], b"<html>", png[:40] + b"x" + png[41:]):
        with pytest.raises(s.Feil):
            s.sjekk_png(daarlig)
    assert s.flis(s.SNOTA, 12) == (2151, 1121)


# ───────── A dead source never stops a run, and nothing raw reaches the log ─────────

MERKE = "HEMMELIG-SVAR"
NETTKILDER = [k for k in s.KILDER if k != "dem"]  # dem reads through GDAL, not through Http


@pytest.mark.parametrize("kilde", NETTKILDER)
@pytest.mark.parametrize("feil", [(500, MERKE), (429, MERKE), (200, f"<html>{MERKE}"), (200, "[]"), (200, ""), None],
                         ids=["500", "429", "garbage", "empty-list", "empty", "time-out"])
def test_broken_source(kilde, feil, monkeypatch):
    okt = Okt(lambda u, k: requests.ConnectTimeout(MERKE) if feil is None else Svar(*feil))
    monkeypatch.setattr(s.Http, "_session", lambda self: okt)
    r = s.kjor_en(kilde)
    assert r["ok"] is False and r["feil"]
    assert MERKE not in json.dumps(r)


def test_a_hanging_or_crashing_source_is_contained():
    heng = s.kjor_isolert("met", [sys.executable, "-c", "import time; time.sleep(30)"], grense=0.5)
    krasj = s.kjor_isolert("varsom", [sys.executable, "-c", "import os; os._exit(3)"], grense=20)
    assert heng["ok"] is False and "time-out" in heng["feil"]
    assert krasj["ok"] is False and krasj["kritisk"] and "code 3" in krasj["feil"]


@pytest.mark.parametrize("ned,kode", [((), 0), (("met", "regobs"), 0), (("varsom",), 1), (("nve-gts",), 1), (("ecmwf",), 1)])
def test_exit_code_follows_the_critical_sources(ned, kode, monkeypatch, tmp_path):
    def kjor(k):
        r = s.mislykket(k, "down", 0)
        r["ok"] = k not in ned
        return r

    monkeypatch.setattr(s, "kjor_isolert", kjor)
    assert s.main(["--ut", str(tmp_path / "sonde.json")]) == kode
    ut = json.loads((tmp_path / "sonde.json").read_text())
    assert ut["ok"] is (kode == 0) and len(ut["kilder"]) == len(s.KILDER)
