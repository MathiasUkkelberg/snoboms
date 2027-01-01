"""The terrain scan: everything static the map needs, from one command.

    .venv/bin/python -m pipeline.terreng.celler                        about 4 minutes on 31 December 2026 (download size not measured)
    .venv/bin/python -m pipeline.terreng.celler --mellomlager DIR      keeps what was counted per block (not the heights)

Writes data-static/celler.npz, web/public/terreng/ (cell index, slope mask, hillshade, regions, towns),
fixtures/utm33.json and grunnlag_celler.json (what was counted, dropped and why).

Heights are streamed from GLO-30 and never written to disk. Stops below 2 GB free disk (swap counts too). Needs requirements-dev.txt and the network:
AWS (heights), NVE (which cells have data, regions), Kartverket, Miljoedirektoratet, Naturvaardsverket, Wikidata.

A cell is in the scan when at least ANDEL of it is 18-42 degrees above 250 m (helning.py), it lies in one of the
regions of omraader.py, NVE has snow data for it, and no area with an entry ban touches its skiable slopes.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import io
import json
import os
import shutil
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
import requests
import shapely
from shapely.geometry import mapping

from pipeline.kilder import sonde
from pipeline.kilder.nett import UA
from pipeline.terreng import dem, fliser, helning, omraader, rutenett

MODUL = Path(__file__).resolve().parent
ROT = MODUL.parents[1]
NPZ = ROT / "data-static" / "celler.npz"
WEB = ROT / "web" / "public" / "terreng"
RAPPORT = MODUL / "grunnlag_celler.json"
UTM33 = MODUL / "fixtures" / "utm33.json"
VERSJON = 1                     # of the method: part of the block cache's name
ANDEL = 0.10                    # share of a cell that must be skiable; chosen so that 30 000-38 000 cells remain
FOR_ANDEL = 0.04                # cells NVE is asked about (so ANDEL can be moved without asking again)
ANTALL = (30_000, 38_000)
SIDE = rutenett.CELLER_PR_BLOKK * 1000        # metres along a block


def kandidater(varsom: dict, norge) -> dict:
    """Every 1 km cell whose centre lies in a region."""
    from shapely.ops import unary_union

    alt = unary_union([v[1] for v in varsom.values()] + [shapely.box(*omraader.SVERIGEBOKS)])
    lo0, la0, lo1, la1 = alt.bounds
    ramme = np.linspace(0, 1, 60)
    lon = np.r_[lo0 + (lo1 - lo0) * ramme, lo0 + (lo1 - lo0) * ramme, np.full(60, lo0), np.full(60, lo1)]
    lat = np.r_[np.full(60, la0), np.full(60, omraader.NORD_GRENSE), la0 + (omraader.NORD_GRENSE - la0) * ramme,
                la0 + (omraader.NORD_GRENSE - la0) * ramme]
    lat[(lat < 60.9)] = 60.9                      # Hedmark reaches far south; omraader cuts it at 61.6 and Jotunheimen ends north of 60.9
    x, y = dem.TIL_UTM.transform(lon, lat)
    kol = np.arange((min(x) - rutenett.X_NULL) // 1000, (max(x) - rutenett.X_NULL) // 1000 + 1).astype(int)
    rad = np.arange((rutenett.Y_NULL - max(y)) // 1000, (rutenett.Y_NULL - min(y)) // 1000 + 1).astype(int)
    indeks = rutenett.gts(rad[:, None], kol[None, :]).ravel()
    cx, cy = rutenett.sentrum(indeks)
    lon, lat = dem.FRA_UTM.transform(cx, cy)
    region, tall = omraader.regioner_for(lon, lat, varsom, norge)
    med = region > 0
    return {"gts": indeks[med], "lon": lon[med], "lat": lat[med], "region": region[med], "tall": tall}


def tell_blokk(br: int, bk: int, finnes: set, forbud_tre, villrein_tre) -> dict:
    """Stream one block's heights and count every cell in it. The heights are dropped when this returns."""
    nok_disk()
    from rasterio.features import rasterize
    from rasterio.transform import from_origin

    x0, y1 = bk * SIDE + rutenett.X_NULL, rutenett.Y_NULL - br * SIDE
    halo = rutenett.HALO * rutenett.PIKSEL
    rute = dem.glo30(x0 + SIDE / 2, y1 - SIDE / 2, SIDE / 2 + halo, rutenett.PIKSEL, finnes=finnes)
    assert (rute.x0, rute.y1) == (x0 - halo, y1 + halo)
    n, p = rutenett.CELLER_PR_BLOKK, rutenett.PR_CELLE
    cx, cy = rutenett.sentrum(rutenett.gts(br * n + np.arange(n)[:, None], bk * n + np.arange(n)[None, :]))
    lon, lat = dem.FRA_UTM.transform(cx, cy)

    def flate(tre, alle_beroerte):
        geom, strtre = tre
        traff = [geom[i] for i in strtre.query(shapely.box(x0, y1 - SIDE, x0 + SIDE, y1))]
        if not traff:
            return np.zeros((n * p, n * p), bool)
        return rasterize(traff, out_shape=(n * p, n * p), transform=from_origin(x0, y1, rutenett.PIKSEL, rutenett.PIKSEL),
                         all_touched=alle_beroerte, dtype="uint8").astype(bool)

    t = rutenett.celletall(rute.z, helning.nordavvik(lat, lon), flate(forbud_tre, True), flate(villrein_tre, False))
    t["maske"] = np.packbits(t["maske"])
    return t


