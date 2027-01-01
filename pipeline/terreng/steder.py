"""Builds data-static/steder-terreng.json from data-static/steder.json.

    .venv/bin/python -m pipeline.terreng.steder            compute new or moved places only (no network if none)
    .venv/bin/python -m pipeline.terreng.steder --alle     compute everything again

Run it again after every change to steder.json. Needs requirements-dev.txt (rasterio, shapely, scipy).
One row (contracts.ts StedTerreng) for every place that isn't 'avvist'.

`grunnlag.json` beside this file is the memory and the evidence: what each row was computed from, where the summit
was found, which height it was checked against, steepness classes, both driving times with date, and an INTERNAL
slope check that is never published.

topp        Norway: the local summit in Kartverket's terrain model (while its WCS is down: in the coarser point-height
            service, and measured again on the next run). Sweden: in GLO-30. Where topper's text or
            kjente_hoyder.json or Wikidata gives a height, the summit that matches it (the name register's point is
            often on a shoulder, or in the middle of a massif). Lift-served places are not moved to another summit.
heng        25 m GLO-30, see helning.py. Around the summit (tur, bratt) or the place point (heis).
skog        skiable slopes with trees (ESA WorldCover) around the same point, see skog.py.
kjoretid    only for 'godkjent' places with a parking point, see vei.py. `ferje` goes with it.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import re
import sys
from pathlib import Path

import numpy as np

from pipeline.terreng import dem, helning, skog, vei

MODUL = Path(__file__).resolve().parent
ROT = MODUL.parents[1]
FAKTA = ROT / "data-static" / "steder.json"
UT = ROT / "data-static" / "steder-terreng.json"
GRUNNLAG = MODUL / "grunnlag.json"
VERSJON = 1                                        # bump when the method changes: every row is computed again
VARSOM_REGIONER = "https://api01.nve.no/hydrology/forecast/avalanche/v6.3.2/api/Region/"
TREFF_M = 15                                       # a summit "matches" a sourced height within this
VETO_GRADER = 30
PAA_PUNKTET = "navnepunktet har kildehøyden, men er ikke en lokal topp"


def i_dag() -> str:
    return dt.date.today().isoformat()


def les(p: Path, tom):
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else tom


def skriv(p: Path, tekst: str):
    tmp = p.with_name(p.name + ".tmp")
    tmp.write_text(tekst, encoding="utf-8")
    os.replace(tmp, p)


# ───────────── summit ─────────────

def omtale_hoyde(sted: dict) -> float | None:
    m = re.search(r"\((\d[\d ]{1,4}\d)\s*moh\.?\)", (sted.get("omtale") or {}).get("nb", ""))
    return float(m.group(1).replace(" ", "")) if m else None


def kilde_hoyde(sted: dict, kjente: dict) -> tuple[float | None, str | None]:
    """(height, where it comes from) as somebody else states it: our check, never the stored number."""
    if sted["id"] in kjente:
        return float(kjente[sted["id"]]["m"]), kjente[sted["id"]]["url"]
    if omtale_hoyde(sted) is not None:
        return omtale_hoyde(sted), "omtale i steder.json"
    if sted["land"] == "SE":
        for k in sted["kilder"]:
            q = re.search(r"wikidata\.org/wiki/(Q\d+)", k["url"])
            if q:
                e = dem.hent("https://www.wikidata.org/w/api.php",
                             params={"action": "wbgetentities", "ids": q.group(1), "props": "claims", "format": "json"}).json()
                h = e["entities"][q.group(1)]["claims"].get("P2044")
                if h:
                    return float(h[0]["mainsnak"]["datavalue"]["value"]["amount"]), k["url"]
    return None, None


def velg_topp(rute: dem.Rute, x: float, y: float, heis: bool, fasit: float | None) -> tuple[float, float, float, str | None]:
    """(x, y, height, remark) of the summit that belongs to the point."""
    from scipy import ndimage

    z = np.where(np.isnan(rute.z), -1.0, rute.z)
    gx, gy = rute.xy()
    d = np.hypot(gx - x, gy - y)

    def hoyest(maske):
        i = np.unravel_index(np.argmax(np.where(maske, z, -9.0)), z.shape)
        return float(gx[0, i[1]]), float(gy[i[0], 0]), float(z[i])

    naer = hoyest(d <= 100)
    if heis:
        return (*naer, None)
    r = int(round(100 / rute.r))
    topper = (z == ndimage.maximum_filter(z, size=2 * r + 1)) & (z > 0)
    if fasit is not None:
        passer = topper & (np.abs(z - fasit) <= TREFF_M) & (d <= 2500)
        if passer.any():
            i = np.unravel_index(np.argmin(np.where(passer, d, np.inf)), z.shape)
            eget = rute.celle(x, y)                                  # the point itself: no climbing
            if d[i] > 500 and abs(float(z[eget]) - fasit) <= 5:
                return x, y, float(z[eget]), PAA_PUNKTET
            return float(gx[0, i[1]]), float(gy[i[0], 0]), float(z[i]), None
        if abs(naer[2] - fasit) <= TREFF_M:
            return (*naer, None)
    under = topper & (d <= 300)
    merknad = None if fasit is None else f"fant ingen topp med kildehøyden {fasit:.0f} m"
    if under.any():
        return (*hoyest(under), merknad)
    return (*naer, "ingen lokal topp innen 300 m av navnepunktet: høyden gjelder punktet, ikke sikkert toppen")


def topp_fra_punkter(x: float, y: float, heis: bool, fasit: float | None) -> tuple[float, float, float, str | None, str]:
    """(x, y, height, remark, source) when Kartverket's WCS doesn't answer: the summit is found in GLO-30 and then
    measured in Kartverket's point-height service, 5 m apart and 1 m around the highest point."""
    tx, ty, _, merknad = velg_topp(dem.glo30(x, y, 2600, 10), x, y, heis, fasit)
    halv = 25 if heis else 60
    for _ in range(3):
        rute, _ = dem.punktrute(tx - halv, ty - halv, tx + halv, ty + halv, 5)
        i = np.unravel_index(np.nanargmax(rute.z), rute.z.shape)
        gx, gy = rute.xy()
        paa_kanten = 0 in i or i[0] == rute.z.shape[0] - 1 or i[1] == rute.z.shape[1] - 1
        tx, ty = float(gx[0, i[1]]), float(gy[i[0], 0])
        if heis or not paa_kanten:
            break
    else:
        merknad = "høyeste punkt lå fortsatt på kanten av søkevinduet: høyden er ikke sikkert toppen"
    fin, kilder = dem.punktrute(tx - 5, ty - 5, tx + 6, ty + 6, 1)
    i = np.unravel_index(np.nanargmax(fin.z), fin.z.shape)
    gx, gy = fin.xy()
    return float(gx[0, i[1]]), float(gy[i[0], 0]), float(fin.z[i]), merknad, f"kartverket-punkt ({kilder})"


