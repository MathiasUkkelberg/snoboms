"""ECMWF: the 06-06 window, which runs are used, throttling, and that what is decoded is what was asked for. No network."""
import datetime as dt
import json
import time
from pathlib import Path

import numpy as np
import pytest

from pipeline.kilder import ecmwf
from pipeline.kilder import nett as nettmodul
from pipeline.kilder.nett import Nett, Svar
from pipeline.kilder.opptak import Opptak

ROT = Path(__file__).resolve().parents[1] / "fixtures"
UTC = dt.timezone.utc
I_DAG = dt.date(2026, 12, 31)
NA = dt.datetime(2026, 12, 31, 15, 45, tzinfo=UTC)
NA_TEKST = "2026-12-31T15:45:00Z"
K00 = dt.datetime(2026, 12, 31, tzinfo=UTC)
K12 = K00 + dt.timedelta(hours=12)
PUNKT = (62.85798, 9.09577, 1500)          # Snota, Kartverket


@pytest.fixture(scope="module")
def opptak():
    return Opptak(ROT / "pipeline")


def med_12z(o: Opptak) -> Opptak:
    """A recording that also has today's 12z run: the 00z fields, 12 hours later in the run."""
    ny = Opptak(ROT / "pipeline")
    for strom in ("oper", "enfo"):
        felt = {}
        for (steg, navn), v in o.ec["2026123100", strom].items():
            deler = [int(x) - 12 for x in steg.split("-")]
            if deler[0] >= 0:
                felt["-".join(map(str, deler)), navn] = v
        ny.ec["2026123112", strom] = felt
    return ny


# ───────── The window ─────────

def test_the_wind_of_label_d_is_06_12_18_and_00_utc_ending_on_d():
    tider = [dt.datetime(2026, 12, 30, tzinfo=UTC) + dt.timedelta(hours=6 * k) for k in range(12)]
    vaer = ecmwf.Vaer(None, {}, {})
    vaer.plass = {t: i for i, t in enumerate(tider)}
    serie = {"u": np.arange(12.0), "v": np.zeros(12)}           # speed = position in the list
    middel, maks = vaer.doegn(serie, ["2026-12-31", "2027-01-01"])
    # label 31 Dec: 30 06, 30 12, 30 18, 31 00 = positions 1-4; label 1 Jan: positions 5-8
    assert list(middel) == [2.5, 6.5] and list(maks) == [4, 8]
    serie["u"][3] = np.nan                                      # one step missing: the whole label is unknown
    middel, maks = vaer.doegn(serie, ["2026-12-31", "2027-01-01"])
    assert np.isnan(middel[0]) and np.isnan(maks[0]) and middel[1] == 6.5


def test_ski_hours_average_09_and_12_through_the_vector():
    vaer = ecmwf.Vaer(None, {}, {})
    vaer.plass = {dt.datetime(2026, 12, 31, 9, tzinfo=UTC): 0, dt.datetime(2026, 12, 31, 12, tzinfo=UTC): 1}
    # wind from 350 and from 010 degrees, 10 m/s: the direction is north, not south
    fra = np.radians([350, 10])
    serie = {"u": -10 * np.sin(fra), "v": -10 * np.cos(fra), "temp": np.array([-6.0, -4.0]), "sky": np.array([0.0, 100.0])}
    d = vaer.dagvaer(serie, ["2026-12-31"])
    assert d["temp"][0] == -5 and d["sky"][0] == 50 and d["vind"][0] == pytest.approx(10)
    assert min(d["vindFra"][0], 360 - d["vindFra"][0]) < 0.01


def test_precipitation_windows_are_the_two_that_overlap_the_nve_day():
    # ski day 2 January from a 00z run on 31 December: windows start 1 Jan 00 and 1 Jan 12 (label D = 1 Jan 06 - 2 Jan 06)
    assert ecmwf.vinduer(K00, dt.date(2027, 1, 2)) == [24, 36]
    assert ecmwf.vinduer(K00, I_DAG) == [0]                     # before the run: the earliest window stands in
    assert ecmwf.vinduer(K12, I_DAG + dt.timedelta(1)) == [0]


# ───────── Which runs ─────────

