"""The whole pipeline offline: contract, repeatability, dead sources, the ranking table, the archive. Also the
transport. No network."""
import datetime as dt
import json
import threading
import time
from pathlib import Path

import jsonschema
import numpy as np
import pytest

from pipeline import kjor
from pipeline.kilder import nett as nettmodul
from pipeline.kilder.nett import Feil, Nett, Svar
from pipeline.kilder.opptak import Opptak

ROT = Path(__file__).resolve().parents[2]
OPPTAK = ROT / "tests" / "fixtures" / "pipeline"
NA = "2026-12-31T15:45:00Z"
SKJEMA = json.loads((ROT / "schema" / "kontrakt.schema.json").read_text(encoding="utf-8"))
TYPER = {"meta": "Meta", "prognose": "Prognose", "varsom": "VarsomFil", "obs": "ObsFil", "treff": "Treff", "omrader": "OmraderFil"}


@pytest.fixture(autouse=True, scope="module")
def uten_arkivmappe():
    """An offline run reads <opptak>/arkiv unless the environment says otherwise."""
    with pytest.MonkeyPatch.context() as m:
        m.delenv("SNOBOMS_LES_ARKIV", raising=False)
        yield


def valider(obj, type_):
    skjema = {"definitions": SKJEMA["definitions"]}
    skjema |= {"type": "array", "items": {"$ref": "#/definitions/Sted"}} if type_ == "Sted" else {"$ref": f"#/definitions/{type_}"}
    jsonschema.Draft7Validator(skjema).validate(obj)


def kjoer(ut: Path, *ekstra: str) -> int:
    return kjor.main(["--ut", str(ut), "--opptak", str(OPPTAK), "--na", NA, *ekstra])


def les(ut: Path, navn: str):
    return json.loads((ut / f"{navn}.json").read_text(encoding="utf-8"))


def valider_profiler(ut: Path) -> dict:
    """{id: Profil}, each one checked."""
    profiler = {f.stem: les(ut, f"profil/{f.stem}") for f in sorted((ut / "profil").glob("*.json"))}
    for i, p in profiler.items():
        valider(p, "Profil")
        assert p["id"] == i
    return profiler


def innhold(mappe: Path) -> dict:
    return {str(f.relative_to(mappe)): f.read_bytes() for f in sorted(mappe.rglob("*")) if f.is_file()}


@pytest.fixture(scope="module")
def normal(tmp_path_factory):
    mappe = tmp_path_factory.mktemp("normal")
    t0 = time.monotonic()
    assert kjoer(mappe / "data", "--arkiv", str(mappe / "arkiv")) == 0
    return mappe, time.monotonic() - t0


def test_output_follows_the_contract_and_holds_approved_places_only(normal):
    ut = normal[0] / "data"
    for navn, type_ in TYPER.items():
        valider(les(ut, navn), type_)
    steder = les(ut, "steder")
    valider(steder, "Sted")
    assert steder and all(s["status"] == "godkjent" and "merknad" not in s for s in steder)
    prognose, meta, v = les(ut, "prognose"), les(ut, "meta"), les(ut, "varsom")
    assert set(prognose["steder"]) == {s["id"] for s in steder}
    assert meta["fixture"] is True and [k["id"] for k in meta["kilder"]] == ["nve-gts", "ecmwf", "varsom", "regobs"]
    assert meta["kjort"] == prognose["kjort"] == v["kjort"] == NA
    assert prognose["dager"][0] == "2026-12-31" and len(prognose["dager"]) == 9
    with np.load(OPPTAK / "celler.npz") as c:                    # every region with cells too
        celleregioner = {int(r) for r in c["region"]} - {9001}
    omraderegioner = {o["region"] for o in les(ut, "omrader")["omrader"]} - {9001}
    assert {r["id"] for r in v["regioner"]} == {s["varsomRegion"] for s in steder if s["varsomRegion"]} | celleregioner | omraderegioner
    valider(les(ut, "celler"), "CellerMeta")
    dager = [d for s in prognose["steder"].values() for d in s["dager"]]
    assert all(d["sjanse"] is not None and d["sprik"] and d["vind"] is not None and d["temp"] is not None for d in dager)