def topp_fra_wcs(x: float, y: float, heis: bool, fasit: float | None) -> tuple[float, float, float, str | None, str]:
    for halv in (800, 2600):
        rute = dem.kartverket(x - halv, y - halv, x + halv, y + halv, 10)
        tx, ty, h, merknad = velg_topp(rute, x, y, heis, fasit)
        if heis or (fasit is not None and abs(h - fasit) <= TREFF_M):
            break
    fin = dem.kartverket(tx - 25, ty - 25, tx + 25, ty + 25, 1)          # sharp peaks: the 1 m model
    if merknad == PAA_PUNKTET:
        h = float(fin.z[fin.celle(tx, ty)])
    else:
        i = np.unravel_index(np.nanargmax(fin.z), fin.z.shape)
        gx, gy = fin.xy()
        tx, ty, h = float(gx[0, i[1]]), float(gy[i[0], 0]), float(fin.z[i])
    return tx, ty, h, merknad, "kartverket-dtm"


def selve_punktet(sted: dict, x: float, y: float) -> tuple[float, float, float, str | None, str]:
    """The height of the place point itself: a lift top that isn't a summit is never moved uphill."""
    try:
        fin = dem.kartverket(x - 25, y - 25, x + 25, y + 25, 1)
        return x, y, float(fin.z[fin.celle(x, y)]), None, "kartverket-dtm"
    except RuntimeError:
        h, kilde = dem.punkthoyder([(sted["lat"], sted["lon"])])[0]
        return x, y, float(h), None, f"kartverket-punkt ({kilde})"


def finn_topp(sted: dict, fasit: float | None, heis: bool) -> dict:
    x, y = dem.TIL_UTM.transform(sted["lon"], sted["lat"])
    if heis and sted["type"] != "heis" and sted["land"] == "NO":
        tx, ty, h, merknad, kilde = selve_punktet(sted, x, y)
    elif sted["land"] == "NO":
        try:
            tx, ty, h, merknad, kilde = topp_fra_wcs(x, y, heis, fasit)
        except RuntimeError as e:
            print(f"{sted['id']}: {e}; bruker Kartverkets punkthøyder", flush=True)
            tx, ty, h, merknad, kilde = topp_fra_punkter(x, y, heis, fasit)
    else:
        rute = dem.glo30(x, y, 2600, 10)
        tx, ty, h, merknad = velg_topp(rute, x, y, heis, fasit)
        kilde = "copernicus-glo30"
    if fasit is not None and merknad is None and abs(h - fasit) > TREFF_M:
        merknad = f"avviker {h - fasit:+.0f} m fra kildehøyden {fasit:.0f} m"
    if merknad is None and not heis and np.hypot(tx - x, ty - y) > 500:
        merknad = f"toppen ligger {np.hypot(tx - x, ty - y):.0f} m fra navnepunktet"
    lon, lat = dem.FRA_UTM.transform(tx, ty)
    return {"m": int(round(h)), "lat": round(lat, 5), "lon": round(lon, 5), "x": round(tx), "y": round(ty), "kilde": kilde,
            "fra_navnepunkt_m": int(round(float(np.hypot(tx - x, ty - y)))), "merknad": merknad}