def test_only_00z_and_12z_and_no_later_time_is_mixed():
    for kjoring in (K00, K12):
        krav, ekstra = ecmwf.behov(kjoring, I_DAG)
        assert all(r.hour in (0, 12) for r, *_ in krav + ekstra)
        assert {r for r, *_ in krav} == {kjoring}               # everything required comes from the chosen run
        assert all(r + dt.timedelta(hours=int(steg)) < kjoring for r, strom, steg, _ in ekstra if strom == "oper" and r != kjoring)
        siste = max(r + dt.timedelta(hours=int(s)) for r, strom, s, _ in krav if strom == "oper")
        assert siste == ecmwf.siste_tid(I_DAG) == dt.datetime(2027, 1, 9, tzinfo=UTC)


def test_a_cached_run_fetches_nothing_new_and_a_dead_source_keeps_its_stamp(tmp_path, opptak):
    nett = Nett(opptak)
    _, st = ecmwf.hent(nett, tmp_path, NA, I_DAG)
    # the recording has no 09 UTC fields: ok, but never silent about it
    assert st == {"id": "ecmwf", "ok": True, "hentet": NA_TEKST, "utgitt": "2026-12-31T00:00:00Z",
                  "feil": "78 of 321 optional fields missing (0 earlier wind, 78 at 09 UTC)"}
    nett = Nett(opptak)
    _, st = ecmwf.hent(nett, tmp_path, NA + dt.timedelta(hours=1), I_DAG)
    # index look-ups only: the newer run, the cached one, and the 09 UTC steps the recording does not have
    assert st["ok"] and nett.byte["ecmwf"] < 100_000 and nett.kall["ecmwf"] < 20
    vaer, st = ecmwf.hent(Nett(opptak, {"ecmwf": "500"}), tmp_path, NA + dt.timedelta(hours=2), I_DAG)
    assert not st["ok"] and st["hentet"] == "2026-12-31T16:45:00Z" and st["utgitt"] == "2026-12-31T00:00:00Z"
    assert np.isfinite(vaer.ved(*PUNKT)["u"]).any()


def test_dead_without_cache_gives_no_weather(tmp_path, opptak):
    vaer, st = ecmwf.hent(Nett(opptak, {"ecmwf": "tidsavbrudd"}), tmp_path, NA, I_DAG)
    assert st["hentet"] is None and st["utgitt"] is None and st["feil"]
    assert not vaer.tider and np.isnan(vaer.dagvaer(vaer.ved(*PUNKT), [str(I_DAG)])["vind"]).all()


def test_an_evening_12z_run_is_used_and_the_hours_before_it_come_from_earlier_runs(tmp_path, opptak):
    kveld = dt.datetime(2026, 12, 31, 20, tzinfo=UTC)
    vaer, st = ecmwf.hent(Nett(med_12z(opptak)), tmp_path, kveld, I_DAG)
    assert st["ok"] and st["utgitt"] == "2026-12-31T12:00:00Z"
    ved = vaer.ved(*PUNKT)
    middel, maks = vaer.doegn(ved, [str(I_DAG + dt.timedelta(q)) for q in range(-5, 10)])
    assert np.isfinite(middel).all() and np.isfinite(maks).all()       # today and tomorrow start before the run did
    s = vaer.spredning(*PUNKT[:2], [str(I_DAG + dt.timedelta(q)) for q in range(9)])
    assert all(np.isfinite(v).all() for v in s.values())               # day 0 has a class too


def test_a_run_older_than_24_hours_is_not_fresh(tmp_path, opptak):
    sent = dt.datetime(2027, 1, 1, 2, tzinfo=UTC)
    _, st = ecmwf.hent(Nett(opptak), tmp_path, sent, I_DAG)
    assert not st["ok"] and st["hentet"] is None and "24 hours" in st["feil"]


def test_a_newer_run_that_cannot_be_fetched_falls_back_and_says_since_when(tmp_path, opptak):
    o = med_12z(opptak)
    del o.ec["2026123112", "oper"]["24", "u850"]               # one step of the newest run never arrives
    _, st = ecmwf.hent(Nett(o), tmp_path, dt.datetime(2026, 12, 31, 20, tzinfo=UTC), I_DAG)
    assert not st["ok"] and st["utgitt"] == "2026-12-31T00:00:00Z"
    assert st["hentet"] == "2026-12-31T12:00:00Z"               # the old run was the newest at least until the new one started