def test_every_place_has_a_profile_that_adds_up_to_its_depth(normal):
    ut = normal[0] / "data"
    prognose, profiler = les(ut, "prognose"), valider_profiler(ut)
    assert set(profiler) == {s["id"] for s in les(ut, "steder")}
    forste = dt.date.fromisoformat(prognose["dager"][0])
    for i, p in profiler.items():
        assert p["kjort"] == NA
        assert [d["dato"] for d in p["dager"]] == [str(forste + dt.timedelta(q)) for q in range(-6, 9)]
        for lag, dag in zip(p["dager"][6:], prognose["steder"][i]["dager"]):     # also catches a shift of a day
            assert lag["dato"] == dag["dato"] and round(sum(x["cm"] for x in lag["lag"]), 6) == dag["sale"]


def test_areas_count_every_place_that_is_not_rejected_and_carry_varsoms_names(normal):
    ut = normal[0] / "data"
    fil, v = les(ut, "omrader"), les(ut, "varsom")
    assert fil["kjort"] == NA
    fakta = json.loads((OPPTAK / "steder.json").read_text(encoding="utf-8"))
    terreng = {t["id"]: t for t in json.loads((OPPTAK / "steder-terreng.json").read_text(encoding="utf-8"))}
    antall = {}
    for f in fakta:
        if f["status"] != "avvist" and f["id"] in terreng:
            region = terreng[f["id"]]["varsomRegion"] if f["land"] == "NO" else 9001
            antall[region] = antall.get(region, 0) + 1
    navn = {r["id"]: r["navn"] for r in v["regioner"]} | {9001: "Sverige"}
    assert {o["region"]: (o["navn"], o["antall"]) for o in fil["omrader"]} == {r: (navn[r], n) for r, n in antall.items() if n >= 3}
    assert 9001 in antall and sum(antall.values()) > len(les(ut, "steder"))      # Sweden, and places that are only `sjekkes`


@pytest.mark.parametrize("funksjon,borte", [("lag_profil", "profil"), ("lag_omrader", "omrader.json")])
def test_a_crash_in_the_profiles_or_areas_leaves_them_out_and_nothing_else(tmp_path, monkeypatch, capsys, funksjon, borte):
    def krasj(*a):
        raise KeyError("x")

    monkeypatch.setattr(kjor.m, funksjon, krasj)
    assert kjoer(tmp_path / "data") == 0
    assert not (tmp_path / "data" / borte).exists() and "left out: KeyError" in capsys.readouterr().err
    assert {"prognose.json", "celler.json"} <= {f.name for f in (tmp_path / "data").iterdir()}
    assert (tmp_path / "data" / ("omrader.json" if borte == "profil" else "profil")).exists()


def test_web_normal_is_this_output(normal):
    """Everyone builds on tests/fixtures/web/normal/. Regenerate it (see lag_web.py) when the model or a source changes."""
    assert innhold(normal[0] / "data") == innhold(ROT / "tests" / "fixtures" / "web" / "normal")


def test_two_runs_are_byte_identical_and_quick(normal, tmp_path):
    assert kjoer(tmp_path / "data", "--arkiv", str(tmp_path / "arkiv")) == 0
    assert innhold(tmp_path / "data") == innhold(normal[0] / "data")
    assert innhold(tmp_path / "arkiv") == innhold(normal[0] / "arkiv")
    assert normal[1] < 30


def test_the_archive_has_every_place_and_only_approved_ones_are_ranked(normal, tmp_path):
    fil = normal[0] / "arkiv" / "2026" / "2026-12-31.json"
    dag = json.loads(fil.read_text(encoding="utf-8"))
    valider(dag, "ArkivDag")
    fakta = {f["id"]: f for f in json.loads((OPPTAK / "steder.json").read_text(encoding="utf-8"))}
    assert set(dag["steder"]) == {i for i, f in fakta.items() if f["status"] != "avvist"}
    ikke = [i for i in dag["steder"] if fakta[i]["status"] != "godkjent"]
    assert ikke and not any(any(dag["steder"][i]["rangert"]) for i in ikke)
    for i, p in les(normal[0] / "data", "prognose")["steder"].items():
        for modus in ("blatur", "stormdag", "varfore"):
            assert dag["steder"][i][modus] == [d["modus"][modus] for d in p["dager"]]
    assert all(len(dag["steder"][ikke[0]][k]) == 9 for k in ("score", "sjanse", "losSno", "niva", "rangert", "sprik"))
    foer = fil.read_bytes()
    assert kjoer(tmp_path / "data", "--arkiv", str(normal[0] / "arkiv")) == 0 and fil.read_bytes() == foer   # never overwritten