def er_heispunkt(sted: dict, kjente: dict) -> bool:
    """A lift-served place, or one whose point is the top of a lift and not a summit (kjente_hoyder.json)."""
    return sted["type"] == "heis" or bool(kjente.get(sted["id"], {}).get("heispunkt"))


def midtpunkt(sted: dict, topp: dict, heis: bool) -> tuple[float, float]:
    """What the slopes are counted around: the place point for lifts, the summit for the rest."""
    return dem.TIL_UTM.transform(sted["lon"], sted["lat"]) if heis else (topp["x"], topp["y"])


# ───────────── avalanche region ─────────────

def regioner() -> list[tuple[int, object]]:
    from shapely.geometry import Polygon

    ut = []
    for r in dem.hent(VARSOM_REGIONER).json():
        for ring in r["Polygon"]:
            punkter = [tuple(map(float, p.split(",")))[::-1] for p in ring.split()]          # "lat,lon"
            ut.append((r["Id"], Polygon(punkter)))
    assert len(ut) > 20, "Varsom's region list looks incomplete"
    return ut


def finn_region(lat: float, lon: float, polygoner: list) -> tuple[int, int]:
    """(region id, km outside it). A Norwegian point outside every polygon (on the border) gets the nearest one."""
    from shapely.geometry import Point
    from shapely.ops import nearest_points

    p = Point(lon, lat)
    for i, pg in polygoner:
        if pg.covers(p):
            return i, 0
    i, pg = min(polygoner, key=lambda r: r[1].distance(p))
    q = nearest_points(pg, p)[0]
    a, b = dem.TIL_UTM.transform(q.x, q.y), dem.TIL_UTM.transform(lon, lat)
    return i, max(1, int(round(float(np.hypot(a[0] - b[0], a[1] - b[1])) / 1000)))


# ───────────── the internal slope check ─────────────

def veto(parkering: dict, topp: dict) -> int | None:
    """Lowest slope threshold (degrees, 10 m terrain) that still joins the parking to the summit. INTERNAL."""
    px, py = dem.TIL_UTM.transform(parkering["lon"], parkering["lat"])
    tx, ty = topp["x"], topp["y"]
    rute = dem.kartverket(min(px, tx) - 1500, min(py, ty) - 1500, max(px, tx) + 1500, max(py, ty) + 1500, 10)
    return helning.laveste_terskel(rute, (px, py), (tx, ty))


# ───────────── the build ─────────────

def lagre(rader: list, grunnlag: dict):
    """Rows first: if we stop between the two, the old key in grunnlag.json makes the next run compute again."""
    skriv(UT, "[\n" + ",\n".join(json.dumps(r, ensure_ascii=False, separators=(",", ":")) for r in rader) + "\n]\n")
    skriv(GRUNNLAG, json.dumps(grunnlag, ensure_ascii=False, indent=1) + "\n")


