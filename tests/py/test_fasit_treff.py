"""treff.json: valid, honest, and possible to make without scipy."""
import json
import re
import subprocess
import sys
from pathlib import Path

import pytest
from jsonschema import Draft7Validator

from pipeline.fasit.treff import treff
from pipeline.modell import les_modell

ROT = Path(__file__).parents[2]
KJORT = "2026-12-31T15:45:00Z"


@pytest.fixture(scope="module")
def fil():
    return treff(KJORT, les_modell())


def test_gyldig_etter_kontrakten(fil):
    schema = json.loads((ROT / "schema/kontrakt.schema.json").read_text(encoding="utf-8"))
    sjekk = Draft7Validator({**schema, "$ref": "#/definitions/Treff"})
    assert [e.message for e in sjekk.iter_errors(json.loads(json.dumps(fil, allow_nan=False)))] == []
    assert [e for e in sjekk.iter_errors({**fil, "modell": None})]


def test_innhold(fil):
    assert fil["oppdatert"] == KJORT and fil["modell"] == les_modell()["versjon"]
    assert [(b["tilpasset"], b["testet"]) for b in fil["bakprove"]] == [
        ("2024/25", "2025/26"), ("2025/26", "2024/25"), ("2024/25 og 2025/26", "desember 2026")]
    assert fil["varsler"] == [] and fil["bom"] == []
    assert {p["id"]: p["dom"] for p in fil["pastander"]} == {
        "forer-tall": "bevist", "varsler-fram": "ikke-testet", "denne-vinteren": "ikke-testet", "le-side": "ikke-stottet",
        "vind-i-hoyden": "ikke-stottet", "blatur": "ikke-testet", "stormdag": "ikke-testet", "varfore": "ikke-testet"}


def test_smaa_grupper_har_ikke_tall(fil):
    assert all((r["rangkorrelasjon"] is None) == (r["n"] < 50) for r in fil["regioner"])
    assert all((k["faktisk"] is None) == (k["n"] < 50) for b in fil["bakprove"] for k in b["kalibrering"])
    assert sum(r["n"] for r in fil["regioner"]) == sum(b["n"] for b in fil["bakprove"][:2])       # December is not in the regions


def test_bommen_i_desember_staar_med_tall(fil):
    des = fil["bakprove"][2]
    snitt = sum(k["sagt"] * k["n"] for k in des["kalibrering"]) / des["n"]
    tekst = next(p["tekst"]["nb"] for p in fil["pastander"] if p["id"] == "denne-vinteren")
    sagt, faktisk = map(int, re.findall(r"(\d+) %", tekst))
    assert abs(sagt - snitt) <= 1 and faktisk < sagt and f"av {des['n']} vurderinger" in tekst


def test_ord_som_ikke_skal_brukes(fil):
    assert not re.search("trygg|trygt|sikker|risikofri|ufarlig|farefri|stabil|grønt lys|http", " ".join(p["tekst"]["nb"] for p in fil["pastander"]), re.I)


def test_engelsk_sier_det_samme(fil):
    for p in fil["pastander"]:
        nb, en = p["tekst"]["nb"], p["tekst"]["en"]
        assert en and re.findall(r"\d+", en) == re.findall(r"\d+", nb), p["id"]
        assert not re.search(r"safe|secure|risk|harmless|stable|green light|http|[æøå]", en, re.I), p["id"]


def test_annen_modell_stopper_ikke_kjoringen(fil, capsys):
    assert treff(KJORT, {"versjon": "1-annen"}) == fil                # the file says which version was tested
    assert "1-annen" in capsys.readouterr().out


def test_trenger_ikke_scipy():
    """kjor.py swallows an ImportError, so this would otherwise disappear without a sound."""
    kode = ("import sys; sys.modules.update(scipy=None, sklearn=None, numpy=None); from pipeline.fasit.treff import treff; "
            "assert treff('2026-12-31T15:45:00Z', {'versjon': 'x'})['pastander']")
    subprocess.run([sys.executable, "-c", kode], cwd=ROT, check=True)
