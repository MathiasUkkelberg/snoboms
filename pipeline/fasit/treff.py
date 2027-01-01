"""treff.json, the data behind the page "Treffer vi?". Called by pipeline/kjor.py in every run.

Standard library only: scipy isn't installed where the pipeline runs, and kjor.py leaves the file out if this module can't be imported.
The numbers were computed by check_modell.py and stored in bakprove.json. Nothing is refitted or judged here.
"""
import json
from pathlib import Path

BAKPROVE = Path(__file__).with_name("bakprove.json")


def pastander(b: dict) -> list[dict]:
    """What we claim, and how sure we are. The numbers in the text come from the back-test. The English says the same with the same numbers."""
    des = next(r for r in b["bakprove"] if r["testet"] == "desember 2026")
    snitt = b["detaljer"]["desember 2026"]
    tekster = (
        ("forer-tall", "bevist",
         "Når tallet er høyere, har skiløpere oftere kalt føret bra. Det holdt i to vintre, hver testet med en modell som ikke hadde sett den. "
         "Testen bruker været slik det ble, ikke værvarsler.",
         "When the number is higher, skiers have more often called the conditions good. That held in two winters, each tested with a model that "
         "had not seen it. The test uses the weather as it turned out, not forecasts."),
        ("varsler-fram", "lovende", "Tallene for dager fram i tid er ikke testet ennå.",
         "The numbers for the days ahead have not been tested yet."),
        ("denne-vinteren", "ikke-stottet",
         f"I desember 2026 ville modellen gitt {snitt['sagt']:.0f} % sjanse for bra føre i snitt, "
         f"men bare {snitt['faktisk']:.0f} % av {des['n']} vurderinger fra skiløpere var «Bra» eller bedre. "
         "Det samme skjedde i desember 2024.",
         f"In December 2026 the model would have given a {snitt['sagt']:.0f}% chance of good conditions on average, "
         f"but only {snitt['faktisk']:.0f}% of {des['n']} ratings from skiers were “Good” or better. "
         "The same thing happened in December 2024."),
    )
    return [{"id": i, "dom": dom, "tekst": {"nb": nb, "en": en}} for i, dom, nb, en in tekster]


def treff(kjort: str, modell: dict) -> dict:
    """Treff as in contracts.ts. `modell` in the file is the version that was TESTED. It equals the running version, or check:modell
    fails before anything is pushed. A mismatch doesn't stop the run: old avalanche data would be worse than an old test result."""
    b = json.loads(BAKPROVE.read_text(encoding="utf-8"))
    if b["modell"] != modell["versjon"]:
        print(f"treff.json: the back-test is for model {b['modell']}, the run uses {modell['versjon']}", flush=True)
    return {"oppdatert": kjort, "modell": b["modell"], "bakprove": b["bakprove"], "regioner": b["regioner"],
            "varsler": [], "bom": [], "pastander": pastander(b)}