def bygg(alle: bool = False) -> int:
    steder = [s for s in les(FAKTA, []) if s["status"] != "avvist"]
    assert len({s["id"] for s in steder}) == len(steder), "same id twice"
    grunnlag = les(GRUNNLAG, {})
    rader = {r["id"]: r for r in les(UT, [])}
    kjente = les(MODUL / "kjente_hoyder.json", {})
    lat_region = lat_stengte = lat_ubekreftet = None
    ut, nye_grunnlag, endret, usjekket = [], {}, [], []

    for sted in steder:
        sid = sted["id"]
        rad, g = rader.get(sid), dict(grunnlag.get(sid) or {})
        nokkel = [VERSJON, sted["lat"], sted["lon"], sted["type"], sted["land"], kjente.get(sid, {}).get("m") or omtale_hoyde(sted)]
        reserve = str(g.get("topp", {}).get("kilde", "")).startswith("kartverket-punkt")        # measured while the WCS was down
        if alle or rad is None or g.get("nokkel") != nokkel or reserve:
            fasit, fra = kilde_hoyde(sted, kjente)
            topp = finn_topp(sted, fasit, er_heispunkt(sted, kjente))
            sx, sy = midtpunkt(sted, topp, er_heispunkt(sted, kjente))
            avvik = helning.nordavvik(sted["lat"], sted["lon"])
            h = helning.heng(dem.glo30(sx, sy, helning.RADIUS + 100), sx, sy, avvik)
            if sted["land"] == "NO":
                lat_region = lat_region or regioner()
                region, utenfor = finn_region(sted["lat"], sted["lon"], lat_region)
            else:
                region, utenfor = None, 0
            rad = {"id": sid, "topp": topp["m"], "skiHoyde": h["skiHoyde"] or [topp["m"], topp["m"]], "heng": h["heng"],
                   "kjoretid": None, "varsomRegion": region}
            g = {"nokkel": nokkel, "regnet": i_dag(), "topp": topp, "kildehoyde": None if fasit is None else {"m": fasit, "fra": fra},
                 "nordavvik": round(avvik, 2), "klasser": h["klasser"], "region_utenfor_km": utenfor,
                 "ingen_skiterreng": h["skiHoyde"] is None}
            endret.append(sid)
            print(f"{sid}: topp {topp['m']} m" + (f" ({topp['merknad']})" if topp["merknad"] else "")
                  + f", {sum(h['heng'].values())} ha, region {region}" + (f" ({utenfor} km utenfor)" if utenfor else ""), flush=True)

        sx, sy = midtpunkt(sted, g["topp"], er_heispunkt(sted, kjente))
        nokkel_skog = [skog.REGEL, round(sx), round(sy)]
        if "skog" not in rad or g.get("skog", {}).get("nokkel") != nokkel_skog:
            rad["skog"] = skog.rundt(sx, sy)
            g["skog"] = {"nokkel": nokkel_skog, "regnet": i_dag()}
            endret.append(sid)
            print(f"{sid}: skog {rad['skog']}", flush=True)

        p = sted.get("parkering")
        if sted["status"] == "godkjent" and p:
            if g.get("vei", {}).get("parkering") != [p["lat"], p["lon"]] or g["vei"].get("regel") != vei.REGEL:
                lat_stengte = lat_stengte or vei.stengte_veier()
                lat_ubekreftet = lat_ubekreftet or vei.ubekreftede_veier()
                v = vei.kjoretid(p["lat"], p["lon"], lat_stengte, lat_ubekreftet)
                g["vei"] = {"parkering": [p["lat"], p["lon"]], "dato": i_dag(), **v}
                endret.append(sid)
                print(f"{sid}: vei {v['osrm_t']} t / {v['valhalla_t']} t, snapp {v['snapp_m']} m"
                      + (f", NULL: {v['hvorfor_null']}" if v["hvorfor_null"] else ""), flush=True)
            rad["kjoretid"] = g["vei"]["kjoretid"]
            if sted["type"] == "tur" and sted["land"] == "NO" and g.get("veto", {}).get("punkter") != [p["lat"], p["lon"], g["topp"]["x"], g["topp"]["y"]]:
                try:
                    t = veto(p, g["topp"])
                except RuntimeError as e:                        # no answer is not a pass: the next run tries again
                    g.pop("veto", None)
                    usjekket.append(sid)
                    print(f"{sid}: {e}", flush=True)
                else:
                    g["veto"] = {"punkter": [p["lat"], p["lon"], g["topp"]["x"], g["topp"]["y"]], "laveste_terskel": t, "dato": i_dag()}
                    endret.append(sid)
                    print(f"{sid}: intern helningssjekk, laveste terskel {t}", flush=True)
        else:
            rad["kjoretid"] = None
        if rad["kjoretid"] is None:
            rad.pop("ferje", None)
        else:
            rad["ferje"] = g["vei"]["ferge"]
        ut.append(rad)
        nye_grunnlag[sid] = g
        # save as we go, so a source that fails late doesn't cost the whole run
        if endret and endret[-1] == sid:
            rader[sid], grunnlag[sid] = rad, g
            lagre([rader[s["id"]] for s in steder if s["id"] in rader], grunnlag)

    lagre(ut, nye_grunnlag)

    for sid, g in nye_grunnlag.items():
        if (g.get("veto", {}).get("laveste_terskel") or 0) > VETO_GRADER:
            print(f"TIL topper: {sid} er 'tur', men fra parkeringen nås toppen bare gjennom ruter brattere enn {VETO_GRADER} grader "
                  f"(laveste terskel {g['veto']['laveste_terskel']})")
    for sid in usjekket:
        print(f"IKKE SJEKKET: {sid} er 'tur' uten helningssjekk (Kartverket svarte ikke). Kjør på nytt senere.")
    print(f"{len(ut)} rows, {len(set(endret))} computed now, {UT.stat().st_size} bytes")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--alle", action="store_true", help="compute every place again")
    return bygg(ap.parse_args().alle)


if __name__ == "__main__":
    sys.exit(main())
