"""treff.json, the data behind the page "Treffer vi?". Called by pipeline/kjor.py in every run.

Three parts: the back-test (bakprove.json, from check_modell.py), the verdicts (dommer.json, from dommer.py), and the real hits: what we
showed, from the archive, against what skiers said afterwards. Only the last part is computed here. Nothing is refitted.

No scipy: it isn't installed where the pipeline runs. kjor.py leaves the file out if this module can't be imported, and falls back to the
back-test alone if the hits crash.
"""
import datetime as dt
import json
import math
from array import array
from pathlib import Path
from zoneinfo import ZoneInfo

ROT = Path(__file__).resolve().parents[2]
BAKPROVE, DOMMER = (Path(__file__).with_name(n) for n in ("bakprove.json", "dommer.json"))
STEDER = ROT / "data-static/steder.json"
REGIONER = ROT / "web/public/terreng/regioner.json"
INDEKSER = (ROT / "web/public/terreng", ROT / "tests/fixtures/pipeline")      # the second one: an offline run's own 400 cells
OSLO = ZoneInfo("Europe/Oslo")
NAER_KM, NAER_M = 2.0, 250                                    # a rating belongs to a place or cell this near, and this near in height
MIN_VURDERINGER, MIN_DAGER = 50, 7                            # below: null, "for lite data"
ANTALL_BOM, HOY, LAV = 10, 65, 35
BRA = 3                                                       # fore: 1 Dårlig · 2 Greit · 3 Bra · 4 Veldig bra · 5 Perfekt


# ───────────────────────── What we showed where somebody rated the snow ─────────────────────────

def km(a, b, c, d):
    a, b, c, d = map(math.radians, (a, b, c, d))
    return 2 * 6371.0 * math.asin(math.sqrt(math.sin((c - a) / 2) ** 2 + math.cos(a) * math.cos(c) * math.sin((d - b) / 2) ** 2))


def les_indeks(versjon):
    """{gts: (position, height)} of celler-index.<versjon>.bin, laid out as in contracts.ts. None = we no longer have that index."""
    for mappe in INDEKSER:
        fil = mappe / f"celler-index.{versjon}.bin"
        if fil.exists():
            b = fil.read_bytes()
            n = len(b) // 9
            gts, hoyde = array("I", b[:4 * n]), array("H", b[4 * n:6 * n])
            if len(b) != 9 * n or gts.itemsize != 4:
                break
            return {g: (i, h) for i, (g, h) in enumerate(zip(gts, hoyde))}
    print(f"treff.json: no usable celler-index.{versjon}.bin, that day's cells are left out", flush=True)
    return None