@pytest.mark.parametrize("art", ["500", "tidsavbrudd", "soppel", "tom"])
@pytest.mark.parametrize("kilde", ["nve-gts", "ecmwf", "varsom", "regobs"])
def test_a_dead_source_with_and_without_cache(tmp_path, kilde, art):
    cache, ut = tmp_path / "cache", tmp_path / "data"
    assert kjoer(ut, "--cache", str(cache)) == 0
    assert kjoer(ut, "--cache", str(cache), "--brudd", f"{kilde}={art}", "--arkiv", str(tmp_path / "a")) == 0
    st = {k["id"]: k for k in les(ut, "meta")["kilder"]}
    assert not st[kilde]["ok"] and st[kilde]["hentet"] == NA and st[kilde]["feil"]
    assert all(s["ok"] for i, s in st.items() if i != kilde)
    assert (tmp_path / "a").exists() == (kilde != "nve-gts")     # old NVE data is not archived as today's forecast

    ny = tmp_path / "uten"
    kode = kjoer(ny, "--brudd", f"{kilde}={art}")
    if kilde == "nve-gts":
        assert kode == 1 and not ny.exists()
        return
    assert kode == 0
    valider(les(ny, "omrader"), "OmraderFil")
    assert valider_profiler(ny)
    st = {k["id"]: k for k in les(ny, "meta")["kilder"]}
    assert st[kilde]["hentet"] is None
    steder = {s["id"]: s for s in les(ny, "steder")}
    for i, p in les(ny, "prognose")["steder"].items():
        for q, d in enumerate(p["dager"]):
            if kilde == "ecmwf" and q >= 5:                      # NVE's wind stops at day 4
                assert d["sjanse"] is None and not d["rangering"]["rangert"]
            if kilde == "varsom" and steder[i]["land"] == "NO":
                assert d["fare"]["status"] == ("mangler" if q < 2 else "ikke-vurdert") and d["fare"]["niva"] is None
                assert q >= 2 or d["rangering"] == {"rangert": False, "hvorforIkke": "mangler-varsel"}


def test_the_morning_run_does_not_archive_incomplete_ecmwf_data_but_the_afternoon_run_does(tmp_path, monkeypatch, capsys):
    ekte = Opptak.__init__

    def hull(self, mappe):
        ekte(self, mappe)
        del self.ec["2026123012", "oper"]["6", "u850"]                 # one field of today's wind

    morgen = ["--opptak", str(OPPTAK), "--na", "2026-12-31T07:40:00Z", "--arkiv", str(tmp_path / "arkiv")]
    with monkeypatch.context() as m:
        m.setattr(Opptak, "__init__", hull)
        assert kjor.main(["--ut", str(tmp_path / "data"), *morgen]) == 0
        assert not (tmp_path / "arkiv").exists() and "ECMWF data is incomplete" in capsys.readouterr().out
        assert kjoer(tmp_path / "data", "--arkiv", str(tmp_path / "arkiv")) == 0       # 16:45 in Norway
        assert (tmp_path / "arkiv" / "2026" / "2026-12-31.json").exists()
        assert les(tmp_path / "data", "meta")["kilder"][1]["ok"]
    (tmp_path / "arkiv" / "2026" / "2026-12-31.json").unlink()
    assert kjor.main(["--ut", str(tmp_path / "data"), *morgen]) == 0                   # complete: the morning run writes
    assert (tmp_path / "arkiv" / "2026" / "2026-12-31.json").exists()


# One wind field per label of 25-31 December, each before the run of 31 December 00z.
TAP = {d: (f"202612{d - 1}12", "0") for d in range(25, 32)}


