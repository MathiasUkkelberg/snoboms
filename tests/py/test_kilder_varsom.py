"""Varsom: warned, tendency, not assessed, outside Norway and missing stay apart, and a warning never moves to another
day. No network."""
import datetime as dt
import json
from pathlib import Path

import pytest

from pipeline.kilder import varsom
from pipeline.kilder.nett import Nett
from pipeline.kilder.opptak import Opptak

FX = Path(__file__).resolve().parents[1] / "fixtures"
I_DAG = dt.date(2026, 12, 31)


def les(navn):
    return json.loads((FX / "kilder" / "varsom" / f"{navn}.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="module")
def opptak():
    return Opptak(FX / "pipeline")


def status_per_dag(data, region, i_dag, antall=4):
    return [varsom.fare(data, region, str(i_dag + dt.timedelta(q)), i_dag) for q in range(antall)]


def test_the_five_answers_stay_apart(tmp_path, opptak):
    data, st = varsom.hent(Nett(opptak), tmp_path, [3022, 3020], I_DAG, "2026-12-31T15:45:00Z")
    assert st["ok"] and st["hentet"] == "2026-12-31T15:45:00Z" and st["utgitt"] == "2026-12-31T14:36:39Z"
    a = status_per_dag(data, 3022, I_DAG)
    assert [f["status"] for f in a] == ["varslet", "varslet", "tendens", "ikke-vurdert"]
    assert [f["niva"] is None for f in a] == [False, False, False, True] and a[3]["publisert"] is None
    assert a[0]["publisert"] == "2026-12-30T14:37:05Z"                  # Oslo wall time -> UTC
    assert all(f["status"] == "ikke-vurdert" and f["niva"] is None for f in status_per_dag(data, 3020, I_DAG, 9))
    assert varsom.fare(data, None, str(I_DAG), I_DAG) == {"status": "utenfor-norge", "niva": None, "region": None,
                                                          "publisert": None, "lenke": varsom.SVERIGE_LENKE}


def test_a_cached_warning_is_only_used_for_its_own_date(tmp_path, opptak):
    varsom.hent(Nett(opptak), tmp_path, [3022], I_DAG, "2026-12-31T15:45:00Z")
    dod = Nett(opptak, {"varsom": "500"})
    imorgen = I_DAG + dt.timedelta(1)
    data, st = varsom.hent(dod, tmp_path, [3022], imorgen, "2027-01-01T15:45:00Z")
    assert not st["ok"] and st["hentet"] == "2026-12-31T15:45:00Z"
    # 1 January was published, 2 January only as a tendency: both kept under their own dates
    assert [f["status"] for f in status_per_dag(data, 3022, imorgen, 3)] == ["varslet", "tendens", "ikke-vurdert"]
    # the run on 2 January has nothing for tomorrow: missing, not "not assessed", and never yesterday's level
    sent = I_DAG + dt.timedelta(9)
    data, st = varsom.hent(dod, tmp_path, [3022], sent, "2027-01-09T15:45:00Z")
    assert [f["status"] for f in status_per_dag(data, 3022, sent, 4)] == ["mangler", "mangler", "ikke-vurdert", "ikke-vurdert"]
    assert all(f["niva"] is None for f in status_per_dag(data, 3022, sent, 4)) and st["hentet"] is None


@pytest.mark.parametrize("art", ["500", "tidsavbrudd", "soppel", "tom"])
def test_dead_without_cache(tmp_path, opptak, art):
    data, st = varsom.hent(Nett(opptak, {"varsom": art}), tmp_path, [3022], I_DAG, "2026-12-31T15:45:00Z")
    assert not st["ok"] and st["hentet"] is None and st["feil"]
    assert [f["status"] for f in status_per_dag(data, 3022, I_DAG, 3)] == ["mangler", "mangler", "ikke-vurdert"]


def test_an_answer_for_another_region_or_without_a_level_is_not_read():
    post = les("normal_3022_1")[0]
    for endre in ({"RegionId": 3023}, {"DangerLevel": 2}, {"DangerLevel": "6"}, {"IsTendency": None}, {"ValidFrom": "i går"},
                  {"PublishTime": None}):
        assert varsom.les_post(post | endre, 3022) is None
    assert varsom.les_post(post, 3022)[0] == post["ValidFrom"][:10]


def test_high_danger_and_texts_as_published():
    data = {3022: {"nb": varsom.tolk(les("hoy_fare_3022_1"), 3022), "en": {}}}
    f = varsom.fare(data, 3022, "2025-03-03", dt.date(2025, 3, 3))
    assert f["status"] == "varslet" and f["niva"] == 4
    raa = data[3022]["nb"]["2025-03-03"]
    t = varsom.tekst(raa)
    assert t["hovedbudskap"] == raa["MainText"] and len(t["problemer"]) == len(raa["AvalancheProblems"])


@pytest.mark.parametrize("fil,region,ventet", [
    ("hoydekode2_3018_1", 3018, {"type": "under", "til": 200}),
    ("hoydekode3_3022_1", 3022, {"type": "over-og-under", "over": 1100, "under": 700}),
    ("hoydekode4_3018_1", 3018, {"type": "mellom", "fra": 500, "til": 1000}),
])
def test_height_fill_codes(fil, region, ventet):
    baand = [varsom.hoydeband(p) for v in les(fil) for p in v.get("AvalancheProblems") or [] if p["ExposedHeightFill"] != 1]
    assert ventet in baand
    assert varsom.hoydeband({"ExposedHeightFill": 0, "ExposedHeight1": 0, "ExposedHeight2": 0}) is None


def test_no_text_for_a_day_that_was_not_assessed(tmp_path, opptak):
    data, _ = varsom.hent(Nett(opptak), tmp_path, [3020, 3022], I_DAG, "2026-12-31T15:45:00Z")
    fil = varsom.fil(data, [str(I_DAG + dt.timedelta(q)) for q in range(9)], I_DAG, "2026-12-31T15:45:00Z")
    b, a = fil["regioner"]
    assert (b["id"], b["type"], a["type"]) == (3020, "B", "A")
    assert all(d["nb"] is None and d["en"] is None and d["varselId"] is None for d in b["dager"])
    assert a["dager"][0]["nb"]["hovedbudskap"] and a["dager"][0]["en"] and a["dager"][4]["nb"] is None
