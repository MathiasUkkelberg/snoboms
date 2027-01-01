"""Varsom avalanche warnings: fetch, validate, cache, report. The level is shown as published, never made by us.

A record belongs to the date in its own ValidFrom. A cached record is only ever used for that same date.
"""
from __future__ import annotations

import datetime as dt
import json
import re
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote
from zoneinfo import ZoneInfo

from pipeline.kilder.nett import Feil, Nett
from pipeline.kilder.sonde import VARSOM_URL

OSLO = ZoneInfo("Europe/Oslo")
UTC = dt.timezone.utc
SPRAK = (("nb", 1), ("en", 2))
RETNINGER = ("N", "NØ", "Ø", "SØ", "S", "SV", "V", "NV")
KREDIT = "Varsler fra Snøskredvarslingen i Norge og www.varsom.no"
SVERIGE_LENKE = "https://lavinprognoser.se/"
# id: (name, type). DATA_SOURCES.md §4; an answer's own RegionName and RegionTypeName win.
REGIONER = {
    3018: ("Helgeland", "A"), 3019: ("Nord-Trøndelag", "B"), 3020: ("Sør-Trøndelag", "B"), 3021: ("Ytre Nordmøre", "B"),
    3022: ("Trollheimen", "A"), 3023: ("Romsdal", "A"), 3024: ("Sunnmøre", "A"), 3025: ("Nord-Gudbrandsdalen", "B"),
    3028: ("Jotunheimen", "A"), 3043: ("Hedmark", "B"),
}


def utc(tekst: str) -> str:
    """Varsom sends Oslo wall time without a zone."""
    t = dt.datetime.fromisoformat(tekst)
    return (t if t.tzinfo else t.replace(tzinfo=OSLO)).astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def navn(region: int, post: dict | None = None) -> tuple[str, str]:
    n, t = REGIONER.get(region, (str(region), "B"))
    if post:
        n, t = post.get("RegionName") or n, post.get("RegionTypeName") or t
    return n, t


def lenke(region: int, dato: str) -> str:
    return f"https://www.varsom.no/snoskred/varsling/varsel/{quote(navn(region)[0])}/{dato}"


def regionnavn(data: dict, region: int, dato: str) -> tuple[str, str]:
    """(name, type) as the fetched warnings give them, for that date if there is one."""
    poster = data.get(region, {}).get("nb", {})
    return navn(region, poster.get(dato) or next(iter(poster.values()), None))


# ───────────────────────── Validate ─────────────────────────

def les_post(v, region: int) -> tuple[str, dict] | None:
    """(date, record) if the record can be trusted as a warning for this region, else None."""
    try:
        if v["RegionId"] != region or v["DangerLevel"] not in ("0", "1", "2", "3", "4", "5") or not isinstance(v["IsTendency"], bool):
            return None
        dato = str(dt.date.fromisoformat(v["ValidFrom"][:10]))
        if v["DangerLevel"] != "0":
            utc(v["PublishTime"])
    except (KeyError, TypeError, ValueError):
        return None
    return dato, v


def tolk(svar, region: int) -> dict[str, dict]:
    if not isinstance(svar, list):
        raise Feil(f"region {region}: not a list")
    ut: dict[str, dict] = {}
    for v in svar:
        post = les_post(v, region)
        if post and (post[0] not in ut or str(v.get("PublishTime")) > str(ut[post[0]].get("PublishTime"))):
            ut[post[0]] = v
    if not ut:
        raise Feil(f"region {region}: no readable record")
    return ut


# ───────────────────────── Fetch and cache ─────────────────────────

def _hent_region(nett: Nett, region: int, nr: int, fra: dt.date, til: dt.date) -> dict[str, dict]:
    r = nett.hent("varsom", "GET", f"{VARSOM_URL}/{region}/{nr}/{fra}/{til}")
    if r.status != 200:
        raise Feil(f"region {region}: HTTP {r.status}")
    return tolk(r.json(), region)


def hent(nett: Nett, mappe: Path, regioner: list[int], i_dag: dt.date, na: str) -> tuple[dict, dict]:
    """({region: {"hentet", "nb": {date: record}, "en": {...}}}, status). Never raises for a failing source."""
    fil = mappe / "varsom.json"
    try:
        lager = {int(k): v for k, v in json.loads(fil.read_text(encoding="utf-8")).items()}
    except (OSError, ValueError, AttributeError):
        lager = {}
    til = i_dag + dt.timedelta(8)
    jobber = [(r, sprak, nr) for r in sorted(set(regioner)) for sprak, nr in SPRAK]

    def en(job):
        region, sprak, nr = job
        try:
            return job, _hent_region(nett, region, nr, i_dag, til), None
        except Feil as e:
            return job, None, str(e)

    with ThreadPoolExecutor(4) as ex:
        svar = list(ex.map(en, jobber))

    feil = []
    viktige = (str(i_dag), str(i_dag + dt.timedelta(1)))
    ferske = set()
    for (region, sprak, _), poster, grunn in svar:
        post = lager.setdefault(region, {"hentet": None, "nb": {}, "en": {}})
        if poster is None:
            feil.append(grunn)
            continue
        post[sprak] = {d: v for d, v in (post[sprak] | poster).items() if d >= str(i_dag - dt.timedelta(1))}
        if sprak == "nb" and all(d in poster for d in viktige):  # up to date: today and tomorrow, on their own dates
            post["hentet"] = na
            ferske.add(region)
    data = {r: lager[r] for r in sorted(set(regioner))}
    mappe.mkdir(parents=True, exist_ok=True)
    fil.write_text(json.dumps({str(k): v for k, v in sorted(lager.items())}, ensure_ascii=False), encoding="utf-8")

    stempler = [p["hentet"] for p in data.values() if p["hentet"] and all(d in p["nb"] for d in viktige)]
    utgitt = [utc(v["PublishTime"]) for p in data.values() for v in p["nb"].values() if v["DangerLevel"] != "0"]
    ok = bool(data) and len(ferske) == len(data)
    mangler = sorted(set(data) - ferske)
    status = {"id": "varsom", "ok": ok, "hentet": min(stempler, default=None), "utgitt": max(utgitt, default=None),
              "feil": None if ok else (feil[0] if feil else f"no record for today and tomorrow in region {mangler[:5]}")}
    return data, status