def nok_disk():
    """The build uses about 1.5 GB of memory, which can turn into swap."""
    ledig = shutil.disk_usage(ROT).free
    assert ledig > 2e9, f"only {ledig / 1e9:.1f} GB free disk: stopping"


def les_blokk(br, bk, finnes, forbud_tre, villrein_tre, lager: Path | None) -> dict:
    fil = lager / f"blokk{VERSJON}_{br}_{bk}.npz" if lager else None
    if fil and fil.exists():
        with np.load(fil) as f:
            return dict(f)
    t = tell_blokk(br, bk, finnes, forbud_tre, villrein_tre)
    if fil:
        tmp = fil.with_suffix(".tmp.npz")
        np.savez_compressed(tmp, **t)
        os.replace(tmp, fil)
    return t


# ───────────── which cells does NVE have data for ─────────────

def _nve(okt: requests.Session, celler: list[int], dato: str) -> dict[int, bool]:
    for forsok in range(5):
        try:
            r = okt.post(sonde.GTS_URL, timeout=120, json={"Theme": "sd", "StartDate": dato, "EndDate": dato, "Format": "json",
                                                          "CellIndexCsv": ",".join(map(str, celler))})
        except requests.RequestException as e:
            feil = type(e).__name__
        else:
            if r.status_code == 200:
                svar = {c["CellIndex"]: c["Data"][0] is not None and c["Data"][0] < 65535 for c in r.json()["CellTimeSeries"]}
                return {c: svar.get(c, False) for c in celler}
            if sonde.er_sjocelle(r.status_code, r.text):            # one cell without data fails the whole batch
                if len(celler) == 1:
                    return {celler[0]: False}
                m = len(celler) // 2
                return _nve(okt, celler[:m], dato) | _nve(okt, celler[m:], dato)
            feil = f"HTTP {r.status_code}"
        time.sleep(5 * (forsok + 1))
    raise RuntimeError(f"NVE did not answer: {feil}. No cell is dropped because of that; run again")