# ───────── Throttling ─────────

class Bremset:
    """S3 answers 503 SlowDown; data.ecmwf.int works (or not)."""

    def __init__(self, transport, ogsaa_data=False):
        self.transport, self.ogsaa_data, self.kall = transport, ogsaa_data, []

    def __call__(self, metode, url, **kw):
        self.kall.append(url.startswith(ecmwf.S3))
        if url.startswith(ecmwf.S3) or self.ogsaa_data:
            return Svar(503, b"<Error><Code>SlowDown</Code></Error>")
        return self.transport(metode, url, **kw)


def test_on_503_it_backs_off_then_moves_to_the_other_host_and_stays(tmp_path, opptak):
    bremset, ventet = Bremset(opptak), []
    _, st = ecmwf.hent(Nett(bremset, sov=ventet.append), tmp_path, NA, I_DAG)
    assert st["ok"]
    assert len(ventet) >= 4 and all(a * 0.75 <= v <= a * 1.25 for v, a in zip(ventet, (2, 4, 8, 16)))
    assert sum(bremset.kall) < 30 < 100 < len(bremset.kall)     # a few tries on S3, then everything on the other host


def test_both_throttled_gives_up_quickly(tmp_path, opptak):
    bremset = Bremset(opptak, ogsaa_data=True)
    _, st = ecmwf.hent(Nett(bremset), tmp_path, NA, I_DAG)
    assert not st["ok"] and st["hentet"] is None and len(bremset.kall) <= 40


# ───────── A throttled S3 is not a 404 ─────────

K27 = dt.datetime(2026, 12, 27, 12, tzinfo=UTC)    # the recorded case (review phase-1-iter-1, F5)


class Kastet:
    """The run of 27 December 12z is on S3, but data.ecmwf.int no longer has it. `s3` is what S3 answers for it
    (None = the recording), for the first `ganger` requests."""

    def __init__(self, transport, s3: int | None = 503, ganger: float = float("inf")):
        self.transport, self.s3, self.ganger = transport, s3, ganger

    def __call__(self, metode, url, **kw):
        if "/20261227/12z/" in url:
            if url.startswith(ecmwf.DATA):
                return Svar(404)
            if self.s3 and self.ganger > 0:
                self.ganger -= 1
                return Svar(self.s3)
        return self.transport(metode, url, **kw)


@pytest.mark.parametrize("vert", [0, 1])          # S3 asked first, data.ecmwf.int asked first
def test_a_404_from_data_ecmwf_int_is_not_believed_for_an_old_run_when_s3_fails(opptak, vert):
    kastet = Kastet(opptak)
    klient = ecmwf.Klient(Nett(kastet), NA)
    klient.vert = vert
    for _ in range(4):                             # not stored, and never counted towards giving up
        with pytest.raises(ecmwf.Feil, match="HTTP 503"):
            klient.indeks(K27, "oper", "0")
    assert klient.indekser == {} and klient.paa_rad == 0
    kastet.s3 = None
    assert klient.indeks(K27, "oper", "0")


@pytest.mark.parametrize("vert", [0, 1])
def test_a_404_from_s3_still_means_the_file_does_not_exist(opptak, vert):
    klient = ecmwf.Klient(Nett(Kastet(opptak, s3=404)), NA)
    klient.vert = vert
    assert klient.indeks(K27, "oper", "0") is None and list(klient.indekser.values()) == [None]


@pytest.mark.parametrize("vert", [0, 1])
def test_up_to_48_hours_data_ecmwf_int_is_believed_when_s3_fails(opptak, vert):
    grense = K27 + dt.timedelta(hours=48)
    ung = ecmwf.Klient(Nett(Kastet(opptak)), grense)
    ung.vert = vert
    assert ung.indeks(K27, "oper", "0") is None and list(ung.indekser.values()) == [None]
    gammel = ecmwf.Klient(Nett(Kastet(opptak)), grense + dt.timedelta(seconds=1))
    gammel.vert = vert
    with pytest.raises(ecmwf.Feil):
        gammel.indeks(K27, "oper", "0")


