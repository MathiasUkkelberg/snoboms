"""tilpass: the ONLY way our parameters and calibration are made. The method is fixed in ops/specs/phase-1.md §4.

161 parameter sets (the prototype's untuned default + 160 random) → rank by Spearman on the training rows → mean of the ten best
→ isotonic calibration on the same rows, capped at 0.95 → the season term (ops/specs/phase-3.md §3), logistic regression on the same rows.
No scipy or scikit-learn: every pipeline run imports this package.
"""
import datetime as dt
import gzip
import hashlib
import json
import random
from pathlib import Path

import numpy as np

from .kjerne import poeng, start_etter_hull, tilstand

PARAMS_FIL = Path(__file__).with_name("params.json")
MAKS = 0.95
BRA = 30                                  # Regobs: 10 Dårlig · 20 Middels · 30 Bra · 40 Veldig bra · 50 Perfekt
STANDARD = {"lapse": -0.006, "t_snow": 0.3, "t_rain": 1.8, "settle": 0.90, "melt_t": 0.0, "warm_kill": 0.30, "rain_kill": 0.25,
            "wind_thr": 5.0, "wind_k": 0.10, "h_half": 14.0, "base_half": 45.0, "crust_decay": 0.93}
# Ranges AND order as in the prototype's tune.py: the order decides which random numbers go where.
OMRADER = {"settle": (.82, .96), "warm_kill": (.1, .6), "rain_kill": (.05, .6), "wind_thr": (2, 8), "wind_k": (.02, .25), "h_half": (6, 30),
           "base_half": (20, 90), "crust_decay": (.88, .99), "t_snow": (-.5, .8)}
# The season term. We have no ratings from November and hardly any from June, so the day is clamped to what we have seen.
SESONG_START = (11, 1)
NY_SESONG = 9                             # from 1 September we count towards the coming 1 November: early snow is early snow
SESONG_DAG = (30, 212)
SESONG_KLIPP = (0.02, 0.98)
# ASSUMPTIONS, not tested against anything: nobody has measured forecast days yet. The archive will.
ANTATT = {
    "merknad": "Antatt, ikke testet: vekter for trekk mot normalen, og grenser for sprik mellom prognoser (phase-1 §4).",
    "w_dag": [1, .95, .9, .85, .8, .7, .6, .5, .4],
    "w_sprik": {"enig": 1, "litt": .85, "mye": .65},
    "sprik": {"tpg_litt": [15, 85], "tpg_mye": [30, 70], "t850": [1.5, 3], "ws850": [2, 4]},
}


def _rang(x):
    _, inv, antall = np.unique(x, return_inverse=True, return_counts=True)
    slutt = np.cumsum(antall)
    return (slutt - (antall - 1) / 2)[inv]


def spearman(a, b):
    a, b = _rang(a), _rang(b)
    if np.ptp(a) == 0 or np.ptp(b) == 0:
        return 0.0
    return float(np.corrcoef(a, b)[0, 1])


def isoton(x, y):
    """Isotonic regression (pool adjacent violators). Returns knots for np.interp, the same function scikit-learn gives."""
    ux, inv = np.unique(x, return_inverse=True)
    vekt = np.bincount(inv).astype(float)
    blokker = []                          # [mean, weight, first index, last index]
    for i, (m, v) in enumerate(zip(np.bincount(inv, weights=y) / vekt, vekt)):
        blokker.append([m, v, i, i])
        while len(blokker) > 1 and blokker[-2][0] >= blokker[-1][0]:
            m2, v2, _, siste = blokker.pop()
            m1, v1, forste, _ = blokker.pop()
            blokker.append([(m1 * v1 + m2 * v2) / (v1 + v2), v1 + v2, forste, siste])
    kx, ky = [], []
    for m, _, forste, siste in blokker:
        for i in sorted({forste, siste}):
            kx.append(float(ux[i]))
            ky.append(float(m))
    return kx, ky


def _matrise(rader):
    """Rows of unequal length → (n, days), padded with NaN at the start. Last column = the observation day."""
    bredde = max(len(r["rr"]) for r in rader)
    ut = []
    for felt in ("rr", "tm", "sd", "vind"):
        m = np.full((len(rader), bredde), np.nan)
        for i, r in enumerate(rader):
            v = np.asarray(r[felt], dtype=float)
            if len(v) != len(r["rr"]):
                raise ValueError(f"row {i}: {felt} has {len(v)} days, rr has {len(r['rr'])}")
            if len(v):
                m[i, bredde - len(v):] = v
        ut.append(m)
    z_celle, z = (np.array([r[k] for r in rader], dtype=float) for k in ("z_celle", "z"))
    return start_etter_hull(ut, bredde - 1), z_celle, z


def _poeng_siste(matrise, p):
    serier, z_celle, z = matrise
    return poeng(tilstand(*serier, z_celle, z, p), p)[:, -1]


def poeng_rader(rader, modell):
    """Score 0–100 on the last day of each row. NaN = missing data."""
    return _poeng_siste(_matrise(rader), modell["params"]) if len(rader) else np.empty(0)


def kalibrer(score, modell):
    """Score → chance 0–0.95 BEFORE the season term, only half the way. Everything that shows or compares a chance uses sjanse_av."""
    return np.minimum(MAKS, np.interp(score, modell["kal"]["x"], modell["kal"]["y"]))


def sesongdag(dato):
    """Days since 1 November, clamped to 30–212. September and October belong to the winter that is coming, so they give 30."""
    d = dt.date.fromisoformat(str(dato))
    return min(max((d - dt.date(d.year - (d.month < NY_SESONG), *SESONG_START)).days, SESONG_DAG[0]), SESONG_DAG[1])


