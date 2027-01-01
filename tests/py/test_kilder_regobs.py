"""Regobs: what is kept, what is dropped, the five days, dead source and cache. No network."""
import datetime as dt
import json
from pathlib import Path

import jsonschema
import pytest

from pipeline.kilder import regobs
from pipeline.kilder.nett import Nett, Svar

ROT = Path(__file__).resolve().parents[2]
RAA = json.loads((ROT / "tests" / "fixtures" / "kilder" / "regobs" / "sok_14_dogn.json").read_text(encoding="utf-8"))
FEIL = json.loads((ROT / "tests" / "fixtures" / "kilder" / "regobs" / "feil.json").read_text(encoding="utf-8"))
SKJEMA = json.loads((ROT / "schema" / "kontrakt.schema.json").read_text(encoding="utf-8"))
UTC = dt.timezone.utc
NA = dt.datetime(2026, 12, 31, 15, 45, tzinfo=UTC)
I_DAG = dt.date(2026, 12, 31)


def post(nr=1, tid="2026-12-31T10:00:00+01:00", **sno):
    return {"RegId": nr, "DtObsTime": tid,
            "ObsLocation": {"Latitude": 62.6, "Longitude": 9.0, "Height": 940, "ForecastRegionTID": 3022},
            "SnowSurfaceObservation": {"SkiConditionsTID": 40, "SnowSurfaceTID": 102, "SnowSurfaceName": "Mye tørr løssnø (10-30cm)",
                                       "SnowDepth": 0.4, "NewSnowDepth24": 0.05} | sno}


class Svarer:
    def __init__(self, liste):
        self.liste, self.sporringer = liste, []

    def __call__(self, metode, url, *, data=None, **kw):
        assert (metode, url) == ("POST", regobs.URL)
        self.sporringer.append(data)
        side = self.liste[data["Offset"]:data["Offset"] + data["NumberOfRecords"]]
        return Svar(200, json.dumps(side, ensure_ascii=False).encode())


def hent(liste, mappe, na=NA, i_dag=I_DAG):
    return regobs.hent(Nett(Svarer(liste)), mappe, na, i_dag)


def test_units_times_rating_and_region(tmp_path):
    obs, st = hent([post()], tmp_path)
    assert obs == [{"id": 1, "tid": "2026-12-31T09:00:00Z", "lat": 62.6, "lon": 9.0, "hoyde": 940, "region": 3022, "fore": 4,
                    "overflate": "Mye tørr løssnø (10-30cm)", "nysno24": 5, "snodybde": 40,
                    "lenke": "https://www.regobs.no/Registration/1"}]
    assert st == {"id": "regobs", "ok": True, "hentet": "2026-12-31T15:45:00Z", "utgitt": None, "feil": None}


def test_the_question_is_five_days_of_snow_surface_in_our_regions(tmp_path):
    s = Svarer([post()])
    regobs.hent(Nett(s), tmp_path, NA, I_DAG)
    q = s.sporringer[0]
    assert (q["FromDtObsTime"][:10], q["ToDtObsTime"][:10]) == ("2026-12-27", "2026-12-31")
    assert q["SelectedRegions"] == [3018, 3019, 3020, 3021, 3022, 3023, 3024, 3025, 3028, 3043] and q["NumberOfRecords"] == 500


def test_no_name_text_or_photo_reaches_the_cache_or_the_file(tmp_path):
    p = post() | {"Observer": {"NickName": "HEMMELIG-1", "ObserverGuid": "HEMMELIG-2"}, "Attachments": [{"Url": "HEMMELIG-3"}],
                  "Summaries": [{"Text": "HEMMELIG-4"}]}
    p["ObsLocation"] = p["ObsLocation"] | {"LocationName": "HEMMELIG-5", "Title": "HEMMELIG-6"}
    p["SnowSurfaceObservation"] = p["SnowSurfaceObservation"] | {"Comment": "HEMMELIG-7"}
    obs, _ = hent([p], tmp_path)
    alt = (tmp_path / "regobs.json").read_text(encoding="utf-8") + json.dumps(regobs.fil(obs, [], "2026-12-31T15:45:00Z"))
    assert obs and "HEMMELIG" not in alt


def test_one_odd_record_does_not_empty_the_source(tmp_path):
    rare = [post(2, SnowDepth=40), post(3, SkiConditionsTID=7), post(4, tid="2026-12-31T10:00:00"), {"RegId": 5}, "tekst",
            post(6, SnowSurfaceTID=0, SkiConditionsTID=None, SnowDepth=None, NewSnowDepth24=None),     # nothing in it
            post(7) | {"SnowSurfaceObservation": None}]
    rare.append(post(8))
    rare[-1]["ObsLocation"]["ForecastRegionTID"] = 3007                                                # not our region
    obs, st = hent([post(1), *rare], tmp_path)
    assert [o["id"] for o in obs] == [1] and st["ok"] and st["feil"] == "4 records skipped as unreadable"
    _, st = hent(rare[:3], tmp_path)
    assert not st["ok"] and "could be read" in st["feil"]


def test_five_days_in_oslo_and_nothing_from_the_future(tmp_path):
    liste = [post(1, "2026-12-27T00:10:00+01:00"), post(2, "2026-12-26T23:50:00+01:00"), post(3, "2027-01-02T10:00:00+01:00"),
             post(4), post(4)]
    obs, _ = hent(liste, tmp_path)
    assert [o["id"] for o in obs] == [4, 1]                              # newest first, one per id


def test_more_than_one_page_is_fetched(tmp_path):
    s = Svarer([post(i) for i in range(1, 702)])
    obs, st = regobs.hent(Nett(s), tmp_path, NA, I_DAG)
    assert len(obs) == 701 and [q["Offset"] for q in s.sporringer] == [0, 500] and st["ok"]