def test_the_fields_of_a_throttled_step_do_not_each_wait_for_s3(opptak):
    ventet = []
    klient = ecmwf.Klient(Nett(Kastet(opptak), sov=ventet.append), NA)
    for navn in ecmwf.UVG:
        with pytest.raises(ecmwf.Feil):
            klient.felt(K27, "oper", "0", navn)
    assert len(ventet) == 4                        # one back-off sequence, then one try per field


def test_a_short_s3_throttle_does_not_cost_the_old_wind(tmp_path, opptak):
    ecmwf.hent(Nett(Kastet(opptak, ganger=6)), tmp_path, NA, I_DAG)
    felt = ecmwf.Lager(tmp_path / "ecmwf").les(K27)
    assert sum(("oper", steg, navn) in felt for steg in ("0", "6") for navn in ecmwf.UVG) >= 16


class Seig:
    """The run of 27 December 12z, step 0: data.ecmwf.int no longer has it, and S3 answers SlowDown to the first `ganger`
    requests for each byte range."""

    def __init__(self, transport, ganger: float):
        self.transport, self.ganger, self.kall = transport, ganger, {}

    def __call__(self, metode, url, **kw):
        if "/20261227/12z/" in url and url.endswith("-0h-oper-fc.grib2"):
            if url.startswith(ecmwf.DATA):
                return Svar(404)
            nokkel = kw["headers"]["Range"]
            self.kall[nokkel] = self.kall.get(nokkel, 0) + 1
            if self.kall[nokkel] <= self.ganger:
                return Svar(503)
        return self.transport(metode, url, **kw)


@pytest.mark.parametrize("ganger,hel", [(5, True), (float("inf"), False)])
def test_earlier_wind_that_s3_slowed_down_is_asked_for_once_more_with_back_off(tmp_path, opptak, capsys, ganger, hel):
    seig = Seig(opptak, ganger)
    vaer, st = ecmwf.hent(Nett(seig), tmp_path, NA, I_DAG)
    felt = ecmwf.Lager(tmp_path / "ecmwf").les(K27)
    assert all(("oper", "0", navn) in felt for navn in ecmwf.UVG) is hel
    assert st["ok"] and vaer.mangler == ([] if hel else ["vind:2026-12-28"]) and ("(0 earlier wind" in st["feil"]) is hel
    assert max(seig.kall.values()) <= 10                        # two back-off sequences at the very most
    assert ("ecmwf missing: 27 12z+0" in capsys.readouterr().out) is not hel


class SeigIndeks:
    """The same for the index of that file: SlowDown for the first `ganger` requests."""

    def __init__(self, transport, ganger: float):
        self.transport, self.ganger, self.kall = transport, ganger, 0

    def __call__(self, metode, url, **kw):
        if "/20261227/12z/" in url and url.endswith("-0h-oper-fc.index"):
            if url.startswith(ecmwf.DATA):
                return Svar(404)
            self.kall += 1
            if self.kall <= self.ganger:
                return Svar(503)
        return self.transport(metode, url, **kw)


@pytest.mark.parametrize("ganger,hel", [(15, True), (float("inf"), False)])
def test_a_throttled_index_gets_one_back_off_in_the_last_pass(tmp_path, opptak, ganger, hel):
    seig = SeigIndeks(opptak, ganger)                           # the first pass asks 13 times: 5, then once per field
    vaer, _ = ecmwf.hent(Nett(seig), tmp_path, NA, I_DAG)
    felt = ecmwf.Lager(tmp_path / "ecmwf").les(K27)
    assert all(("oper", "0", navn) in felt for navn in ecmwf.UVG) is hel and vaer.mangler == ([] if hel else ["vind:2026-12-28"])
    if not hel:
        assert seig.kall == 13 + 5                              # not 5 for each of the nine fields


# ───────── What was lost ─────────

def uten(tider):
    """The recording without the 850 hPa wind at these valid times (before the 31 December 00z run)."""
    o = Opptak(ROT / "pipeline")
    for t in tider:
        r = ecmwf.tolvte(t)
        del o.ec[f"{r:%Y%m%d%H}", "oper"][str(ecmwf.timer(t, r)), "u850"]
    return o


