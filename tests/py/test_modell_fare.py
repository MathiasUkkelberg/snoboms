"""SAFETY rules 4 and 5. One test per cell of the table in docs/SAFETY.md with the cases from ops/specs/phase-0.md §10."""
import pytest

from pipeline.modell import rangering
from pipeline.modell.fare import er_stengt, vent


def fare(status, niva=None):
    return {"status": status, "niva": niva, "region": 3022, "publisert": None, "lenke": "https://www.varsom.no/"}


# (status, level): (tours and lift-served, steep lines). A number is the factor, a text is why it isn't ranked.
TABELL = {
    ("varslet", 1): (1, 1),
    ("varslet", 2): (1, 1),
    ("varslet", 3): (0.7, "faregrad"),
    ("varslet", 4): ("faregrad", "faregrad"),
    ("varslet", 5): ("faregrad", "faregrad"),
    ("tendens", 1): (0.9, "bratt-uten-varsel"),
    ("tendens", 2): (0.9, "bratt-uten-varsel"),
    ("tendens", 3): (0.7, "faregrad"),
    ("tendens", 4): ("faregrad", "faregrad"),
    ("tendens", 5): ("faregrad", "faregrad"),
    ("ikke-vurdert", None): (0.9, "bratt-uten-varsel"),
    ("utenfor-norge", None): (0.9, "bratt-uten-varsel"),
    ("mangler", None): ("mangler-varsel", "mangler-varsel"),
}
CELLER = [(s, n, t, rad[t == "bratt"]) for (s, n), rad in TABELL.items() for t in ("tur", "heis", "bratt")]


def svar(x):
    return {"rangert": False, "hvorforIkke": x} if isinstance(x, str) else {"rangert": True, "faktor": x}


@pytest.mark.parametrize("status,niva,type_,ventet", CELLER)
def test_tabellen(status, niva, type_, ventet):
    assert rangering(type_, fare(status, niva), False, 80) == svar(ventet)


@pytest.mark.parametrize("status,niva,type_,ventet", CELLER)
def test_stengt_og_manglende_data_rangeres_aldri(status, niva, type_, ventet):
    assert rangering(type_, fare(status, niva), True, 80) == svar(ventet if isinstance(ventet, str) else "stengt")
    assert rangering(type_, fare(status, niva), False, None) == svar(ventet if isinstance(ventet, str) else "mangler-data")
    assert rangering(type_, fare(status, niva), True, None) == svar(ventet if isinstance(ventet, str) else "stengt")


def test_null_i_sjanse_er_data_ikke_mangel():
    assert rangering("tur", fare("varslet", 2), False, 0) == svar(1)
    assert rangering("tur", fare("varslet", 2), False, float("nan")) == svar("mangler-data")


@pytest.mark.parametrize("rar", [fare("noe-nytt"), fare("varslet", None), fare("varslet", 0), fare("varslet", 6), fare("varslet", "2"), {}])
def test_ukjent_varsel_rangeres_aldri(rar):
    for type_ in ("tur", "heis", "bratt"):
        assert rangering(type_, rar, False, 80) == svar("mangler-varsel")


def test_ukjent_type_regnes_som_bratt():
    assert rangering("ukjent", fare("ikke-vurdert"), False, 80) == svar("bratt-uten-varsel")
    assert rangering(None, fare("varslet", 3), False, 80) == svar("faregrad")


@pytest.mark.parametrize("dato,ventet", [("2026-11-30", False), ("2026-12-01", True), ("2026-12-31", True), ("2027-01-01", True), ("2027-04-30", True), ("2027-05-01", False)])
def test_stengt_over_nyttaar(dato, ventet):
    assert er_stengt([{"fra": "12-01", "til": "04-30"}], dato) is ventet


def test_stengt_innen_ett_aar_og_uten_periode():
    assert er_stengt([{"fra": "05-01", "til": "06-15"}], "2027-06-15")
    assert not er_stengt([{"fra": "05-01", "til": "06-15"}], "2027-06-16")
    assert not er_stengt([], "2027-06-01") and not er_stengt(None, "2027-06-01")


INGEN = [0.0, 0.0]
BASE = [80.0, 80.0]


@pytest.mark.parametrize("nysno,regn,sale,vind,ventet", [
    (INGEN, INGEN, BASE, [25, 25], None),
    ([29.9, 0], INGEN, BASE, [5, 5], None),
    ([30, 0], INGEN, BASE, [5, 5], "mye-nysno"),
    ([0, 30], INGEN, BASE, [5, 5], "mye-nysno"),                   # snow that falls while you ski
    ([18, 18], INGEN, BASE, [5, 5], None),                         # in a day, not over two
    ([19.9, 0], INGEN, BASE, [20, 20], None),
    ([20, 0], INGEN, BASE, [10, 10], None),                        # above 10, not from 10
    ([20, 0], INGEN, BASE, [10.1, 0], "nysno-og-vind"),
    ([20, 0], INGEN, BASE, [0, 10.1], "nysno-og-vind"),            # wind the day after moves the same snow
    ([20, 0], INGEN, BASE, [None, 5], "nysno-og-vind"),            # unknown wind counts as strong
    ([20, 0], INGEN, BASE, [5, float("nan")], "nysno-og-vind"),
    ([35, 0], INGEN, BASE, [15, 15], "nysno-og-vind"),             # wind before amount
    (INGEN, [0.9, 0], BASE, [5, 5], None),
    (INGEN, [1, 0], BASE, [5, 5], "regn-pa-sno"),
    (INGEN, [0, 1], BASE, [5, 5], "regn-pa-sno"),
    (INGEN, [10, 10], [0, 0], [5, 5], None),                       # rain on bare ground
    (INGEN, [10, 0], [None, None], [5, 5], "regn-pa-sno"),         # unknown depth is not bare ground
    ([35, 0], [0, 2], BASE, [15, 15], "regn-pa-sno"),              # rain first
])
def test_regel_5(nysno, regn, sale, vind, ventet):
    assert vent(nysno, regn, sale, vind) == ventet