# ───────────────────────── Contract shapes ─────────────────────────

def fare(data: dict, region: int | None, dato: str, i_dag: dt.date) -> dict:
    """Fare as in contracts.ts. "mangler" only for today and tomorrow; level 0 is "ikke-vurdert", never low."""
    if region is None:
        return {"status": "utenfor-norge", "niva": None, "region": None, "publisert": None, "lenke": SVERIGE_LENKE}
    v = data.get(region, {}).get("nb", {}).get(dato)
    tom = {"niva": None, "region": region, "publisert": None, "lenke": lenke(region, dato)}
    if v is None:
        naer = dato in (str(i_dag), str(i_dag + dt.timedelta(1)))
        return {"status": "mangler" if naer else "ikke-vurdert", **tom}
    if v["DangerLevel"] == "0":
        return {"status": "ikke-vurdert", **tom}
    return {"status": "tendens" if v["IsTendency"] else "varslet", "niva": int(v["DangerLevel"]), "region": region,
            "publisert": utc(v["PublishTime"]), "lenke": lenke(region, dato)}


def hoydeband(p: dict) -> dict | None:
    kode, a, b = p.get("ExposedHeightFill"), p.get("ExposedHeight1"), p.get("ExposedHeight2")
    if not isinstance(a, int) or not isinstance(b, int):
        return None
    if kode == 1:
        return {"type": "over", "fra": a}
    if kode == 2:
        return {"type": "under", "til": a}
    if kode == 3:
        return {"type": "over-og-under", "over": a, "under": b}
    if kode == 4:
        return {"type": "mellom", "fra": b, "til": a}
    return None


def _t(x) -> str | None:
    return (x.strip() or None) if isinstance(x, str) else None


def tekst(w: dict) -> dict:
    """VarsomTekst: the texts exactly as published."""
    problemer = []
    for p in w.get("AvalancheProblems") or []:
        bits = p.get("ValidExpositions")
        himmel = [r for r, bit in zip(RETNINGER, bits) if bit == "1"] if isinstance(bits, str) and re.fullmatch("[01]{8}", bits) else []
        problemer.append({"type": _t(p.get("AvalancheProblemTypeName")) or "", "arsak": _t(p.get("AvalCauseName")),
                          "sannsynlighet": _t(p.get("AvalProbabilityName")), "utloser": _t(p.get("AvalTriggerSimpleName")),
                          "storrelse": _t(p.get("DestructiveSizeExtName")), "utbredelse": _t(p.get("AvalPropagationName")),
                          "himmelretninger": himmel or None, "hoyde": hoydeband(p)})
    nod = _t(w.get("EmergencyWarning"))
    return {"nivaNavn": _t(w.get("DangerLevelName")), "hovedbudskap": w.get("MainText") or "",
            "nodvarsel": None if nod in ("Ikke gitt", "Not given") else nod,
            "rad": [a["Text"] for a in w.get("AvalancheAdvices") or [] if a.get("Text")], "problemer": problemer}


def fil(data: dict, dager: list[str], i_dag: dt.date, kjort: str) -> dict:
    """varsom.json for the regions in `data`."""
    regioner = []
    for region, post in data.items():
        rader = []
        for dato in dager:
            nb, en = post["nb"].get(dato), post["en"].get(dato)
            vurdert = nb is not None and nb["DangerLevel"] != "0"
            try:
                neste = utc(nb["NextWarningTime"]) if vurdert else None
            except (KeyError, TypeError, ValueError):
                neste = None
            rader.append({"dato": dato, "fare": fare(data, region, dato, i_dag),
                          "varselId": nb.get("RegId") if vurdert else None, "nesteVarsel": neste,
                          "nb": tekst(nb) if vurdert else None,
                          # an English text for another level or publication would contradict the badge
                          "en": tekst(en) if vurdert and en and en.get("DangerLevel") == nb["DangerLevel"] else None})
        n, t = regionnavn(data, region, dager[0])
        regioner.append({"id": region, "navn": n, "type": t, "hentet": post["hentet"], "dager": rader})
    return {"kjort": kjort, "kreditering": KREDIT, "regioner": regioner}