@pytest.mark.parametrize("dag,kl,etikett", [(28, 0, "2026-12-28"), (28, 6, "2026-12-29"), (24, 6, "2026-12-25"), (30, 6, "2026-12-31")])
def test_lost_wind_is_counted_on_the_06_to_06_label_it_belongs_to(tmp_path, dag, kl, etikett):
    vaer, _ = ecmwf.hent(Nett(uten([dt.datetime(2026, 12, dag, kl, tzinfo=UTC)])), tmp_path, NA, I_DAG)
    assert vaer.mangler == [f"vind:{etikett}"]


def test_the_wind_history_starts_at_06_utc_seven_days_back():
    tider = [r + dt.timedelta(hours=int(steg)) for r, _, steg, _ in ecmwf.historikk(K00, I_DAG)]
    assert min(tider) == dt.datetime(2026, 12, 24, 6, tzinfo=UTC)


def test_without_any_run_everything_counts_as_lost():
    assert ecmwf.Vaer(None, {}, {}).mangler == ["krav"]
    assert ecmwf.tapt(None, None, I_DAG) == ["krav"] + [f"vind:2026-12-{d}" for d in range(25, 32)]


# ───────── Neighbours in one request ─────────

def indeks_00z():
    """The real index lines of one step (cut), as (offset, length, name)."""
    linjer = [json.loads(x) for x in (ROT / "kilder" / "ecmwf" / "oper_00z_24h.index").read_text().splitlines()]
    return [(j["_offset"], j["_length"], j["param"] + j.get("levelist", "")) for j in linjer]


def test_messages_are_joined_across_small_gaps_and_never_past_8_mb():
    deler = indeks_00z()
    bolker = ecmwf.bolker(deler)
    assert sorted(d for b in bolker for d in b) == sorted(deler) and len(bolker) < len(deler)
    for b in bolker:
        assert b[-1][0] + b[-1][1] - b[0][0] <= ecmwf.MAKS_RANGE
        assert all(y[0] - (x[0] + x[1]) <= ecmwf.GAP for x, y in zip(b, b[1:]))
    for x, y in zip(bolker, bolker[1:]):          # a new request only when one of the two limits says so
        assert y[0][0] - sum(x[-1][:2]) > ecmwf.GAP or y[0][0] + y[0][1] - x[0][0] > ecmwf.MAKS_RANGE
    assert [len(b) for b in ecmwf.bolker([(0, 10, "a"), (10 + ecmwf.GAP, 10, "b"), (21 + 2 * ecmwf.GAP, 10, "c")])] == [2, 1]
    assert [len(b) for b in ecmwf.bolker([(0, 5_000_000, "a"), (5_000_000, 3_000_000, "b"), (8_000_000, 1, "c")])] == [2, 1]


class Odelegger:
    """Passes the recording on, but harms the first `ganger` range answers. Keeps the ranges asked for."""

    def __init__(self, transport, hva, ganger):
        self.transport, self.hva, self.ganger, self.ranger = transport, hva, ganger, []

    def __call__(self, metode, url, **kw):
        r = self.transport(metode, url, **kw)
        if not url.endswith(".grib2"):
            return r
        a, b = (int(x) for x in kw["headers"]["Range"].removeprefix("bytes=").split("-"))
        self.ranger.append(b - a + 1)
        if len(self.ranger) > self.ganger:
            return r
        if self.hva == "kort":                                    # the bucket sometimes sends short answers
            return Svar(206, r.content[:-7])
        n = len(r.content) // 3                                   # the middle one of three loses its end mark
        return Svar(206, r.content[:2 * n - 4] + b"0000" + r.content[2 * n:])


def tre_felt(klient):
    deler = [(*klient.plass(K00, "oper", "24", n), ("24", n)) for n in ("gh700", "gh850", "gh925")]          # neighbours in the recording
    deler.sort()
    assert len(ecmwf.bolker(deler)) == 1
    return deler, f"{ecmwf.stamme(K00, 'oper', '24')}.grib2"


def test_each_message_is_checked_and_only_the_broken_one_is_asked_for_again(opptak):
    o = Odelegger(opptak, "midten", 1)
    klient = ecmwf.Klient(Nett(o), NA)
    deler, sti = tre_felt(klient)
    ut = klient.bolk(K00, sti, deler)
    assert len(ut) == 3 and o.ranger == [3 * deler[0][1], deler[0][1]]
    for steg, navn in ut:
        assert np.array_equal(ut[steg, navn], opptak.ec["2026123100", "oper"][steg, navn])


