"""The forecast archive: one ArkivDag file per day, <dir>/<YYYY>/<date>.json. The workflow commits it to branch `arkiv`.

A file that exists is never touched: the first good run of the day is the record we are judged on.
"""
from __future__ import annotations

import json
from pathlib import Path


def lag_dag(kontrakt: int, kjort: str, modell: str, dager: list[str], mangler: list[str], rader: dict) -> dict:
    """rader: {id: (StedPrognose, score per day, approved, summit wind in ski hours per day)}. A place that isn't approved
    is never `rangert`. mangler: what ECMWF lacked (ecmwf.tapt), always written."""
    steder = {}
    for sted_id, (prognose, score, godkjent, vind_topp) in rader.items():
        d = prognose["dager"]
        steder[sted_id] = {
            "hoyde": prognose["hoyde"],
            "score": score,
            **{navn: [x[navn] for x in d] for navn in ("sjanse", "losSno", "nysno24", "sale", "temp", "vind", "sprik", "sky")},
            "vindTopp": vind_topp,
            **{navn: [x["modus"][navn] for x in d] for navn in ("blatur", "stormdag", "varfore")},
            "niva": [x["fare"]["niva"] for x in d],
            "rangert": [godkjent and x["rangering"]["rangert"] for x in d],
        }
    return {"kontrakt": kontrakt, "kjort": kjort, "modell": modell, "dager": dager, "mangler": mangler, "steder": steder}


def skriv(mappe: Path, dag: dict) -> Path | None:
    """The new file, or None if the day already has one. The date is the first of `dager` (today in Oslo)."""
    dato = dag["dager"][0]
    fil = mappe / dato[:4] / f"{dato}.json"
    if fil.exists():
        return None
    fil.parent.mkdir(parents=True, exist_ok=True)
    ny = fil.with_suffix(".ny")
    ny.write_text(json.dumps(dag, ensure_ascii=False, separators=(",", ":"), allow_nan=False) + "\n", encoding="utf-8")
    ny.replace(fil)
    return fil


def skriv_celler(dagfil: Path, versjon: str, sjanser: bytes) -> Path | None:
    """<date>.celler.<versjon>.bin beside the day's file: the chance bytes of the nine days after each other, cells in the
    order of celler-index.<versjon>. None if it exists: never rewritten."""
    fil = dagfil.with_name(f"{dagfil.stem}.celler.{versjon}.bin")
    if fil.exists():
        return None
    ny = fil.with_suffix(".ny")
    ny.write_bytes(sjanser)
    ny.replace(fil)
    return fil