@pytest.mark.parametrize("felt,mangler,skrives", [
    ([], [], True),
    ([TAP[d] for d in (25, 26, 27, 28)], [f"vind:2026-12-{d}" for d in (25, 26, 27, 28)], True),
    ([TAP[d] for d in (25, 26, 27, 28, 29)], [f"vind:2026-12-{d}" for d in (25, 26, 27, 28, 29)], False),
    ([TAP[31]], ["vind:2026-12-31"], False),
    ([("2026123100", "48")], ["krav"], False),
], ids=["nothing", "four earlier", "five earlier", "today", "required"])
def test_what_the_morning_archive_may_lack(tmp_path, monkeypatch, capsys, felt, mangler, skrives):
    ekte = Opptak.__init__

    def hull(self, mappe):
        ekte(self, mappe)
        for kjoring, steg in felt:
            del self.ec[kjoring, "oper"][steg, "u850"]

    monkeypatch.setattr(Opptak, "__init__", hull)
    cache = ["--cache", str(tmp_path / "cache")]
    assert kjoer(tmp_path / "data", *cache) == 0         # keeps the rest of a run that lacks a required field
    capsys.readouterr()
    for na, ventet in (("2026-12-31T07:40:00Z", skrives), (NA, True)):          # 08:40 and 16:45 in Norway
        arkiv = tmp_path / na[11:13]
        assert kjor.main(["--ut", str(tmp_path / "data"), "--opptak", str(OPPTAK), "--na", na, "--arkiv", str(arkiv), *cache]) == 0
        ut = capsys.readouterr().out
        fil = arkiv / "2026" / "2026-12-31.json"
        assert fil.exists() is ventet, ut
        assert ("archive: not written" in ut) is not ventet
        assert all(x in ut.split("archive: ", 1)[1] for x in mangler)
        if ventet:
            dag = json.loads(fil.read_text(encoding="utf-8"))
            assert dag["mangler"] == mangler
            valider(dag, "ArkivDag")


def test_without_label_plus_9_day_8_has_no_number(tmp_path, monkeypatch):
    ekte = Opptak.__init__

    def kort(self, mappe):
        ekte(self, mappe)
        n = (dt.date(2027, 1, 8) - dt.date.fromisoformat(self.nve["start"])).days + 1
        self.nve["themes"] = {t: {c: v[:n] for c, v in celler.items()} for t, celler in self.nve["themes"].items()}

    monkeypatch.setattr(Opptak, "__init__", kort)
    assert kjoer(tmp_path / "data") == 0
    assert les(tmp_path / "data", "meta")["kilder"][0]["ok"]
    for p in les(tmp_path / "data", "prognose")["steder"].values():
        assert p["dager"][7]["sjanse"] is not None and p["dager"][8]["sjanse"] is None
        assert not p["dager"][8]["rangering"]["rangert"]


def test_offline_never_touches_the_live_cache_or_archive(tmp_path):
    for flagg, sti in (("--cache", kjor.CACHE), ("--arkiv", kjor.ARKIV)):
        with pytest.raises(SystemExit):
            kjoer(tmp_path / "data", flagg, str(sti))


def test_only_a_data_folder_is_replaced(tmp_path):
    (tmp_path / "viktig.txt").write_text("ikke slett")
    assert kjoer(tmp_path) == 1 and (tmp_path / "viktig.txt").exists()


def test_brudd_can_come_from_the_environment(tmp_path, monkeypatch):
    monkeypatch.setenv("SNOBOMS_BRUDD", "ecmwf=500,varsom=tom")
    assert kjoer(tmp_path / "data") == 0
    assert [k["ok"] for k in les(tmp_path / "data", "meta")["kilder"]] == [True, False, False, True]


# ───────── "Treffer vi?": the archive and the ratings ─────────

def spion(monkeypatch, svar=None):
    """Replaces treff() by one that records what it was given."""
    sett = []

    def treff(*a):
        sett.append(a)
        return svar(*a) if svar else {"oppdatert": a[0], "antall": len(a)}

    monkeypatch.setattr("pipeline.fasit.treff.treff", treff)
    return sett


def sesongsporringer(monkeypatch, sett=lambda: None):
    ekte, ut = Opptak.__call__, []

    def kall(self, metode, url, **kw):
        if url == kjor.regobs.URL and kw["data"]["FromDtObsTime"].startswith("2026-12-31"):
            ut.append(kw["data"])
            sett()
        return ekte(self, metode, url, **kw)

    monkeypatch.setattr(Opptak, "__call__", kall)
    return ut


