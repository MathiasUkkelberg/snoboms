"""A transport that answers from recordings (tests/fixtures/pipeline/), in the sources' own shapes, so that an offline
run goes through the same parsers, checks and cache as a live one. No network. Built by tests/fixtures/pipeline/lag.py.

    nve.json.gz     {start, hoyde: {cell: m}, themes: {theme: {cell: [values from `start`, null = no data]}}}
    varsom.json.gz  {"<region>_<language>": [records as Varsom sent them]}
    regobs.json.gz  [registrations as Regobs sent them, allow-listed fields only]. No file = Regobs answers 404
    nve_celler.json.gz  the same shape as nve.json.gz, for the recorded terrain cells. Where both have a cell, nve.json.gz wins
    ecmwf.bin.gz    one JSON line {la, lo, nokler: ["YYYYMMDDHH|stream|step|field"]}, then the fields as little-endian
                    int16 (n, rows, columns), packed as in the cache. Not .npz: check:privat can't look inside one.
"""
from __future__ import annotations

import datetime as dt
import gzip
import json
import re
from pathlib import Path

import numpy as np

from pipeline.kilder import ecmwf, regobs, sonde
from pipeline.kilder.nett import Svar

LENGDE = 8 + 2 * ecmwf.FORM[0] * ecmwf.FORM[1]     # one recorded field as a "message"
_EC = re.compile(r"/(\d{8})/(\d\d)z/ifs/0p25/(oper|enfo)/\d{14}-(\d+)h-(?:oper-fc|enfo-ep)\.(index|grib2)$")


def les_ecmwf(fil: Path) -> tuple[np.ndarray, np.ndarray, dict]:
    """(la, lo, {(run, stream, step, field): packed field on that grid})."""
    hode, _, data = gzip.decompress(Path(fil).read_bytes()).partition(b"\n")
    h = json.loads(hode)
    felt = np.frombuffer(data, "<i2").reshape(len(h["nokler"]), len(h["la"]), len(h["lo"]))
    return np.array(h["la"]), np.array(h["lo"]), {tuple(n.split("|")): felt[i] for i, n in enumerate(h["nokler"])}


def skriv_ecmwf(fil: Path, la, lo, felt: dict) -> None:
    nokler = sorted(felt)
    hode = json.dumps({"la": [float(x) for x in la], "lo": [float(x) for x in lo], "nokler": ["|".join(n) for n in nokler]})
    data = np.stack([felt[n] for n in nokler]).astype("<i2")
    Path(fil).write_bytes(gzip.compress(hode.encode() + b"\n" + data.tobytes(), 9, mtime=0))


def _json(obj) -> Svar:
    return Svar(200, json.dumps(obj, ensure_ascii=False).encode())


