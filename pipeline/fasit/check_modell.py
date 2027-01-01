"""Gate check:modell. Is the model better than simple guesses in a winter it hasn't seen, and does the percentage mean what it says?

    python -m pipeline.fasit.check_modell            # judges, writes nothing, exit 1 on failure
    python -m pipeline.fasit.check_modell --skriv    # also writes bakprove.json, which treff.py publishes

Whole winters are held out, never random rows: neighbouring days are not independent. `tilpass` gets the training winter only.
The rows are built here and not by pipeline/modell, and the statistics come from scipy: the examiner shares no code with the examined.
The limits come from TECH_SPEC and phase-0 §10. If the gate fails it goes to the advisor. Nobody moves a limit.
"""
import collections
import datetime as dt
import gzip
import json
import sys
from pathlib import Path
from zoneinfo import ZoneInfo

import numpy as np
from scipy.stats import spearmanr
from sklearn.isotonic import IsotonicRegression

from pipeline.modell import les_modell, sjanse_raa, tilpass

HISTORIKK = Path(__file__).resolve().parents[2] / "tests/fixtures/historikk/nve_history_obs.json.gz"
BAKPROVE = Path(__file__).with_name("bakprove.json")
V1, V2, V3 = "2024-11-01", "2025-11-01", "2026-11-01"        # start of each season in the history file
NAVN = {V1: "2024/25", V2: "2025/26", V3: "desember 2026"}
FOLDER = ((V1, V2), (V2, V1))                                 # (fitted on, tested on). These two are the gate

MIN_RHO, MAKS_AVVIK, MIN_GRUPPE, MAKS_TAPT = 0.45, 12.0, 50, 0.02
BINS = ((0, 25), (25, 50), (50, 75), (75, 95))                # half-open, except that 95 belongs to the last one
BRA = 30                                                      # Regobs: 10 Dårlig · 20 Middels · 30 Bra · 40 Veldig bra · 50 Perfekt
FELT = {"rr": "rr", "tm": "tm", "sd": "sd", "vind": "windSpeed10m24h06"}
OSLO = ZoneInfo("Europe/Oslo")


# ───────────────────────── Rows ─────────────────────────

def les_historikk(fil=HISTORIKK):
    with gzip.open(fil) as f:
        return json.load(f)


def lag_rader(h, start):
    """Every rated observation in one season, with 45 days of weather up to and including its day. A cell without data gives an
    empty series, so the row is counted as lost further down and doesn't vanish here."""
    slutt = dict(h["seasons"])[start]
    tema = h["themes"][start]
    ut = []
    for o in h["observations"]:
        dato = dt.datetime.fromisoformat(o["t"]).astimezone(OSLO).date().isoformat()
        if not o["ski"] or not start <= dato <= slutt:
            continue
        i = (dt.date.fromisoformat(dato) - dt.date.fromisoformat(start)).days
        celle = str(o["cell"])
        finnes = celle in tema["rr"]
        z_celle = tema["rr"][celle][0] if finnes else None
        siste3 = tema["sdfsw"][celle][1][max(0, i - 2):i + 1] if finnes else [None]
        ut.append({
            "inn": {k: tema[t][celle][1][max(0, i - 45):i + 1] if finnes else [] for k, t in FELT.items()}
            | {"z_celle": z_celle, "z": o["z"] or z_celle, "dato": dato},
            "ski": o["ski"], "nysno72": np.nan if None in siste3 else float(sum(siste3)),
            "region": o["reg"], "overflate": o["surfn"] or "ikke oppgitt"})
    return ut


def tilpass_paa(h, starter):
    """The model fitted on these seasons and nothing else. It gets the fields of the interface, not our extra columns."""
    return tilpass([{**r["inn"], "ski": r["ski"]} for s in starter for r in lag_rader(h, s)])


def spaa(rader, modell):
    """Raw chance per row. The rating is not passed on, so it can't be used."""
    return np.asarray(sjanse_raa([r["inn"] for r in rader], modell), dtype=float)


# ───────────────────────── Measuring ─────────────────────────

def rho(a, b):
    """NaN when one side is constant or there are too few rows. Every comparison below treats NaN as a failure."""
    a, b = np.asarray(a, dtype=float), np.asarray(b, dtype=float)
    if len(a) < 3 or np.ptp(a) == 0 or np.ptp(b) == 0:
        return float("nan")
    return float(spearmanr(a, b)[0])


