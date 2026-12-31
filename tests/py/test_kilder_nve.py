"""NVE: which day a value belongs to, what is not believed, which cell is used, and what the cache does. No network."""
import datetime as dt
import json
from pathlib import Path

import numpy as np
import pytest

from pipeline.kilder import nve
from pipeline.kilder.nett import Nett
from pipeline.kilder.opptak import Opptak

FX = Path(__file__).resolve().parents[1] / "fixtures" / "kilder" / "nve-gts"
NA = "2025-01-20T12:00:00Z"
CELLE = 813108


def les(navn):
    return json.loads((FX / f"{navn}.json").read_text(encoding="utf-8"))


def opptak(temaer: dict, start: str, hoyde: dict) -> Opptak:
    """The recorded transport around our own values, so they go through the same request and parsers as a live run."""
    o = Opptak.__new__(Opptak)
    o.nve = {"start": start, "hoyde": hoyde, "themes": temaer}
    return o


class Logg:
    def __init__(self, transport):
        self.transport, self.spurt = transport, []

    def __call__(self, metode, url, **kw):
        self.spurt.append(kw.get("data"))
        return self.transport(metode, url, **kw)


# ───────── The 06 UTC day ─────────

def serie_fra_dogn(tmp_path):
    """The daily series of the January 2025 storm as it arrives in `inn`: through nve.hent and velg_celle."""
    rr, tm = (les(f"dogn_{t}")["CellTimeSeries"][0]["Data"] for t in ("rr", "tm"))
    temaer = {t: {str(CELLE): rr} for t in nve.TEMAER}
    temaer["tm"] = {str(CELLE): tm}
    data, status = nve.hent(Nett(opptak(temaer, "2025-01-01", {str(CELLE): 1044})), tmp_path, [CELLE], dt.date(2025, 1, 20), NA)
    assert status["ok"]
    celle, z, serie = nve.velg_celle(data, [CELLE])
    assert (celle, z) == (CELLE, 1044)
    return dict(zip(data.datoer(), serie["rr"])), dict(zip(data.datoer(), serie["tm"]))


def tre_timer(tema):
    d = les(f"dogn_{tema}3h")
    t0 = dt.datetime.strptime(d["StartDate"], "%d.%m.%Y %H:%M")
    return {t0 + dt.timedelta(hours=3 * i): v for i, v in enumerate(d["CellTimeSeries"][0]["Data"]) if v < 65535}


def avvik(serie: dict, biter: dict, forste_time: int, samle) -> float:
    """Mean |daily value of label D - eight 3-hourly values starting `forste_time` hours from D 00:00|."""
    ut = []
    for dato, v in serie.items():
        start = dt.datetime.fromisoformat(dato) + dt.timedelta(hours=forste_time)
        vindu = [biter.get(start + dt.timedelta(hours=3 * k)) for k in range(8)]
        if np.isfinite(v) and None not in vindu:
            ut.append(abs(samle(vindu) - v))
    assert len(ut) > 20
    return sum(ut) / len(ut)


@pytest.mark.parametrize("tema,samle", [("rr", sum), ("tm", lambda x: sum(x) / len(x))])
def test_label_d_is_the_24_hours_ending_06_utc_on_d(tmp_path, tema, samle):
    rr, tm = serie_fra_dogn(tmp_path)
    serie, biter = rr if tema == "rr" else tm, tre_timer(tema)
    # NVE stamps a 3-hour block either at its start or its end, so D-1 06 -> D 06 begins at -18 h or -15 h from D 00.
    feil = {h: avvik(serie, biter, h, samle) for h in range(-42, 25, 3)}
    riktig = min(feil, key=feil.get)
    assert riktig in (-18, -15)
    for galt in (riktig - 24, riktig + 24, riktig + 18):    # a day early, a day late, a 00-00 day
        assert feil[galt] > 1.5 * feil[riktig]


def test_one_day_shift_in_our_series_would_be_seen(tmp_path):
    rr, _ = serie_fra_dogn(tmp_path)
    biter = tre_timer("rr")
    datoer = list(rr)
    riktig = min(avvik(rr, biter, h, sum) for h in (-18, -15))
    for skift in (-1, 1):
        skjev = {d: rr[datoer[i + skift]] for i, d in enumerate(datoer) if 0 <= i + skift < len(datoer)}
        assert min(avvik(skjev, biter, h, sum) for h in (-18, -15)) > 2 * riktig
    assert rr["2025-01-18"] == les("dogn_rr")["CellTimeSeries"][0]["Data"][17]      # index i is 1 January + i


# ───────── Bad values and the choice of cell ─────────

def blokk_med(tm9: list, hoyder, datoer=nve.TILBAKE + nve.FRAM + 1):
    data = nve.NveData(dt.date(2026, 11, 16))
    celler = list(range(100, 109))
    for c, tm, z in zip(celler, tm9, hoyder):
        data.hoyde[c] = z
        for t in nve.TEMAER:
            data.serier[t][c] = np.ones(datoer)
        data.serier["tm"][c] = np.asarray(tm, float)
    return data, celler


# Kartverket's Skarven (Nordmore) as the prototype had it, and NVE's forecast of 31 December for the 3 x 3 cells around it.
SKARVEN = [1167743, 1166548, 1165353, 1167744, 1166549, 1165354, 1167745, 1166550, 1165355]


def skarven(tmp_path):
    """The real block, all nine cells: much of it is wrong, not one cell."""
    o = frosset()
    data, _ = nve.hent(Nett(o), tmp_path, SKARVEN, dt.date(2026, 12, 31), "2026-12-31T15:45:00Z")
    return data, nve.velg_celle(data, SKARVEN)