def test_treff_gets_the_archive_and_the_rated_observations(tmp_path, monkeypatch):
    sett, spurt = spion(monkeypatch), sesongsporringer(monkeypatch)
    assert kjoer(tmp_path / "data") == 0
    (kjort, _, arkivet, vurderinger), = sett
    dag, (versjon, byte) = arkivet["2026-12-31"]["dag"], arkivet["2026-12-31"]["celler"]
    valider(dag, "ArkivDag")
    assert kjort == NA and list(arkivet) == ["2026-12-31"] and versjon == "7cc58438" and len(byte) == 9 * 400
    assert vurderinger and len(spurt) == 1
    assert all(tuple(o) == kjor.regobs.FELT and o["fore"] in (1, 2, 3, 4, 5) and o["tid"] >= "2026-12-30T23" for o in vurderinger)


def test_the_ratings_are_not_left_waiting_for_the_slow_sources(tmp_path, monkeypatch):
    """The season query shares Regobs' time budget, which starts with the 5-day query: asked after ECMWF, it would be spent."""
    spurt = threading.Event()
    sesongsporringer(monkeypatch, spurt.set)
    ekte, i_tide = kjor.ecmwf.hent, []

    def treg(*a):
        i_tide.append(spurt.wait(20))
        return ekte(*a)

    monkeypatch.setattr(kjor.ecmwf, "hent", treg)
    assert kjoer(tmp_path / "data") == 0
    assert i_tide == [True]


@pytest.mark.parametrize("ekstra,mappe", [((), "finnes-ikke"), ((), "tom"), (("--brudd", "regobs=500"), None)])
def test_without_an_archive_or_ratings_it_is_the_back_test_alone(tmp_path, monkeypatch, capsys, ekstra, mappe):
    if mappe:
        (tmp_path / "tom").mkdir()
        monkeypatch.setenv("SNOBOMS_LES_ARKIV", str(tmp_path / mappe))
    sett, spurt = spion(monkeypatch), sesongsporringer(monkeypatch)
    assert kjoer(tmp_path / "data", *ekstra) == 0
    assert [len(a) for a in sett] == [2] and spurt == []
    assert ("no archive to read" if mappe == "finnes-ikke" else "no readable day" if mappe else "no ratings") in capsys.readouterr().out


def test_a_bad_archive_day_is_left_out_and_the_others_are_read(tmp_path, capsys):
    ekte = (OPPTAK / "arkiv" / "2026" / "2026-12-31.json").read_text(encoding="utf-8")
    mappe = tmp_path / "2027"
    mappe.mkdir()
    for dato, tekst in (("2027-01-01", ekte.replace('"dager":["2026-12-31"', '"dager":["2027-01-01"')), ("2027-01-02", "{"),
                        ("2027-01-03", ekte), ("2027-01-04", '{"dager":[]}')):       # 01-03: another day's content
        (mappe / f"{dato}.json").write_text(tekst, encoding="utf-8")
    (mappe / "2027-01-01.celler.7cc58438.bin").write_bytes(b"x" * 10)
    ut = kjor.les_arkiv(tmp_path)
    assert list(ut) == ["2027-01-01"] and ut["2027-01-01"]["celler"] is None
    assert capsys.readouterr().out.count("in the archive is unreadable") == 3
    (mappe / "2027-01-01.json").unlink()
    assert kjor.les_arkiv(tmp_path) is None and kjor.les_arkiv(None) is None


def test_the_real_treff_and_the_run_fit_together(tmp_path, capsys):
    """No spy: the treff() that is there, the recorded archive and the rated observations."""
    assert kjoer(tmp_path / "data") == 0
    assert "without the real hits" not in capsys.readouterr().err
    valider(les(tmp_path / "data", "treff"), "Treff")


def test_a_treff_without_room_for_the_archive_is_no_error(tmp_path, monkeypatch, capsys):
    monkeypatch.setattr("pipeline.fasit.treff.treff", lambda kjort, modell: {"oppdatert": kjort})
    assert kjoer(tmp_path / "data") == 0
    ut = capsys.readouterr()
    assert les(tmp_path / "data", "treff") == {"oppdatert": NA}
    assert "takes no archive" in ut.out and "TypeError" not in ut.err