def test_a_short_answer_is_asked_for_again_and_three_of_them_are_a_failure(opptak):
    o = Odelegger(opptak, "kort", 2)
    klient = ecmwf.Klient(Nett(o), NA)
    deler, sti = tre_felt(klient)
    assert len(klient.bolk(K00, sti, deler)) == 3 and len(o.ranger) == 3
    o = Odelegger(opptak, "kort", 3)
    klient = ecmwf.Klient(Nett(o), NA)
    with pytest.raises(ecmwf.Feil, match="no complete message"):
        klient.bolk(K00, sti, deler)
    assert len(o.ranger) == 3


# ───────── Decoding ─────────

GRIB = ROT / "kilder" / "ecmwf" / "grib"


@pytest.fixture
def lite_utsnitt(monkeypatch):
    """The recorded GRIB fields are cropped to 62.5-64 N, 8.75-11 E."""
    monkeypatch.setattr(ecmwf, "LA", np.arange(64.0, 62.49, -0.25))
    monkeypatch.setattr(ecmwf, "LO", np.arange(8.75, 11.01, 0.25))
    monkeypatch.setattr(ecmwf, "FORM", (len(ecmwf.LA), len(ecmwf.LO)))


def test_real_grib_decodes_and_the_wrong_field_is_refused(lite_utsnitt):
    pytest.importorskip("eccodes")
    u = (GRIB / "u850.grib2").read_bytes()
    ut = ecmwf.pakk_ut(ecmwf.dekod(u, K00, "24", "u850"), "u850")
    assert ut.shape == ecmwf.FORM and np.abs(ut).max() < 80
    for galt in (dict(kjoring=K12), dict(steg="30"), dict(navn="v850"), dict(navn="u700"), dict(navn="t850"),
                 dict(melding=u[:-10])):
        arg = {"melding": u, "kjoring": K00, "steg": "24", "navn": "u850"} | galt
        with pytest.raises(ecmwf.Feil):
            ecmwf.dekod(**arg)


def test_the_index_line_is_matched_on_type_level_and_step():
    linjer = [json.loads(x) for x in (ROT / "kilder" / "ecmwf" / "enfo_00z_240h_ep.index").read_text().splitlines()]
    es = ecmwf.i_indeks(linjer, "enfo", "162", "es_t850")
    assert (es["type"], es["param"], es["levelist"]) == ("es", "t", "850")          # never the mean
    p = ecmwf.i_indeks(linjer, "enfo", "96-120", "tpg10")
    assert (p["type"], p["param"], p["step"]) == ("ep", "tpg10", "96-120")
    assert ecmwf.i_indeks(linjer, "enfo", "150", "es_t850") is None
    oper = [json.loads(x) for x in (ROT / "kilder" / "ecmwf" / "oper_00z_24h.index").read_text().splitlines()]
    assert ecmwf.i_indeks(oper, "oper", "24", "gh700")["levelist"] == "700"
    assert ecmwf.i_indeks(oper, "oper", "30", "gh700") is None


def test_old_data_keeps_ageing_while_newer_runs_exist_but_cannot_be_read(tmp_path, opptak):
    _, st = ecmwf.hent(Nett(opptak), tmp_path, NA, I_DAG)
    assert st["hentet"] == NA_TEKST
    o = med_12z(opptak)                                        # the 12z run answers its index, but a field never comes
    del o.ec["2026123112", "oper"]["24", "u850"]
    neste = dt.datetime(2027, 1, 1, tzinfo=UTC)
    for strom in ("oper", "enfo"):                             # and so does the next day's 00z run
        o.ec["2027010100", strom] = {k: v for k, v in o.ec["2026123112", strom].items() if k != ("24", "u850")}
    for timer in (4, 9, 16, 22, 29, 37):
        sent = NA + dt.timedelta(hours=timer)
        _, st = ecmwf.hent(Nett(o), tmp_path, sent, sent.date() if sent < neste else dt.date(2027, 1, 1))
        assert not st["ok"] and st["hentet"] == NA_TEKST, timer


# ───────── Time ─────────