def _sesongmatrise(p, datoer):
    """(..., 3): what m, k and d are multiplied with. datoer: one per element along the last axis of p."""
    p = np.clip(np.asarray(p, dtype=float), *SESONG_KLIPP)
    dag = (np.array([sesongdag(d) for d in datoer], dtype=float) - 100) / 50
    if p.shape[-1:] != dag.shape:
        raise ValueError(f"{len(dag)} dates for chances of shape {p.shape}")
    return np.stack(np.broadcast_arrays(1.0, np.log(p / (1 - p)), dag), axis=-1)


def sesongledd(p, datoer, modell):
    """Chance after `kalibrer` → chance for that time of the winter, never above 0.95. NaN stays NaN."""
    s = modell["sesong"]
    return np.minimum(MAKS, 1 / (1 + np.exp(-_sesongmatrise(p, datoer) @ np.array([s["m"], s["k"], s["d"]]))))


def sjanse_av(score, datoer, modell):
    """Score (..., days) → chance 0–0.95 before the pull towards normal. datoer: the ski day of each element along the last axis."""
    return sesongledd(kalibrer(score, modell), datoer, modell)


def normal_for(dato, modell):
    """The share of days skiers call good at this time of the winter, 0–1: the season term on `normal`."""
    return float(sesongledd([modell["normal"]], [dato], modell)[0])


def sjanse_raa(rader, modell):
    """Chance 0–0.95 per row, before the pull towards normal. This is what `fasit` judges. NaN = missing data."""
    return sjanse_av(poeng_rader(rader, modell), [r["dato"] for r in rader], modell)


def versjon(modell):
    innhold = {k: v for k, v in modell.items() if k != "versjon"}
    return "1-" + hashlib.sha256(json.dumps(innhold, sort_keys=True, ensure_ascii=False).encode()).hexdigest()[:8]


def parametersett():
    rng = random.Random(4)
    return [dict(STANDARD)] + [{**STANDARD, **{k: rng.uniform(*v) for k, v in OMRADER.items()}} for _ in range(160)]


def _tilpass_sesong(p, datoer, bra):
    """Logistic regression without any penalty (Newton's method) → {m, k, d}."""
    x, b = _sesongmatrise(p, datoer), np.array([0.0, 1.0, 0.0])
    for _ in range(50):
        q = 1 / (1 + np.exp(-x @ b))
        steg = np.linalg.solve((x * (q * (1 - q))[:, None]).T @ x, x.T @ (bra - q))
        b = b + steg
        if np.abs(steg).max() < 1e-10:
            return {navn: round(float(v), 4) for navn, v in zip("mkd", b)}
    raise ValueError("the season term didn't converge")


def tilpass(rader):
    """Rows with a ski rating and a date → model {params, kal, normal, sesong, antatt, versjon}. Uses nothing but the rows it is given."""
    rader = [r for r in rader if r.get("ski")]
    matrise = _matrise(rader) if rader else None
    ski = np.array([r["ski"] for r in rader], dtype=float)
    # Which rows can be scored depends on the data only, not on the parameters.
    ok = np.isfinite(_poeng_siste(matrise, STANDARD)) if rader else np.zeros(0, dtype=bool)
    if ok.sum() < 50:
        raise ValueError(f"tilpass needs at least 50 usable rows, got {int(ok.sum())}")
    matrise = ([x[ok] for x in matrise[0]], matrise[1][ok], matrise[2][ok])
    ski, datoer = ski[ok], [r["dato"] for r, k in zip(rader, ok) if k]
    bra = (ski >= BRA).astype(float)

    sett = parametersett()
    treff = [spearman(_poeng_siste(matrise, p), ski) for p in sett]
    beste = sorted(range(len(sett)), key=lambda i: (-treff[i], i))[:10]
    params = {k: round(float(np.mean([sett[i][k] for i in beste])), 4) for k in STANDARD}
    score = _poeng_siste(matrise, params)
    x, y = isoton(np.round(score, 4), bra)
    modell = {"params": params, "kal": {"x": x, "y": [round(min(MAKS, v), 4) for v in y]},
              "normal": round(float(bra.mean()), 4)}
    modell |= {"sesong": _tilpass_sesong(kalibrer(score, modell), datoer, bra), "antatt": json.loads(json.dumps(ANTATT))}
    return {"versjon": versjon(modell), **modell}


def les_modell(fil=PARAMS_FIL):
    """The shipped model. Refuses a file that was edited by hand: versjon must match the content."""
    modell = json.loads(Path(fil).read_text(encoding="utf-8"))
    if modell["versjon"] != versjon(modell):
        raise ValueError(f"{fil}: versjon {modell['versjon']} doesn't match the content")
    return modell


def treningsrader(historikk, sesonger):
    """Rows for tilpass from the frozen history file, only the seasons asked for (by start date)."""
    with gzip.open(historikk) as f:
        h = json.load(f)
    rader = []
    for start, slutt in h["seasons"]:
        if start not in sesonger:
            continue
        tema = h["themes"][start]
        for o in h["observations"]:
            dato, celle = o["t"][:10], str(o["cell"])
            if not (o["ski"] and start <= dato <= slutt and celle in tema["rr"]):
                continue
            i = (dt.date.fromisoformat(dato) - dt.date.fromisoformat(start)).days
            z_celle = tema["rr"][celle][0]
            rader.append({**{ut: tema[inn][celle][1][max(0, i - 45):i + 1] for ut, inn in
                             (("rr", "rr"), ("tm", "tm"), ("sd", "sd"), ("vind", "windSpeed10m24h06"))},
                          "z_celle": z_celle, "z": o["z"] or z_celle, "ski": o["ski"], "dato": dato})
    return rader