def brier(p, bra):
    return float(np.mean((np.asarray(p) - bra) ** 2))


def maal(q, rader, klima):
    """q: chance per row. klima: share of good ratings in the TRAINING rows. Rows without a chance or without the baseline are lost
    for everybody, so that model and baselines are judged on the same rows."""
    q = np.asarray(q, dtype=float)
    ns = np.array([r["nysno72"] for r in rader])
    ok = np.isfinite(q) & np.isfinite(ns)
    behold = [r for r, k in zip(rader, ok) if k]
    q, ns = q[ok], ns[ok]
    ski = np.array([r["ski"] for r in behold])
    bra = (ski >= BRA).astype(float)
    kal = []
    for fra, til in BINS:
        k = (q >= fra / 100) & ((q < til / 100) if til < 95 else True)
        if k.any():                                           # an empty bin has nothing to say, and `sagt` can't be null
            kal.append({"fra": fra, "til": til, "n": int(k.sum()), "sagt": float(100 * q[k].mean()), "faktisk": float(100 * bra[k].mean())})
    return {"n": len(q), "tapt": int((~ok).sum()), "rho": rho(q, ski), "rho72": rho(ns, ski), "brier": brier(q, bra) if len(q) else float("nan"),
            "brierKlima": brier(np.full(len(q), klima), bra) if len(q) else float("nan"), "kal": kal,
            "sagt": float(100 * q.mean()) if len(q) else float("nan"), "faktisk": float(100 * bra.mean()) if len(q) else float("nan"),
            "q": q, "ns": ns, "ski": ski, "bra": bra, "rader": behold}


def dom(m):
    """[(what, passed, numbers)]. Written as "is it good enough", so NaN fails."""
    totalt = m["n"] + m["tapt"]
    ut = [("rows lost", totalt > 0 and m["tapt"] <= MAKS_TAPT * totalt, f"{m['tapt']} of {totalt}, limit {MAKS_TAPT:.0%}"),
          ("rank correlation", m["rho"] >= MIN_RHO, f"{m['rho']:.3f}, limit {MIN_RHO}"),
          ("better than new snow last 3 days", m["rho"] > m["rho72"], f"{m['rho']:.3f} against {m['rho72']:.3f}"),
          ("Brier better than climatology", m["brier"] < m["brierKlima"], f"{m['brier']:.3f} against {m['brierKlima']:.3f}")]
    for b in m["kal"]:
        if b["n"] >= MIN_GRUPPE:
            avvik = abs(b["sagt"] - b["faktisk"])
            ut.append((f"calibration {b['fra']}-{b['til']}", avvik <= MAKS_AVVIK,
                       f"said {b['sagt']:.1f}, got {b['faktisk']:.1f}, n = {b['n']}, gap {avvik:.1f}, limit {MAKS_AVVIK:.0f}"))
    if len(ut) == 4:
        ut.append(("calibration", False, f"no bin with {MIN_GRUPPE} ratings"))
    return ut


def splitt(m, nokkel):
    """Groups of one test. Below 50 ratings: null, "for lite data"."""
    grupper = collections.defaultdict(list)
    for i, r in enumerate(m["rader"]):
        grupper[nokkel(r)].append(i)
    ut = []
    for navn, i in sorted(grupper.items()):
        stor = len(i) >= MIN_GRUPPE
        tall = {"rho": rho(m["q"][i], m["ski"][i]), "rhoNysno72": rho(m["ns"][i], m["ski"][i]),
                "sagt": 100 * m["q"][i].mean(), "faktisk": 100 * m["bra"][i].mean()}
        ut.append({"navn": navn, "n": len(i)} | {k: avrund(v, 3 if k.startswith("rho") else 1) if stor else None for k, v in tall.items()})
    return ut


def hoydeband(r):
    z = r["inn"]["z"]
    return "ukjent" if z is None else "0-399" if z < 400 else "400-799" if z < 800 else "800-1199" if z < 1200 else "1200+"


# overflate: seen at the same moment as the rating, so it isn't something the model could have been told. Read those rows as
# "which snow do we misjudge", not as calibration.
SPLITTER = {"region": lambda r: r["region"], "maaned": lambda r: r["inn"]["dato"][5:7], "hoyde": hoydeband, "overflate": lambda r: r["overflate"]}