class Opptak:
    def __init__(self, mappe: Path):
        def les(navn):
            with gzip.open(Path(mappe) / navn, "rt", encoding="utf-8") as f:
                return json.load(f)

        self.nve, self.varsom = les("nve.json.gz"), les("varsom.json.gz")
        if (Path(mappe) / "nve_celler.json.gz").exists():
            ekstra = les("nve_celler.json.gz")
            if ekstra["start"] != self.nve["start"]:
                raise ValueError("the two NVE recordings start on different days")
            self.nve["hoyde"] = ekstra["hoyde"] | self.nve["hoyde"]
            self.nve["themes"] = {t: ekstra["themes"].get(t, {}) | v for t, v in self.nve["themes"].items()}
        self.regobs = les("regobs.json.gz") if (Path(mappe) / "regobs.json.gz").exists() else None
        self.ec: dict = {}                          # (run, stream) -> {(step, field): full grid}
        la, lo, felt = les_ecmwf(Path(mappe) / "ecmwf.bin.gz")
        r, k = int(np.abs(ecmwf.LA - la[0]).argmin()), int(np.abs(ecmwf.LO - lo[0]).argmin())
        for (kjoring, strom, steg, navn), utsnitt in felt.items():
            full = np.full(ecmwf.FORM, ecmwf.MANGLER, "<i2")
            full[r:r + len(la), k:k + len(lo)] = utsnitt
            self.ec.setdefault((kjoring, strom), {})[steg, navn] = full

    def __call__(self, metode: str, url: str, *, headers=None, data=None, timeout: float = 60, **_) -> Svar:
        if url == sonde.GTS_URL:
            return self._gts(data)
        if url.startswith(sonde.VARSOM_URL):
            region, sprak, fra, til = url[len(sonde.VARSOM_URL) + 1:].split("/")
            return _json([v for v in self.varsom.get(f"{region}_{sprak}", []) if fra <= v["ValidFrom"][:10] <= til])
        if url == regobs.URL and self.regobs is not None:
            fra, til = data["FromDtObsTime"][:10], data["ToDtObsTime"][:10]
            treff = [o for o in self.regobs if fra <= o["DtObsTime"][:10] <= til]
            return _json(treff[data["Offset"]:data["Offset"] + data["NumberOfRecords"]])
        if url.startswith((ecmwf.S3, ecmwf.DATA)) and (treff := _EC.search(url)):
            return self._ecmwf(*treff.groups(), headers or {})
        return Svar(404)

    def _gts(self, sporring: dict) -> Svar:
        tema = sporring["Theme"]
        serier = self.nve["themes"].get(tema, {})
        celler = sporring["CellIndexCsv"].split(",")
        if any(c not in serier for c in celler):    # NVE's own answer for a cell without data
            return Svar(500, b'{"Message":"The given key was not present in the dictionary."}')
        start = dt.date.fromisoformat(self.nve["start"])
        fra, til = (dt.date.fromisoformat(sporring[k]) for k in ("StartDate", "EndDate"))
        ingen = 65535

        def utsnitt(v):
            a = (fra - start).days
            return [ingen if not 0 <= i < len(v) or v[i] is None else v[i] for i in range(a, a + (til - fra).days + 1)]

        return _json({"Theme": tema, "Unit": sonde.GTS_TEMA[tema][0], "NoDataValue": ingen, "TimeResolution": 1440,
                      "StartDate": f"{fra:%d.%m.%Y} 00:00", "EndDate": f"{til:%d.%m.%Y} 00:00",
                      "CellTimeSeries": [{"CellIndex": int(c), "Altitude": self.nve["hoyde"][c], "Data": utsnitt(serier[c])} for c in celler]})

    def _ecmwf(self, dato: str, time_: str, strom: str, steg: str, type_: str, headers: dict) -> Svar:
        felt = self.ec.get((dato + time_, strom), {})
        nokler = sorted(k for k in felt if strom == "enfo" or k[0] == steg)
        if not nokler:
            return Svar(404)
        if type_ == "index":
            linjer = []
            for i, (st, navn) in enumerate(nokler):
                a = ecmwf.art(navn)
                if strom == "oper":
                    param, niva, typ = a, navn[len(a):], "fc"
                elif a == "tpg":
                    param, niva, typ = navn, "", "ep"
                else:
                    param, niva, typ = a[3:], navn[len(a):], "es"
                linjer.append({"param": param, "type": typ, "step": st, "levtype": "pl" if niva else "sfc",
                               **({"levelist": niva} if niva else {}), "_offset": i * LENGDE, "_length": LENGDE})
            return Svar(200, "\n".join(json.dumps(x) for x in linjer).encode())
        a, b = (int(x) for x in headers["Range"].removeprefix("bytes=").split("-"))
        if a % LENGDE or (b + 1) % LENGDE or not a < b < len(nokler) * LENGDE:     # whole messages only
            return Svar(416)
        return Svar(206, b"".join(b"OPPT" + felt[n].tobytes() + b"7777" for n in nokler[a // LENGDE:(b + 1) // LENGDE]))