def test_a_source_that_hangs_is_given_up_within_its_budget():
    na = [1000.0]
    tidsgrenser = []

    def henger(metode, url, *, timeout, **kw):
        tidsgrenser.append(timeout)
        na[0] += timeout                                       # the request takes all the time it is given
        raise nettmodul.Nettfeil("ReadTimeout")

    def sov(sek):
        na[0] += sek

    for kilde, budsjett in nettmodul.FRIST.items():
        nett, start = Nett(henger, sov=sov, klokke=lambda: na[0]), na[0]
        for _ in range(50):                                    # however many requests the source module would make
            with pytest.raises(nettmodul.Feil):
                nett.hent(kilde, "GET", "u", forsok=5, timeout=90)
        assert na[0] - start <= budsjett + 0.001
    assert max(tidsgrenser) == 90 and min(tidsgrenser) > 0
    assert max(nettmodul.FRIST.values()) <= 450                # the sources run side by side; 12 minutes for the workflow


def test_a_hanging_ecmwf_gives_up_and_the_cache_is_used(tmp_path, opptak):
    ecmwf.hent(Nett(opptak), tmp_path, NA, I_DAG)
    na, kall = [0.0], []

    def henger(metode, url, *, timeout, **kw):
        kall.append(url)
        na[0] += timeout
        raise nettmodul.Nettfeil("ReadTimeout")

    nett = Nett(henger, sov=lambda s: na.__setitem__(0, na[0] + s), klokke=lambda: na[0])
    vaer, st = ecmwf.hent(nett, tmp_path, NA + dt.timedelta(hours=2), I_DAG)
    assert na[0] <= nettmodul.FRIST["ecmwf"] + 0.001 and len(kall) < 10
    assert not st["ok"] and st["hentet"] == NA_TEKST and np.isfinite(vaer.ved(*PUNKT)["u"]).any()


# ───────── The budget runs out ─────────

class Tregt:
    """The recording, but every request takes one second of a fake clock."""

    def __init__(self, transport):
        self.transport, self.na, self.urler = transport, 0.0, []

    def __call__(self, metode, url, **kw):
        self.na += 1
        self.urler.append(url)
        return self.transport(metode, url, **kw)

    def nett(self):
        return Nett(self, klokke=lambda: self.na)


def test_every_index_is_fetched_once_and_earlier_wind_comes_before_09_utc(tmp_path, opptak):
    urler = []

    def treg_indeks(metode, url, **kw):
        if url.endswith(".index"):
            urler.append(url)
            time.sleep(0.02)                                   # long enough for the other two threads to want it too
        return opptak(metode, url, **kw)

    ecmwf.hent(Nett(treg_indeks), tmp_path, NA, I_DAG)
    dobbelt = {u for u in urler if urler.count(u) > 1}
    assert urler and not dobbelt, sorted(dobbelt)[:5]
    _, ekstra = ecmwf.behov(K00, I_DAG)
    gamle = ecmwf.historikk(K00, I_DAG)
    assert ekstra[:len(gamle)] == gamle and gamle[0][:3] == (K00 - dt.timedelta(hours=12), "oper", "6")
    assert {f[2] for f in ekstra[len(gamle):]} == {"9", "33", "57", "81", "105", "129"}


@pytest.mark.parametrize("sekunder,ok", [(100, True), (50, False)])
def test_when_time_runs_out_the_status_says_so_and_the_next_run_goes_on(tmp_path, opptak, monkeypatch, sekunder, ok):
    """A cold run of the recording is about 140 requests, 75 of them for the required fields. 100: every required field,
    not all earlier wind. 50: not even the required ones."""
    monkeypatch.setitem(nettmodul.FRIST, "ecmwf", sekunder)
    tregt = Tregt(opptak)
    vaer, st = ecmwf.hent(tregt.nett(), tmp_path, NA, I_DAG)
    assert st["ok"] is ok and vaer.mangler and ("krav" in vaer.mangler) is not ok and st["feil"]
    if ok:
        assert "earlier wind" in st["feil"] and "(0 earlier" not in st["feil"] and "budget used up" in st["feil"]
    monkeypatch.setitem(nettmodul.FRIST, "ecmwf", 2000)
    neste = Tregt(opptak)
    vaer, st = ecmwf.hent(neste.nett(), tmp_path, NA, I_DAG)
    assert st["ok"] and vaer.mangler == [] and "(0 earlier wind" in st["feil"]
    assert len(neste.urler) < 140 - len(tregt.urler) + 40      # what the first run got is not fetched again