def enkle(m, tren):
    """Two more simple rivals, both fitted on the training winter: average for region and month, and new snow turned into a chance.
    Small region-months are pulled towards the overall average with the weight of 20 ratings, which helps the rival."""
    bra = np.array([r["ski"] >= BRA for r in tren], dtype=float)
    grupper = collections.defaultdict(list)
    for r, y in zip(tren, bra):
        grupper[r["region"], r["inn"]["dato"][5:7]].append(y)
    gj = [grupper.get((r["region"], r["inn"]["dato"][5:7]), []) for r in m["rader"]]
    sted = np.array([(sum(g) + 20 * bra.mean()) / (len(g) + 20) for g in gj])
    ns = np.array([r["nysno72"] for r in tren])
    ok = np.isfinite(ns)
    nysno = IsotonicRegression(out_of_bounds="clip").fit(ns[ok], bra[ok]).predict(m["ns"])
    return {"brierStedMaaned": brier(sted, m["bra"]), "brierNysno72": brier(nysno, m["bra"])}


def mot_enkle(maalinger, antall=1000):
    """How sure is the gain? Whole weeks are drawn, because days in a row resemble each other. 95 % interval of the mean of the folds."""
    rng = np.random.default_rng(2026)
    uker = []
    for m in maalinger:
        g = collections.defaultdict(list)
        for i, r in enumerate(m["rader"]):
            g[dt.date.fromisoformat(r["inn"]["dato"]).isocalendar()[:2]].append(i)
        uker.append([np.array(v) for v in g.values()])

    def gevinst(m, i):
        return (rho(m["q"][i], m["ski"][i]) - rho(m["ns"][i], m["ski"][i]),
                float(np.mean((m["klima"] - m["bra"][i]) ** 2 - (m["q"][i] - m["bra"][i]) ** 2)))

    trekk = [np.mean([gevinst(m, np.concatenate([u[j] for j in rng.integers(0, len(u), len(u))])) for m, u in zip(maalinger, uker)], axis=0)
             for _ in range(antall)]
    lav, hoy = np.percentile(trekk, [2.5, 97.5], axis=0)
    snitt = np.mean([gevinst(m, np.arange(m["n"])) for m in maalinger], axis=0)
    return {navn: {"gevinst": avrund(snitt[k]), "lav": avrund(lav[k]), "hoy": avrund(hoy[k])}
            for k, navn in enumerate(("rhoMotNysno72", "brierMotKlima"))}


# ───────────────────────── bakprove.json ─────────────────────────

def avrund(x, d=3):
    return round(float(x), d) + 0.0 if np.isfinite(x) else None


def kontraktrad(tilpasset, testet, m):
    """One Bakprove as in contracts.ts."""
    return {"tilpasset": tilpasset, "testet": testet, "n": m["n"], "rangkorrelasjon": avrund(m["rho"]), "rangkorrelasjonNysno72": avrund(m["rho72"]),
            "brier": avrund(m["brier"]), "brierKlima": avrund(m["brierKlima"]),
            "kalibrering": [{**b, "sagt": avrund(b["sagt"], 1), "faktisk": avrund(b["faktisk"], 1) if b["n"] >= MIN_GRUPPE else None} for b in m["kal"]]}


def kjor(h, levert):
    """(measurements per test, content of bakprove.json). The last test is December 2026 with the shipped model."""
    maalinger, rader_ut, ekstra = [], [], {}
    for tren, test in (*FOLDER, ((V1, V2), V3)):
        tren = (tren,) if isinstance(tren, str) else tren
        treningsrader = [r for s in tren for r in lag_rader(h, s)]
        modell = levert if test == V3 else tilpass_paa(h, tren)
        klima = float(np.mean([r["ski"] >= BRA for r in treningsrader]))
        testrader = lag_rader(h, test)
        m = maal(spaa(testrader, modell), testrader, klima) | {"klima": klima, "testet": NAVN[test]}
        maalinger.append(m)
        rader_ut.append(kontraktrad(" og ".join(NAVN[s] for s in tren), NAVN[test], m))
        ekstra[NAVN[test]] = {"sagt": avrund(m["sagt"]), "faktisk": avrund(m["faktisk"]),  # three decimals: treff.py rounds once more
                              **{k: avrund(v) for k, v in enkle(m, treningsrader).items()}, **{k: splitt(m, f) for k, f in SPLITTER.items()}}
    # Regions: only predictions for a winter the model hadn't seen, both folds together. December 2026 is kept out.
    felles = {"rader": [r for m in maalinger[:2] for r in m["rader"]]} | {k: np.concatenate([m[k] for m in maalinger[:2]]) for k in ("q", "ns", "ski", "bra")}
    regioner = [{"navn": s["navn"], "n": s["n"], "rangkorrelasjon": s["rho"]} for s in splitt(felles, SPLITTER["region"])]
    return maalinger, {"modell": levert["versjon"], "bakprove": rader_ut, "regioner": regioner, "motEnkle": mot_enkle(maalinger[:2]), "detaljer": ekstra}