def krasj(*a):
    raise KeyError("x")


@pytest.mark.parametrize("svikt", [krasj, lambda *a: {"n": float("nan")}], ids=["raises", "nan"])
def test_if_the_real_hits_fail_the_run_publishes_the_back_test(tmp_path, monkeypatch, capsys, svikt):
    sett = spion(monkeypatch, lambda *a: svikt(*a) if len(a) == 4 else {"oppdatert": a[0]})
    assert kjoer(tmp_path / "data") == 0
    assert [len(a) for a in sett] == [4, 2] and les(tmp_path / "data", "treff") == {"oppdatert": NA}
    assert "without the real hits" in capsys.readouterr().err


# ───────── Side by side ─────────

def test_the_four_sources_are_fetched_at_the_same_time(tmp_path, monkeypatch):
    """Each source's first request waits until all four have asked. One after another, that would time out."""
    alle = threading.Barrier(4, timeout=20)
    sett, laas = set(), threading.Lock()
    ekte = Opptak.__call__

    def vent(self, metode, url, **kw):
        vert = url.split("/")[2]
        with laas:
            forste, _ = vert not in sett, sett.add(vert)
        if forste:
            alle.wait()
        return ekte(self, metode, url, **kw)

    monkeypatch.setattr(Opptak, "__call__", vent)
    assert kjoer(tmp_path / "data") == 0
    assert all(k["ok"] for k in les(tmp_path / "data", "meta")["kilder"])


@pytest.mark.parametrize("kilde,modul", [("nve-gts", "nve"), ("ecmwf", "ecmwf"), ("varsom", "varsom"), ("regobs", "regobs")])
def test_a_source_that_crashes_never_stops_the_others(tmp_path, monkeypatch, capsys, kilde, modul):
    cache = tmp_path / "cache"
    assert kjoer(tmp_path / "data", "--cache", str(cache)) == 0
    foer = les(tmp_path / "data", "prognose")
    ekte = getattr(kjor, modul).hent

    def krasj(nett, *a):
        if not nett.brudd:                                  # live: a bug; the second, broken-on-purpose call reads the cache
            raise RuntimeError("Ola Nordmann wrote this")
        return ekte(nett, *a)

    monkeypatch.setattr(getattr(kjor, modul), "hent", krasj)
    assert kjoer(tmp_path / "data", "--cache", str(cache)) == 0
    st = {k["id"]: k for k in les(tmp_path / "data", "meta")["kilder"]}
    assert not st[kilde]["ok"] and st[kilde]["hentet"] == NA and st[kilde]["feil"].startswith("crashed: RuntimeError in ")
    assert all(s["ok"] for i, s in st.items() if i != kilde)
    assert les(tmp_path / "data", "prognose")["steder"].keys() == foer["steder"].keys()
    assert "Ola Nordmann" not in capsys.readouterr().err + (tmp_path / "data" / "meta.json").read_text(encoding="utf-8")


def test_a_source_that_also_crashes_on_its_cache_counts_as_never_fetched(tmp_path, monkeypatch):
    def krasj(*a):
        raise KeyError("x")

    for modul in (kjor.ecmwf, kjor.varsom, kjor.regobs):
        monkeypatch.setattr(modul, "hent", krasj)
    assert kjoer(tmp_path / "data", "--arkiv", str(tmp_path / "arkiv")) == 0          # 16:45 in Norway
    dag = json.loads((tmp_path / "arkiv" / "2026" / "2026-12-31.json").read_text(encoding="utf-8"))
    assert dag["mangler"] == ["krav"] + [f"vind:2026-12-{d}" for d in range(25, 32)]
    st = {k["id"]: k for k in les(tmp_path / "data", "meta")["kilder"]}
    assert st["nve-gts"]["ok"] and all(not st[i]["ok"] and st[i]["hentet"] is None for i in ("ecmwf", "varsom", "regobs"))
    assert les(tmp_path / "data", "obs")["observasjoner"] == []
    steder = {s["id"]: s for s in les(tmp_path / "data", "steder")}
    for i, p in les(tmp_path / "data", "prognose")["steder"].items():
        if steder[i]["land"] == "NO":
            assert [d["fare"]["status"] for d in p["dager"][:2]] == ["mangler", "mangler"]