# ───────── The night before, for Vårføre ─────────

MARS = dt.date(2027, 3, 15)


def _netter(felt: list) -> set:
    """The (valid time) of the temperature and cloud fields at 00 and 06 UTC."""
    tider = (r + dt.timedelta(hours=int(s)) for r, strom, s, n in felt if strom == "oper" and n in ecmwf.TT)
    return {t for t in tider if t.hour in (0, 6)}


def test_night_fields_are_asked_for_in_season_only():
    for i_dag, antall in ((I_DAG, 0), (dt.date(2027, 2, 24), 4), (MARS, 9), (dt.date(2027, 8, 30), 2), (dt.date(2027, 9, 1), 0)):
        for time_ in (0, 12):
            krav, ekstra = ecmwf.behov(ecmwf.utc_kl(i_dag, time_), i_dag)
            netter = _netter(krav + ekstra)
            assert len(netter) == 2 * antall and all(t.month in range(3, 9) for t in netter)
    # today's night lies before a 12z run: it comes from the 00z run
    _, ekstra = ecmwf.behov(ecmwf.utc_kl(MARS, 12), MARS)
    k00 = ecmwf.utc_kl(MARS, 0)
    assert {(r, s) for r, _, s, n in ekstra if n == "tcc" and r + dt.timedelta(hours=int(s)) in (k00, ecmwf.utc_kl(MARS, 6))} == {(k00, "0"), (k00, "6")}


def i_mars(o: Opptak) -> Opptak:
    """The recording moved to March, with made-up ski-hour and night values: -5 and -3 C at 00 and 06 UTC under 20 and 40 % cloud,
    3 C at 12 UTC, and on the first day -1 C at 09 UTC."""
    ny = Opptak(ROT / "pipeline")
    ny.ec = {(f"{dt.datetime.strptime(r, '%Y%m%d%H') + (MARS - I_DAG):%Y%m%d%H}", strom): dict(felt) for (r, strom), felt in o.ec.items()}

    def flatt(verdi, navn):
        return ecmwf.pakk(np.full(ecmwf.FORM, float(verdi)), navn)

    k = ecmwf.utc_kl(MARS, 0)
    oper = ny.ec[f"{k:%Y%m%d%H}", "oper"]
    for d in range(9):
        for time_, temp, sky in ((0, -5, .2), (6, -3, .4), (12, 3, .5)):
            steg = str(24 * d + time_)
            for n in ecmwf.TT:
                oper[steg, n] = flatt(sky if n == "tcc" else temp + 273.15, n)
    for n in (*ecmwf.UVG, *ecmwf.TT):
        oper["9", n] = oper["12", n] if n in ecmwf.UVG else flatt(.5 if n == "tcc" else 272.15, n)
    return ny


def test_night_and_noon_values_on_march_data(tmp_path, opptak):
    vaer, st = ecmwf.hent(Nett(i_mars(opptak)), tmp_path, NA + (MARS - I_DAG), MARS)
    dager = [str(MARS + dt.timedelta(q)) for q in range(9)]
    d = vaer.dagvaer(vaer.ved(*PUNKT), dager)
    assert d["nattTemp"] == pytest.approx([-5] * 9) and d["nattSky"] == pytest.approx([30] * 9)
    assert d["temp12"] == pytest.approx([3] * 9) and d["temp"][:2] == pytest.approx([1, 3])     # temp averages 09 where it exists
    assert "at night" not in st["feil"]


def test_without_night_fields_the_values_are_missing_not_guessed(tmp_path, opptak):
    o = i_mars(opptak)
    for (_, strom), felt in o.ec.items():
        if strom == "oper":
            felt.pop(("6", "tcc"), None)                      # one field of the first night
    vaer, st = ecmwf.hent(Nett(o), tmp_path, NA + (MARS - I_DAG), MARS)
    d = vaer.dagvaer(vaer.ved(*PUNKT), [str(MARS), str(MARS + dt.timedelta(1))])
    assert np.isnan(d["nattSky"][0]) and d["nattSky"][1] == pytest.approx(30) and "1 at night" in st["feil"]