def ulikt(a, b, sti=""):
    """Where two bakprove.json differ. Numbers have some room: another processor can move a rating or two across a bin edge."""
    if isinstance(a, dict) and isinstance(b, dict) and a.keys() == b.keys():
        return [x for k in a for x in ulikt(a[k], b[k], f"{sti}/{k}")]
    if isinstance(a, list) and isinstance(b, list) and len(a) == len(b):
        return [x for i, (c, d) in enumerate(zip(a, b)) for x in ulikt(c, d, f"{sti}/{i}")]
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        rom = 3 if isinstance(a, int) and isinstance(b, int) else 1.0 if sti.endswith(("/sagt", "/faktisk")) else 0.01
        return [] if abs(a - b) <= rom else [f"{sti}: {a} against {b}"]
    return [] if a == b else [f"{sti}: {str(a)[:60]} against {str(b)[:60]}"]


def samme_modell(levert, ny):
    """The shipped model must be what `tilpass` makes of both whole winters, and nothing else. Not compared by hash: see ulikt()."""
    x = np.linspace(0, 100, 1001)
    kurve = [np.interp(x, m["kal"]["x"], m["kal"]["y"]) for m in (levert, ny)]
    feil = [f"{k}: shipped {levert['params'].get(k)}, refitted {v}" for k, v in ny["params"].items() if not abs(levert["params"].get(k, np.nan) - v) <= 2e-4]
    if levert["params"].keys() != ny["params"].keys():
        feil.append("different parameters")
    if not np.abs(kurve[0] - kurve[1]).max() <= 0.02:
        feil.append("different calibration")
    if not abs(levert["normal"] - ny["normal"]) <= 1e-3:
        feil.append(f"normal: shipped {levert['normal']}, refitted {ny['normal']}")
    a, b = levert.get("sesong") or {}, ny.get("sesong") or {}
    if a.keys() != b.keys() or not all(abs(a[k] - b[k]) <= 1e-3 for k in a):
        feil.append(f"season term: shipped {a or 'none'}, refitted {b or 'none'}")
    return feil


def main(argv):
    h, levert = les_historikk(), les_modell()
    maalinger, resultat = kjor(h, levert)
    testet, feil = 0, 0

    def linje(hva, ok, tall):
        nonlocal testet, feil
        testet += 1
        feil += not ok
        print(f"  {'ok  ' if ok else 'FAIL'} {hva}: {tall}")

    for m, rad in zip(maalinger[:2], resultat["bakprove"]):
        print(f"Fitted on {rad['tilpasset']}, tested on {rad['testet']} (n = {m['n']})")
        for d in dom(m):
            linje(*d)
    print("The shipped model")
    avvik = samme_modell(levert, tilpass_paa(h, (V1, V2)))
    linje("is what tilpass makes of both winters", not avvik, "; ".join(avvik) or levert["versjon"])
    if "--skriv" in argv:
        BAKPROVE.write_text(json.dumps(resultat, indent=1, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")
        print(f"  wrote {BAKPROVE.name}")
    lagret = json.loads(BAKPROVE.read_text(encoding="utf-8")) if BAKPROVE.exists() else None
    avvik = ["the file is missing"] if lagret is None else ulikt(lagret, resultat)
    linje("bakprove.json is up to date", not avvik, "; ".join(avvik[:3]) + ": run with --skriv" if avvik else "same numbers")

    des = maalinger[2]
    print(f"December 2026, shipped model, NOT part of the gate: said {des['sagt']:.1f}, got {des['faktisk']:.1f}, n = {des['n']}, "
          f"correlation {des['rho']:.3f} (new snow {des['rho72']:.3f}), Brier {des['brier']:.3f} (climatology {des['brierKlima']:.3f})")
    for b in des["kal"]:
        print(f"  {b['fra']}-{b['til']}: said {b['sagt']:.1f}, got {b['faktisk']:.1f}, n = {b['n']}")
    print(f"TESTET: {testet}")
    return 1 if feil else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