@pytest.mark.parametrize("art", ["500", "429", "tidsavbrudd", "soppel", "tom"])
def test_a_dead_source_keeps_the_last_good_answer_for_five_days(tmp_path, art):
    hent([post(1, "2026-12-29T10:00:00+01:00"), post(2)], tmp_path)
    f = FEIL[art]

    def nede(*a, **k):
        if "exception" in f:
            raise regobs_nettfeil(f["exception"])
        return Svar(f["status"], f["body"].encode(), f.get("headers", {}))

    obs, st = regobs.hent(Nett(nede), tmp_path, NA + dt.timedelta(1), I_DAG + dt.timedelta(1))
    assert not st["ok"] and st["feil"] and st["hentet"] == "2026-12-31T15:45:00Z" and [o["id"] for o in obs] == [2, 1]
    obs, st = regobs.hent(Nett(nede), tmp_path, NA + dt.timedelta(3), I_DAG + dt.timedelta(3))
    assert [o["id"] for o in obs] == [2]                                 # the older one is past five days
    obs, st = regobs.hent(Nett(nede), tmp_path, NA + dt.timedelta(5), I_DAG + dt.timedelta(5))
    assert obs == [] and st["hentet"] is None and not st["ok"]
    obs, st = regobs.hent(Nett(nede), tmp_path / "tom", NA, I_DAG)
    assert obs == [] and st["hentet"] is None


def regobs_nettfeil(navn):
    from pipeline.kilder.nett import Nettfeil
    return Nettfeil(navn)


def test_nearest_published_places_within_10_km_and_the_contract(tmp_path):
    obs, _ = hent(RAA, tmp_path)
    assert obs and len(obs) < len(RAA)                                   # 14 days recorded, 5 kept
    steder = [{"id": "a", "lat": obs[0]["lat"] + 0.05, "lon": obs[0]["lon"]},       # 5.6 km
              {"id": "b", "lat": obs[0]["lat"] + 0.01, "lon": obs[0]["lon"]},       # 1.1 km
              {"id": "c", "lat": obs[0]["lat"] + 0.0901, "lon": obs[0]["lon"]}]     # 10.02 km: rounds to 10.0, still outside
    ut = regobs.fil(obs, steder, "2026-12-31T15:45:00Z")
    assert ut["observasjoner"][0]["naer"] == [{"sted": "b", "km": 1.1}, {"sted": "a", "km": 5.6}]
    jsonschema.Draft7Validator({"definitions": SKJEMA["definitions"], "$ref": "#/definitions/ObsFil"}).validate(ut)


# ───────── The season's ratings, for "Treffer vi?" ─────────

NA_VINTER = dt.datetime(2027, 1, 25, 6, 0, tzinfo=UTC)
DAG_VINTER = dt.date(2027, 1, 25)


def vurderinger(liste, mappe, na=NA_VINTER, i_dag=DAG_VINTER, **kw):
    s = Svarer(liste)
    ut, melding = regobs.hent_vurderinger(Nett(s), mappe, na, i_dag, **kw)
    return ut, melding, s.sporringer


def test_ratings_are_everything_rated_since_the_first_archive_day_without_names(tmp_path):
    uvurdert = post(3, "2027-01-10T10:00:00+01:00", SkiConditionsTID=None)
    med_navn = post(4, "2027-01-02T10:00:00+01:00") | {"Observer": {"NickName": "HEMMELIG-1"}}
    liste = [post(1, "2026-12-30T23:50:00+01:00"), post(2, "2026-12-31T00:10:00+01:00"), uvurdert, med_navn]
    ut, _, spurt = vurderinger(liste, tmp_path)
    assert [o["id"] for o in ut] == [4, 2] and all(tuple(o) == regobs.FELT and o["fore"] == 4 for o in ut)
    assert (spurt[0]["FromDtObsTime"][:10], spurt[0]["ToDtObsTime"][:10]) == ("2026-12-31", "2027-01-25")
    assert "HEMMELIG" not in (tmp_path / regobs.VURDERT).read_text(encoding="utf-8")
    assert not (tmp_path / "regobs.json").exists()                       # obs.json's own cache is another file


def test_ratings_are_asked_once_a_day_and_kept_when_regobs_is_down(tmp_path):
    liste = [post(1, "2027-01-02T10:00:00+01:00")]
    assert len(vurderinger(liste, tmp_path)[2]) == 1
    ut, _, spurt = vurderinger(liste, tmp_path, na=NA_VINTER + dt.timedelta(hours=9))
    assert spurt == [] and [o["id"] for o in ut] == [1]
    assert len(vurderinger(liste, tmp_path, na=NA_VINTER + dt.timedelta(1), i_dag=DAG_VINTER + dt.timedelta(1))[2]) == 1
    senere = {"na": NA_VINTER + dt.timedelta(3), "i_dag": DAG_VINTER + dt.timedelta(3)}
    ut, melding = regobs.hent_vurderinger(Nett(brudd={"regobs": "500"}), tmp_path, **senere)
    assert [o["id"] for o in ut] == [1] and "kept from 2027-01-26" in melding
    ut, _, spurt = vurderinger(liste, tmp_path, hent_ny=False, **senere)
    assert spurt == [] and [o["id"] for o in ut] == [1]
    for kw in ({}, {"hent_ny": False}):
        assert regobs.hent_vurderinger(Nett(brudd={"regobs": "tom"}), tmp_path / "ny", NA_VINTER, DAG_VINTER, **kw)[0] is None