# ───────── The ranking table ─────────

def fare(status, niva=None):
    return {"status": status, "niva": niva}


@pytest.mark.parametrize("status,niva,tur,bratt", [
    ("varslet", 1, 1, 1), ("varslet", 2, 1, 1), ("varslet", 3, 0.7, "faregrad"), ("varslet", 4, "faregrad", "faregrad"),
    ("varslet", 5, "faregrad", "faregrad"), ("tendens", 2, 0.9, "bratt-uten-varsel"), ("tendens", 3, 0.7, "faregrad"),
    ("tendens", 4, "faregrad", "faregrad"), ("ikke-vurdert", None, 0.9, "bratt-uten-varsel"),
    ("utenfor-norge", None, 0.9, "bratt-uten-varsel"), ("mangler", None, "mangler-varsel", "mangler-varsel"),
])
def test_every_cell_of_the_table(status, niva, tur, bratt):
    for type_, ventet in (("tur", tur), ("heis", tur), ("bratt", bratt)):
        svar = kjor.forventet(type_, fare(status, niva), False, 60)
        assert svar == ({"rangert": False, "hvorforIkke": ventet} if isinstance(ventet, str) else {"rangert": True, "faktor": ventet})


def test_closed_periods_may_cross_new_year():
    nyttaar = [{"fra": "12-15", "til": "02-01"}]
    assert kjor.er_stengt(nyttaar, "2026-12-31") and kjor.er_stengt(nyttaar, "2027-02-01") and not kjor.er_stengt(nyttaar, "2027-02-02")
    assert not kjor.er_stengt([{"fra": "05-01", "til": "06-15"}], "2026-12-31")


def test_a_broken_table_stops_the_run_and_nothing_is_written(tmp_path, monkeypatch):
    ekte = kjor.m.lag_sted

    def snill(*a):
        prognose, score = ekte(*a)
        prognose["dager"][0]["rangering"] = {"rangert": True, "faktor": 1}
        prognose["dager"][0]["fare"] = {**prognose["dager"][0]["fare"], "status": "varslet", "niva": 4}
        return prognose, score

    monkeypatch.setattr(kjor.m, "lag_sted", snill)
    assert kjoer(tmp_path / "data", "--arkiv", str(tmp_path / "arkiv")) == 1
    assert not (tmp_path / "data").exists() and not (tmp_path / "arkiv").exists()


# ───────── Transport ─────────

def test_retries_are_bounded_and_back_off():
    kall, ventet = [], []

    def nede(*a, **k):
        kall.append(1)
        return Svar(503)

    with pytest.raises(Feil):
        Nett(nede, sov=ventet.append).hent("ecmwf", "GET", "u", forsok=5)
    assert len(kall) == 5 and len(ventet) == 4 and ventet[3] > ventet[0] * 3
    ferdig = Nett(lambda *a, **k: Svar(404), sov=ventet.append).hent("varsom", "GET", "u")
    assert ferdig.status == 404


def test_live_requests_identify_themselves(monkeypatch):
    sett = {}

    def spor(self, metode, url, **kw):
        sett.update(self.headers)
        r = type("R", (), {"status_code": 200, "content": b"{}", "headers": {}})
        return r()

    monkeypatch.setattr(nettmodul.requests.Session, "request", spor)
    Nett(sov=lambda _: None).hent("varsom", "GET", "https://example.invalid/")
    assert sett["User-Agent"] == "snoboms (+https://github.com/MathiasUkkelberg/snoboms)"


def test_an_unknown_brudd_is_refused():
    with pytest.raises(ValueError):
        Nett(brudd={"met": "500"})


def test_no_nan_reaches_a_file(normal):
    for navn in ("prognose", "varsom", "meta"):
        assert "NaN" not in (normal[0] / "data" / f"{navn}.json").read_text(encoding="utf-8")
    assert np.isfinite(les(normal[0] / "data", "prognose")["steder"]["snota"]["hoyde"])