def har_data(celler: list[int], lager: Path | None) -> tuple[dict[int, bool], str]:
    fil = lager / "nve.json" if lager else None
    kjent, dato = {}, str(dt.date.today())
    if fil and fil.exists():
        j = json.loads(fil.read_text())
        kjent, dato = {int(k): v for k, v in j["celler"].items()}, j["dato"]
    mangler = [c for c in celler if c not in kjent]
    if mangler:
        okt = requests.Session()
        okt.headers["User-Agent"] = UA
        bolker = [mangler[i:i + 200] for i in range(0, len(mangler), 200)]
        with ThreadPoolExecutor(3) as ex:                          # NVE allows 6 at once and others use it too
            for svar in ex.map(lambda b: _nve(okt, b, dato), bolker):
                kjent |= svar
        if fil:
            fil.write_text(json.dumps({"dato": dato, "celler": kjent}))
    return kjent, dato


# ───────────── writing ─────────────

def indeks_bytes(gts, hoyde, region_med_bit, retn) -> bytes:
    """contracts.ts: four little-endian arrays one after another, 9 bytes per cell."""
    return gts.astype("<u4").tobytes() + hoyde.astype("<u2").tobytes() + region_med_bit.astype("<u2").tobytes() + retn.astype("u1").tobytes()


def _skriv(sti: Path, b: bytes):
    sti.parent.mkdir(parents=True, exist_ok=True)
    if not sti.exists() or sti.read_bytes() != b:
        tmp = sti.with_name(sti.name + ".tmp")
        tmp.write_bytes(b)
        os.replace(tmp, sti)


def _json(o) -> bytes:
    return (json.dumps(o, ensure_ascii=False, separators=(",", ":")) + "\n").encode()


def skriv_celler(c: dict) -> str:
    """celler.npz and the index, same order, same version."""
    vr = c["region"] | np.where(c["villrein"], 0x8000, 0)
    ind = indeks_bytes(c["gts"], c["hoyde"], vr, c["retn"])
    versjon = hashlib.sha256(ind + c["topp"].astype("<u2").tobytes()).hexdigest()[:8]
    buf = io.BytesIO()
    np.savez_compressed(buf, versjon=np.array(versjon), gts=c["gts"].astype("uint32"), hoyde=c["hoyde"].astype("uint16"),
                        topp=c["topp"].astype("uint16"), region=c["region"].astype("uint16"),
                        lat=c["lat"].astype("float32"), lon=c["lon"].astype("float32"))
    gammel = None
    if NPZ.exists():
        with np.load(NPZ) as f:
            gammel = str(f["versjon"])
    if gammel != versjon:
        _skriv(NPZ, buf.getvalue())
    _skriv(WEB / f"celler-index.{versjon}.bin", ind)
    for f in WEB.glob("celler-index.*.bin"):
        if f.name != f"celler-index.{versjon}.bin":
            f.unlink()
    return versjon


def skriv_fliser(mappe: str, endelse: str, flis_iter) -> tuple[int, int]:
    laget, byte = set(), 0
    for z, x, y, b in flis_iter:
        sti = WEB / mappe / str(z) / str(x) / f"{y}.{endelse}"
        _skriv(sti, b)
        laget.add(sti)
        byte += len(b)
    assert laget, f"no {mappe} tiles"
    for f in (WEB / mappe).rglob(f"*.{endelse}"):                   # tiles of an earlier run that no longer exist
        if f not in laget:
            f.unlink()
    return len(laget), byte


def regioner_geojson(varsom: dict, c: dict) -> dict:
    """Simplified Varsom outlines with a label point inside the scanned cells. Sweden's "outline" is its cells."""
    utsnitt = shapely.box(*fliser.SKYGGE_UTSNITT)
    x, y = rutenett.sentrum(c["gts"])
    ut = []
    for i in sorted(set(c["region"].tolist())):
        m = c["region"] == i
        if i == omraader.SVERIGE:
            navn = "Sverige"
            flate = shapely.union_all(shapely.box(x[m] - 500, y[m] - 500, x[m] + 500, y[m] + 500)).buffer(3000).buffer(-2500).simplify(800)
            geom = shapely.transform(flate, lambda p: np.column_stack(dem.FRA_UTM.transform(p[:, 0], p[:, 1])))
        else:
            navn = varsom[i][0]
            geom = varsom[i][1].intersection(utsnitt).simplify(0.01)
        k = np.flatnonzero(m)[np.argmin(np.hypot(x[m] - x[m].mean(), y[m] - y[m].mean()))]        # the cell nearest the middle
        geom = shapely.set_precision(geom, 0.0001)
        ut.append({"type": "Feature", "properties": {"id": i, "navn": navn, "punkt": [round(float(c["lon"][k]), 4), round(float(c["lat"][k]), 4)]},
                   "geometry": mapping(geom)})
    return {"type": "FeatureCollection", "features": ut}


