"""Regobs snow surface observations: fetch, validate, cache, report.

Only rating, surface, depth, height, time, position and a link are kept (contracts.ts Observasjon). Names, free text and
photos are dropped as each answer is read, so they never reach the cache.

"The last 5 days" are today and the four days before it, Oslo dates, judged on each observation's own time, for live and
cached data alike. A record that can't be trusted is skipped on its own. An empty answer counts as a failure: the last
good answer is kept, and it empties itself as its observations age.

The ratings for "Treffer vi?" (hent_vurderinger) are a query of their own: everything rated since the first archive file,
asked at most once a day and kept in its own cache file. They are history and never age out.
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
FRA_VURDERT = dt.date(2026, 12, 31)    # the first day with an archive file to compare with
SESONG_SIDER = 20                      # requests at most: a winter has a few thousand records
VURDERT = "regobs_vurderinger.json"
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


def i_vinduet(obs: list[dict], na: dt.datetime, i_dag: dt.date, fra: dt.date | None = None) -> list[dict]:
    """From `fra` (the last DAGER days) on, nothing from the future, newest first, one per id."""
    fra, ut = fra or i_dag - dt.timedelta(DAGER - 1), {}
    for o in obs:
        t = dt.datetime.fromisoformat(o["tid"])
        if t.astimezone(OSLO).date() >= fra and t <= na + dt.timedelta(hours=1):
            ut[o["id"]] = o
    return sorted(ut.values(), key=lambda o: (o["tid"], o["id"]), reverse=True)


def _hent_live(nett: Nett, i_dag: dt.date, fra: dt.date | None = None, sider: int = SIDER) -> tuple[list[dict], int, bool]:
    """(observations, records skipped as untrustworthy, more than we fetch)."""
    sporring = sonde.regobs_soek(fra or i_dag - dt.timedelta(DAGER - 1), i_dag)
    obs, svikt, lest = [], 0, 0
    for side in range(sider):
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


def les_cache(mappe: Path, navn: str = "regobs.json") -> tuple[list[dict], str | None]:
    try:
        lager = json.loads((mappe / navn).read_text(encoding="utf-8"))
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
    _skriv_cache(mappe / "regobs.json", status["hentet"], obs)
    return obs, status


def _skriv_cache(fil: Path, hentet: str, obs: list[dict]) -> None:
    fil.parent.mkdir(parents=True, exist_ok=True)
    ny = fil.with_suffix(".ny")
    ny.write_text(json.dumps({"hentet": hentet, "observasjoner": obs}, ensure_ascii=False), encoding="utf-8")
    ny.replace(fil)


def hent_vurderinger(nett: Nett, mappe: Path, na: dt.datetime, i_dag: dt.date, hent_ny: bool = True) -> tuple[list[dict] | None, str]:
    """(every rated observation since FRA_VURDERT, one line for the log). Records as in FELT with `fore` set, so never a name.
    Fetched once per Oslo day. `hent_ny=False` (Regobs just failed) or a failed fetch gives the last good answer; None =
    there is none. Never raises for a failing source."""
    gamle, hentet = les_cache(mappe, VURDERT)
    try:
        ferske = hentet is not None and dt.datetime.fromisoformat(hentet).astimezone(OSLO).date() == i_dag
        gamle = [o for o in i_vinduet(gamle, na, i_dag, FRA_VURDERT) if o["fore"] in (1, 2, 3, 4, 5)]
    except (ValueError, TypeError):
        gamle, hentet, ferske = [], None, False
    if ferske:
        return gamle, f"{len(gamle)} ratings, fetched earlier today"
    grunn = "Regobs is down"
    if hent_ny:
        try:
            obs, _, avkortet = _hent_live(nett, i_dag, FRA_VURDERT, SESONG_SIDER)
        except Feil as e:
            grunn = str(e)
        else:
            ny = [o for o in i_vinduet(obs, na, i_dag, FRA_VURDERT) if o["fore"] is not None]
            _skriv_cache(mappe / VURDERT, na.strftime("%Y-%m-%dT%H:%M:%SZ"), ny)
            return ny, f"{len(ny)} ratings since {FRA_VURDERT}" + (f", only the first {SIDE * SESONG_SIDER} records read" if avkortet else "")
    if hentet is None:
        return None, f"no ratings ({grunn}), the real hits are left out"
    return gamle, f"{len(gamle)} ratings, kept from {hentet} ({grunn})"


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