def celle(lat, lon):
    """NVE's cell index, as in contracts.ts."""
    from pyproj import Transformer

    x, y = Transformer.from_crs(4326, 25833, always_xy=True).transform(lon, lat)
    return int((8_000_000 - y) // 1000) * 1195 + int((x + 75_000) // 1000)


def sammenlign(arkiv, vurderinger):
    """One record per rating and lead time: {id, tid, dato, varslet, frem, sagt, fore, sted, lenke, modell}. sted: a place's name, or None for
    a cell. `sagt` is the number in the archive file, never a new calculation. The nearest approved place within reach that has a number
    that day, else the cell the rating lies in. A rating without a height can't be matched."""
    steder = [s for s in json.loads(STEDER.read_text(encoding="utf-8")) if s["status"] == "godkjent"]
    indekser = {v: les_indeks(v) for v in sorted({d["celler"][0] for d in arkiv.values() if d["celler"]})}
    ut = []
    for o in {o["id"]: o for o in vurderinger}.values():
        if o["hoyde"] is None or o["fore"] is None:
            continue
        dato = dt.datetime.fromisoformat(o["tid"]).astimezone(OSLO).date().isoformat()
        naere = sorted((d, s["id"], s["navn"]) for s in steder if (d := km(o["lat"], o["lon"], s["lat"], s["lon"])) <= NAER_KM)
        gts = celle(o["lat"], o["lon"]) if indekser else None
        for varslet, a in arkiv.items():
            dag = a["dag"]
            if dato not in dag["dager"]:
                continue
            frem = dag["dager"].index(dato)
            sagt = navn = None
            for _, i, n in naere:
                s = dag["steder"].get(i)
                if s and abs(s["hoyde"] - o["hoyde"]) <= NAER_M and s["sjanse"][frem] is not None:
                    sagt, navn = s["sjanse"][frem], n
                    break
            if sagt is None and a["celler"] and (indeks := indekser[a["celler"][0]]) and gts in indeks:
                versjon_byte, (i, hoyde) = a["celler"][1], indeks[gts]
                if len(versjon_byte) == len(indeks) * len(dag["dager"]) and abs(hoyde - o["hoyde"]) <= NAER_M:
                    b = versjon_byte[frem * len(indeks) + i] & 127     # bit 7 is rule 5. 96-127 = missing
                    sagt = b if b <= 95 else None
            if sagt is not None:
                ut.append({"id": o["id"], "tid": o["tid"], "dato": dato, "varslet": varslet, "frem": frem, "sagt": sagt, "fore": o["fore"],
                           "sted": navn, "region": o["region"], "lenke": o["lenke"], "modell": dag["modell"]})
    return ut


def los_sno(arkiv):
    """{lead time: [mean absolute difference in cm, one value per day]}: soft snow said earlier against day 0 in the day's own file."""
    godkjent = {s["id"] for s in json.loads(STEDER.read_text(encoding="utf-8")) if s["status"] == "godkjent"}
    ut = {}
    for a in arkiv.values():
        for frem, dato in enumerate(a["dag"]["dager"]):
            if frem == 0 or dato not in arkiv:
                continue
            fasit, avvik = arkiv[dato]["dag"]["steder"], []
            for i, s in a["dag"]["steder"].items():
                if i in godkjent and i in fasit and s["losSno"][frem] is not None and fasit[i]["losSno"][0] is not None:
                    avvik.append(abs(s["losSno"][frem] - fasit[i]["losSno"][0]))
            if avvik:
                ut.setdefault(frem, []).append(sum(avvik) / len(avvik))
    return ut


def varsler(par, sno):
    """Treff.varsler. Lead times with nothing to show are left out. Day 0 is the yardstick for soft snow and has no number of its own."""
    ut = []
    for frem in sorted({p["frem"] for p in par} | set(sno)):
        rett = [(p["sagt"] >= 50) == (p["fore"] >= BRA) for p in par if p["frem"] == frem]
        cm = sno.get(frem, [])
        ut.append({"dagerFrem": frem, "n": len(rett), "andelRett": round(100 * sum(rett) / len(rett), 1) if len(rett) >= MIN_VURDERINGER else None,
                   "losSnoAvvikCm": round(sum(cm) / len(cm), 1) if len(cm) >= MIN_DAGER else None, "losSnoDager": len(cm)})
    return ut


def bommer(par):
    """The ten newest clear misses, one per rating: the forecast made closest to the day. Otherwise one trip could fill the list."""
    regioner = {f["properties"]["id"]: f["properties"]["navn"] for f in json.loads(REGIONER.read_text(encoding="utf-8"))["features"]}
    verst = {}
    for p in par:
        if (p["sagt"] >= HOY and p["fore"] <= 2 or p["sagt"] <= LAV and p["fore"] >= 4) and p["frem"] < verst.get(p["id"], {"frem": 99})["frem"]:
            verst[p["id"]] = p
    nyeste = sorted(verst.values(), key=lambda p: (p["tid"], p["id"]), reverse=True)[:ANTALL_BOM]
    return [{"dato": p["dato"], "varsletDato": p["varslet"], "sted": p["sted"] or regioner.get(p["region"], "Ukjent region"), "sagt": p["sagt"],
             "fore": p["fore"], "forklaring": None, "lenke": p["lenke"]} for p in nyeste]


# ───────────────────────── What we claim ─────────────────────────

def pastander(b: dict, d: dict, rader=(), nye=()) -> list[dict]:
    """The verdicts are dommer.json's, and every number comes from a file or from the hits. The English says the same with the same numbers.

    rader: Treff.varsler. nye: the records of day 0 from the running model. With 50 ratings the text shows the result, but nobody has
    written the rule for a verdict yet, so the word stays and the text says so.
    """
    des, snitt = next(r for r in b["bakprove"] if r["testet"] == "desember 2026"), b["detaljer"]["desember 2026"]
    av = {p["id"]: p for p in d["pastander"]}

    def to(i, felt="n"):
        return [v[felt] for v in av[i]["vintre"][:2]]

    fram = next((r for r in rader if r["dagerFrem"] > 0 and r["andelRett"] is not None), None)
    if fram is None:
        fram_tekst = ("Tallene for dager fram i tid er ikke testet ennå.", "The numbers for the days ahead have not been tested yet.")
    else:
        k, pst, n = fram["dagerFrem"], f"{fram['andelRett']:.0f}", fram["n"]
        fram_tekst = (f"Tallene vi viste {k} {'dag' if k == 1 else 'dager'} før, traff {pst} av 100 ganger ({n} vurderinger). Vi har ikke konkludert ennå.",
                      f"The numbers we showed {k} {'day' if k == 1 else 'days'} before were right {pst} times out of 100 ({n} ratings). We have not drawn a conclusion yet.")
    # The label beside this text turns to "Ikke avgjort" when any day 0 hit rate shows, also one from an older model. So neither text says "not tested".
    if len(nye) < MIN_VURDERINGER:
        ny = ("Ny modell, kan være for optimistisk. ", "New model, may be too optimistic. ")
        slutt = ("Vi har for få nye til å konkludere.", "We have too few new ones to draw a conclusion.")
    else:
        sagt, fikk = sum(p["sagt"] for p in nye) / len(nye), 100 * sum(p["fore"] >= BRA for p in nye) / len(nye)
        ny = (f"Siden den nye modellen kom, har den sagt {sagt:.0f} % i snitt, og {fikk:.0f} % av {len(nye)} vurderinger var «Bra» eller bedre. ",
              f"Since the new model arrived it has said {sagt:.0f}% on average, and {fikk:.0f}% of {len(nye)} ratings were “Good” or better. ")
        slutt = ("Vi har ikke konkludert ennå.", "We have not drawn a conclusion yet.")
    # The December ratings were seen before the form of the season term was chosen: not a clean test, and the text has to say so.
    desember = (f"I desember 2026 ville den gitt {snitt['sagt']:.0f} % sjanse i snitt, men bare {snitt['faktisk']:.0f} % av {des['n']} vurderinger var "
                "«Bra» eller bedre, enda vi kjente dem da vi lagde den. ",
                f"In December 2026 it would have given a {snitt['sagt']:.0f}% chance on average, but only {snitt['faktisk']:.0f}% of {des['n']} ratings were "
                "“Good” or better, even though we knew them when we built it. ")
    ja = to("varfore", "ja")
    tekster = {
        ("forer-tall", "bevist"): (
            "Når tallet er høyere, har skiløpere oftere kalt føret bra. Det holdt i to vintre, hver testet med en modell som ikke hadde sett den. "
            "Testen bruker været slik det ble, ikke værvarsler.",
            "When the number is higher, skiers have more often called the conditions good. That held in two winters, each tested with a model that "
            "had not seen it. The test uses the weather as it turned out, not forecasts."),
        ("varsler-fram", "ikke-testet"): fram_tekst,
        ("denne-vinteren", "ikke-testet"): tuple(map("".join, zip(ny, desember, slutt))),
        ("le-side", "ikke-stottet"): (
            f"Vi fant ikke tegn til at føret blir kalt bedre i lesider. Vi sjekket {sum(to('le-side'))} vurderinger i tydelige heng etter vind, i to "
            "vintre. Det kan finnes en forskjell likevel. Lesider gir ikke høyere tall hos oss.",
            f"We found no sign that conditions are called better on lee slopes. We checked {sum(to('le-side'))} ratings on clear slopes after wind, in "
            "two winters. There may still be a difference. Lee slopes do not get a higher number from us."),
        ("vind-i-hoyden", "ikke-stottet"): (
            f"Den sterkeste vinden i høyden de siste tre døgnene sa ikke tydelig mer om føret enn tallet alt gjør. Vi sjekket "
            f"{sum(to('vind-i-hoyden'))} vurderinger i to vintre.",
            f"The strongest wind up high in the last three days did not clearly say more about the conditions than the number already does. We checked "
            f"{sum(to('vind-i-hoyden'))} ratings in two winters."),
        ("blatur", "ikke-testet"): (
            "Blåtur er under utprøving. Kravet til føret bruker tallet vi har testet, men sol og lite vind kan ikke testes med vurderinger av føret.",
            "Bluebird is still on trial. Its demand on the snow uses the number we have tested, but sun and light wind can't be tested with ratings of "
            "the snow."),
        ("stormdag", "ikke-testet"): (
            f"Stormdag er under utprøving. Vi har bare {sum(to('stormdag'))} vurderinger fra skog etter vind i to vintre. Det er for lite data.",
            f"Storm day is still on trial. We have only {sum(to('stormdag'))} ratings from forest after wind in two winters. That is too little data."),
        ("varfore", "ikke-testet"): (
            f"Vårføre er under utprøving. I to vårer finnes bare {ja[0]} og {ja[1]} vurderinger fra dager der modusen ville sagt ja. Vi krever minst 30 "
            "hver vår, så det er for lite data.",
            f"Spring corn is still on trial. In two springs there are only {ja[0]} and {ja[1]} ratings from days when the mode would have said yes. We "
            "require at least 30 each spring, so that is too little data."),
    }
    return [{"id": i, "dom": p["dom"], "tekst": dict(zip(("nb", "en"), tekster[i, p["dom"]]))} for i, p in av.items()]


def treff(kjort: str, modell: dict, arkiv: dict | None = None, vurderinger: list[dict] | None = None) -> dict:
    """Treff as in contracts.ts. arkiv: {date: {"dag": ArkivDag, "celler": (versjon, bytes) | None}}. vurderinger: records as in regobs.FELT.
    Either one None = the back-test only.

    `modell` in the file is the version that was TESTED. It equals the running version, or check:modell fails before anything is pushed. A
    mismatch doesn't stop the run: old avalanche data would be worse than an old test result."""
    b, d = (json.loads(f.read_text(encoding="utf-8")) for f in (BAKPROVE, DOMMER))
    if b["modell"] != modell["versjon"]:
        print(f"treff.json: the back-test is for model {b['modell']}, the run uses {modell['versjon']}", flush=True)
    par, rader = [], []
    if arkiv is not None and vurderinger is not None:
        par = sammenlign(arkiv, vurderinger)
        rader = varsler(par, los_sno(arkiv))
    nye = [p for p in par if p["frem"] == 0 and p["modell"] == modell["versjon"]]
    if rader:
        print(f"treff.json: {len({p['id'] for p in par})} of {len(vurderinger)} ratings matched, {len(nye)} same day with {modell['versjon']}; per lead time "
              + " ".join(f"{r['dagerFrem']}:{r['n']}" for r in rader), flush=True)
    return {"oppdatert": kjort, "modell": b["modell"], "bakprove": b["bakprove"], "regioner": b["regioner"],
            "varsler": rader, "bom": bommer(par) if par else [], "pastander": pastander(b, d, rader, nye)}