def utm33_punkter(c: dict) -> list[dict]:
    """30 points with pyproj's answer, for kart's own projection: places, cell centres and points 2 m inside a cell corner."""
    steder = json.loads((ROT / "data-static" / "steder.json").read_text(encoding="utf-8"))
    se = [s for s in steder if s["land"] == "SE" and s["status"] != "avvist"][:4]
    nor = [s for s in steder if s["land"] == "NO" and s["status"] == "godkjent"]
    punkter = [(s["lon"], s["lat"]) for s in se + nor[::max(1, len(nor) // 8)][:8]]
    x, y = rutenett.sentrum(c["gts"])
    for k in np.linspace(0, len(x) - 1, 9).astype(int):
        punkter.append((float(c["lon"][k]), float(c["lat"][k])))
    for i, k in enumerate(np.linspace(7, len(x) - 8, 30 - len(punkter)).astype(int)):
        dx, dy = [(-498, -498), (498, -498), (-498, 498), (498, 498)][i % 4]
        lon, lat = dem.FRA_UTM.transform(float(x[k]) + dx, float(y[k]) + dy)
        punkter.append((lon, lat))
    ut = []
    for lon, lat in punkter:
        lon, lat = round(float(lon), 7), round(float(lat), 7)
        px, py = dem.TIL_UTM.transform(lon, lat)
        ut.append({"lon": lon, "lat": lat, "x": round(px, 2), "y": round(py, 2), "gts": int(rutenett.celle(px, py))})
    return ut


def bygg(lager: Path | None) -> int:
    from shapely.strtree import STRtree

    start = time.time()

    def si(tekst):
        print(f"[{time.time() - start:5.0f} s] {tekst}", flush=True)

    os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
    os.environ.setdefault("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif")
    os.environ.setdefault("GDAL_CACHEMAX", "256")
    if lager:
        lager.mkdir(parents=True, exist_ok=True)

    varsom, norge = omraader.varsom(), omraader.norge()
    villrein, forbud = omraader.villrein(), omraader.forbud()
    finnes = dem.glo30_ruter()
    k = kandidater(varsom, norge)
    si(f"{len(k['gts'])} cells in the regions; {len(villrein)} wild reindeer areas, {len(forbud)} entry bans; {k['tall']}")

    n = rutenett.CELLER_PR_BLOKK
    rad, kol = rutenett.rad_kol(k["gts"])
    blokker = sorted(set(zip((rad // n).tolist(), (kol // n).tolist())))
    trer = [(g, STRtree(g)) for g in (forbud, villrein)]
    tall = {}
    with ThreadPoolExecutor(3) as ex:
        for i, (b, t) in enumerate(zip(blokker, ex.map(lambda b: les_blokk(*b, finnes, trer[0], trer[1], lager), blokker))):
            tall[b] = t
            if i % 10 == 9:
                si(f"block {i + 1} of {len(blokker)}, {shutil.disk_usage(ROT).free / 1e9:.1f} GB free")

    # one row per candidate cell
    bi = [(int(r), int(q)) for r, q in zip(rad // n, kol // n)]
    hent = lambda navn: np.array([tall[b][navn][r % n, q % n] for b, r, q in zip(bi, rad.tolist(), kol.tolist())])      # noqa: E731
    ski, sektorer, median, topp, vr, forbudt = (hent(x) for x in ("ski", "sektorer", "median", "topp", "villrein", "forbudt"))
    andel = ski / (rutenett.PR_CELLE ** 2)
    spor = andel >= FOR_ANDEL
    med_data, nve_dato = har_data(k["gts"][spor].tolist(), lager)
    data = np.array([med_data.get(int(g), False) for g in k["gts"]])
    si(f"NVE asked about {int(spor.sum())} cells ({nve_dato}), {int((spor & ~data).sum())} without data")

    nok = andel >= ANDEL
    with_share = {f"{a:.2f}": int((data & ~forbudt & (andel >= a)).sum()) for a in (0.04, 0.05, 0.06, 0.07, 0.08, 0.09, 0.10, 0.12)}
    velg = np.flatnonzero(nok & data & ~forbudt)
    velg = velg[np.argsort(k["gts"][velg])]
    si(f"cells per share: {with_share}; ANDEL {ANDEL} gives {len(velg)}")
    assert ANTALL[0] <= len(velg) <= ANTALL[1], f"{len(velg)} cells: move ANDEL (counts above)"

    c = {"gts": k["gts"][velg], "hoyde": np.round(median[velg]).astype(int), "topp": np.round(topp[velg]).astype(int),
         "region": k["region"][velg], "villrein": vr[velg] >= rutenett.VILLREIN_ANDEL, "retn": rutenett.retn_bits(sektorer[velg]),
         "lat": k["lat"][velg], "lon": k["lon"][velg]}
    versjon = skriv_celler(c)
    si(f"index {versjon}")

    nok_disk()
    side = n * rutenett.PR_CELLE
    bitkart = fliser.Bitkart({b: np.unpackbits(t["maske"])[:side * side].reshape(side, side).astype(bool) for b, t in tall.items()}, c["gts"])
    maske = skriv_fliser("maske", "png", fliser.maske_fliser(bitkart, c["lon"], c["lat"]))
    del bitkart
    si(f"mask: {maske[0]} tiles, {maske[1] / 1e6:.2f} MB")
    nok_disk()
    skygge = skriv_fliser("skygge", "webp", fliser.skygge_fliser(finnes))
    si(f"hillshade: {skygge[0]} tiles, {skygge[1] / 1e6:.2f} MB")

    _skriv(WEB / "regioner.json", _json(regioner_geojson(varsom, c)))
    _skriv(WEB / "byer.json", _json(omraader.byer()))
    _skriv(UTM33, (json.dumps(utm33_punkter(c), indent=1) + "\n").encode())

    filer = [f for f in WEB.rglob("*") if f.is_file()]
    rapport = {
        "regnet": str(dt.date.today()), "nve_dato": nve_dato, "versjon": versjon, "antall": len(velg), "andel": ANDEL,
        "kandidater": len(k["gts"]), **k["tall"],
        "antall_per_andel": with_share,
        "uten_data_hos_nve": int((nok & ~data).sum()),
        "tatt_ut_ferdselsforbud": int((nok & data & forbudt).sum()),
        "forbudte_celler": sorted(int(g) for g in k["gts"][nok & data & forbudt]),
        "villrein_celler": int(c["villrein"].sum()),
        "uten_retning": int((c["retn"] == 0).sum()),
        "per_region": {str(i): int((c["region"] == i).sum()) for i in sorted(set(c["region"].tolist()))},
        "maske": {"fliser": maske[0], "byte": maske[1]}, "skygge": {"fliser": skygge[0], "byte": skygge[1], "land": fliser.FLATT, "vann": fliser.VANN},
        "web_byte": sum(f.stat().st_size for f in filer), "npz_byte": NPZ.stat().st_size,
    }
    _skriv(RAPPORT, (json.dumps(rapport, ensure_ascii=False, indent=1) + "\n").encode())
    si(f"web/public/terreng {rapport['web_byte'] / 1e6:.2f} MB, celler.npz {rapport['npz_byte'] / 1e6:.2f} MB")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--mellomlager", type=Path, help="directory for per-block counts, so an interrupted run goes on")
    return bygg(ap.parse_args().mellomlager)


if __name__ == "__main__":
    sys.exit(main())
