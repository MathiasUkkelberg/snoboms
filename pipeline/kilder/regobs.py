"""Regobs snow surface observations: fetch, validate, cache, report.

Only rating, surface, depth, height, time, position and a link are kept (contracts.ts Observasjon). Names, free text and
photos are dropped as each answer is read, so they never reach the cache.

"The last 5 days" are today and the four days before it, Oslo dates, judged on each observation's own time, for live and
cached data alike. A record that can't be trusted is skipped on its own. An empty answer counts as a failure: the last
good answer is kept, and it empties itself as its observations age.
"""
from __future__ import annotations

import datetime as dt
import json
import math
from pathlib import Path
from zoneinfo import ZoneInfo

from pipeline.kilder import sonde
from pipeline.kilder.nett import Feil, Nett

OSLO, UTC = ZoneInfo("Europe/Oslo"), dt.timezone.utc
URL = "https://api.regobs.no/v5/Search"
LENKE = "https://www.regobs.no/Registration/{}"
DAGER = 5
SIDE, SIDER = 500, 5            # records per request (the API's largest), requests at most
NAER_KM = 10
FELT = ("id", "tid", "lat", "lon", "hoyde", "region", "fore", "overflate", "nysno24", "snodybde", "lenke")


def les_post(o) -> dict | None:
    """One registration -> an Observasjon without `naer`. None = nothing about the snow surface in it, or outside our
    regions. Raises when it can't be trusted."""
    tolket = sonde.tolk_regobs([o])                      # position, time zone, rating code, depths in metres
    if not tolket:
        return None
    p, sted = tolket[0], o["ObsLocation"]
    region = sted.get("ForecastRegionTID")
    if region not in sonde.REGIONER:
        return None
    hoyde = p["hoyde"]
    overflate = p["overflate"]
    ut = {"id": p["id"], "tid": p["tid"].astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"), "lat": float(p["lat"]),
          "lon": float(p["lon"]), "hoyde": hoyde if isinstance(hoyde, (int, float)) and 0 < hoyde <= 2500 else None,
          "region": int(region), "fore": p["fore"],
          "overflate": overflate if isinstance(overflate, str) and 0 < len(overflate) <= 80 else None,
          "nysno24": p["nysno24_cm"], "snodybde": p["snodybde_cm"], "lenke": LENKE.format(p["id"])}
    if all(ut[k] is None for k in ("fore", "overflate", "nysno24", "snodybde")):
        return None
    return ut


def i_vinduet(obs: list[dict], na: dt.datetime, i_dag: dt.date) -> list[dict]:
    """The last DAGER days, nothing from the future, newest first, one per id."""
    fra, ut = i_dag - dt.timedelta(DAGER - 1), {}
    for o in obs:
        t = dt.datetime.fromisoformat(o["tid"])
        if t.astimezone(OSLO).date() >= fra and t <= na + dt.timedelta(hours=1):
            ut[o["id"]] = o
    return sorted(ut.values(), key=lambda o: (o["tid"], o["id"]), reverse=True)


def _hent_live(nett: Nett, i_dag: dt.date) -> tuple[list[dict], int, bool]:
    """(observations, records skipped as untrustworthy, more than we fetch)."""
    sporring = sonde.regobs_soek(i_dag - dt.timedelta(DAGER - 1), i_dag)
    obs, svikt, lest = [], 0, 0
    for side in range(SIDER):
        r = nett.hent("regobs", "POST", URL, timeout=30, data=sporring | {"NumberOfRecords": SIDE, "Offset": side * SIDE})
        if r.status != 200:
            raise Feil(f"HTTP {r.status}")
        svar = r.json()
        if not isinstance(svar, list):
            raise Feil("the answer is not a list")
        lest += len(svar)
        for o in svar:
            try:
                post = les_post(o)
            except (sonde.Feil, KeyError, TypeError, ValueError, AttributeError, IndexError):
                svikt += 1
                continue
            if post:
                obs.append(post)
        if len(svar) < SIDE:
            break
    else:
        return obs, svikt, True
    if not lest:
        raise Feil("the answer is empty")
    if svikt and not obs:
        raise Feil(f"none of the records could be read ({svikt})")
    return obs, svikt, False


def les_cache(mappe: Path) -> tuple[list[dict], str | None]:
    try:
        lager = json.loads((mappe / "regobs.json").read_text(encoding="utf-8"))
        obs = [{k: o[k] for k in FELT} for o in lager["observasjoner"]]
        for o in obs:
            dt.datetime.fromisoformat(o["tid"])
        return obs, str(lager["hentet"])
    except (OSError, ValueError, KeyError, TypeError):
        return [], None


def hent(nett: Nett, mappe: Path, na: dt.datetime, i_dag: dt.date) -> tuple[list[dict], dict]:
    """(observations of the last 5 days, status). Never raises for a failing source."""
    status = {"id": "regobs", "ok": False, "hentet": None, "utgitt": None, "feil": None}
    try:
        obs, svikt, avkortet = _hent_live(nett, i_dag)
    except Feil as e:
        gamle, hentet = les_cache(mappe)
        gamle = i_vinduet(gamle, na, i_dag)
        status.update(feil=str(e), hentet=hentet if gamle else None)
        return gamle, status
    obs = i_vinduet(obs, na, i_dag)
    merknader = [f"{svikt} records skipped as unreadable" if svikt else None,
                 f"only the first {SIDE * SIDER} records read" if avkortet else None]
    status.update(ok=True, hentet=na.strftime("%Y-%m-%dT%H:%M:%SZ"), feil="; ".join(x for x in merknader if x) or None)
    mappe.mkdir(parents=True, exist_ok=True)
    ny = mappe / "regobs.ny.json"
    ny.write_text(json.dumps({"hentet": status["hentet"], "observasjoner": obs}, ensure_ascii=False), encoding="utf-8")
    ny.replace(mappe / "regobs.json")
    return obs, status


def km(a: float, b: float, c: float, d: float) -> float:
    """Great-circle distance between (lat a, lon b) and (lat c, lon d)."""
    a, b, c, d = map(math.radians, (a, b, c, d))
    h = math.sin((c - a) / 2) ** 2 + math.cos(a) * math.cos(c) * math.sin((d - b) / 2) ** 2
    return 2 * 6371.0 * math.asin(math.sqrt(h))


def fil(obs: list[dict], steder: list[dict], kjort: str) -> dict:
    """obs.json. `steder`: the published places; `naer` is never taken from the cache."""
    ut = []
    for o in obs:
        avstander = sorted((km(o["lat"], o["lon"], s["lat"], s["lon"]), s["id"]) for s in steder)
        ut.append(o | {"naer": [{"sted": i, "km": round(d, 1)} for d, i in avstander if d <= NAER_KM]})
    return {"kjort": kjort, "observasjoner": ut}