def test_the_minus_56_by_skarven_is_not_believed(tmp_path):
    data, (celle, z, serie) = skarven(tmp_path)
    assert min(frosset().nve["themes"]["tm"]["1165354"][-10:]) == -55.9        # NVE's answer; the prototype used this cell
    assert np.nanmin(data.serier["tm"][1165354]) >= -45                         # outside the limits: gone at the fetch
    assert celle not in (1165354, 1166549, None) and np.nanmin(serie["tm"]) > -45
    gjenskapt = {c["CellIndex"]: min(c["Data"]) for c in les("skarven_tm_gjenskapt")["CellTimeSeries"]}
    assert gjenskapt[1165354] == -55.9


@pytest.mark.xfail(strict=True, reason="KNOWN LIMIT: 8 of the 9 cells are wrong on 3-6 January, so their median is too, "
                                       "and 1166550 (-41.1 C) is within 20 K of it. Needs a decision, not a tuned limit.")
def test_no_implausible_temperature_is_left_at_skarven(tmp_path):
    _, (_, _, serie) = skarven(tmp_path)
    assert np.nanmin(serie["tm"]) > -30


def test_a_cell_with_a_hole_gives_way_to_the_next_highest_and_a_national_hole_does_not():
    n = nve.TILBAKE + nve.FRAM + 1
    data, blokk = blokk_med([np.full(n, -5.0)] * 9, [900, 1100, 1000, 800, 700, 600, 500, 400, 300])
    data.serier["sd"][blokk[1]][10] = np.nan
    assert nve.velg_celle(data, blokk)[0] == blokk[2]
    for c in blokk:                                        # label +9 missing everywhere: the cell is still used
        data.serier["rr"][c][-1] = np.nan
    celle, _, serie = nve.velg_celle(data, blokk)
    assert celle == blokk[2] and np.isnan(serie["rr"][-1])
    for c in blokk:
        data.serier["rr"][c][20 + c % 9] = np.nan          # every cell has its own hole
    celle, z, serie = nve.velg_celle(data, blokk)
    assert celle is None and np.isnan(z) and np.isnan(serie["rr"]).all()


def test_a_sea_cell_splits_the_batch_and_the_land_cells_survive(tmp_path):
    rr = les("dogn_rr")["CellTimeSeries"][0]["Data"]
    temaer = {t: {str(CELLE): rr} for t in nve.TEMAER}
    data, status = nve.hent(Nett(opptak(temaer, "2025-01-01", {str(CELLE): 1044})), tmp_path, [1, CELLE, 2],
                            dt.date(2025, 1, 20), NA)
    assert status["ok"] and list(data.hoyde) == [CELLE] and data.tomme == {1, 2}


# ───────── Cache and freshness ─────────

def frosset(siste: str | None = None):
    """The pipeline recording, optionally with every value after `siste` removed."""
    o = Opptak(Path(__file__).resolve().parents[1] / "fixtures" / "pipeline")
    if siste:
        n = (dt.date.fromisoformat(siste) - dt.date.fromisoformat(o.nve["start"])).days + 1
        o.nve["themes"] = {t: {c: v[:n] for c, v in celler.items()} for t, celler in o.nve["themes"].items()}
    return o


def test_history_is_cached_and_a_dead_source_keeps_the_old_stamp(tmp_path):
    o = frosset()
    celler = [int(c) for c in list(o.nve["hoyde"])[:9]]
    i_dag = dt.date(2026, 12, 31)
    logg = Logg(o)
    forste, status = nve.hent(Nett(logg), tmp_path, celler, i_dag, "2026-12-31T07:00:00Z")
    assert status["ok"] and {s["StartDate"] for s in logg.spurt} == {"2026-11-16"} and {s["EndDate"] for s in logg.spurt} == {"2027-01-09"}
    logg.spurt.clear()
    andre, _ = nve.hent(Nett(logg), tmp_path, celler, i_dag, "2026-12-31T15:00:00Z")
    assert {s["StartDate"] for s in logg.spurt} == {"2026-12-21"}           # only the last 10 days and the forecast
    for t in nve.TEMAER:
        for c in celler:
            np.testing.assert_allclose(andre.serier[t][c], forste.serier[t][c])
    dod, status = nve.hent(Nett(o, {"nve-gts": "tidsavbrudd"}), tmp_path, celler, i_dag, "2027-01-01T07:00:00Z")
    assert not status["ok"] and status["hentet"] == "2026-12-31T15:00:00Z" and "ConnectTimeout" in status["feil"]
    np.testing.assert_allclose(dod.serier["rr"][celler[0]], forste.serier["rr"][celler[0]])
    neste, status = nve.hent(Nett(o, {"nve-gts": "500"}), tmp_path, celler, i_dag + dt.timedelta(1), "2027-01-01T07:00:00Z")
    assert neste.datoer()[0] == "2026-11-17" and neste.serier["rr"][celler[0]][0] == forste.serier["rr"][celler[0]][1]


@pytest.mark.parametrize("siste,ok", [("2027-01-09", True), ("2027-01-08", True), ("2027-01-07", False)])
def test_the_fetch_counts_only_when_it_reaches_today_plus_8(tmp_path, siste, ok):
    o = frosset(siste)
    celler = [int(c) for c in list(o.nve["hoyde"])[:9]]
    data, status = nve.hent(Nett(o), tmp_path, celler, dt.date(2026, 12, 31), "2026-12-31T15:00:00Z")
    assert status["ok"] is ok and status["hentet"] == ("2026-12-31T15:00:00Z" if ok else None)
    assert str(data.siste("rr")) == siste
