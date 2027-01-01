"""The verdict on every claim, by the rules in ops/specs/phase-3.md §4, which were written before anyone looked.

    python -m pipeline.fasit.dommer              # prints, writes nothing
    python -m pipeline.fasit.dommer --skriv      # also writes dommer.json, which treff.py turns into text

Each winter is judged alone, with the model fitted on the OTHER winter. December 2026 is reported beside them and decides nothing.
Needs met_obs.json.gz (hent_met.py) and terreng_obs.json.gz (hent_terreng.py). If a verdict surprises: it goes to the advisor. Nobody
moves a limit or tries another definition on the same ratings.
"""
import collections
import datetime as dt
import gzip
import json
import sys
from pathlib import Path

import numpy as np
from scipy.stats import rankdata

from pipeline.fasit.check_modell import BRA, NAVN, V1, V2, V3, avrund, brier, dom, lag_rader, les_historikk, maal, rho, spaa, tilpass_paa
from pipeline.fasit.hent_met import NIVAA, TIMER, UTDRAG as MET, vurderte
from pipeline.fasit.hent_terreng import UTDRAG as TERRENG
from pipeline.modell.kjerne import nedbor, tilstand
from pipeline.modell.modus import varfore

DOMMER = Path(__file__).with_name("dommer.json")
LAPSE = -0.006                                                # °C per m, as in the model
HELNING, KLARHET, VIND, TIMER_TILBAKE = 15.0, 0.9, 5.0, 72    # clear slope: the mean of 125 × 125 m (hent_terreng.py)
MIN_LE, KRAV_R = 300, 0.08
SKOG, NVE_VIND, MIN_STORM = 0.5, 4.0, 30
MIN_JA, KRAV_VAAR = 30, 10.0
MIN_BEVIST, TREKK = 50, 1000
OVERGANG = ((V1, V2), (V2, V1), ((V1, V2), V3))               # (fitted on, tested on)


# ───────────────────────── Statistics ─────────────────────────

def delvis(a, b, gitt):
    """Partial rank correlation of a and b when `gitt` is held still."""
    ra, rb, rg = (rankdata(x) for x in (a, b, gitt))
    if min(np.ptp(ra), np.ptp(rb)) == 0:
        return float("nan")
    ab, ag, bg = (np.corrcoef(x, y)[0, 1] for x, y in ((ra, rb), (ra, rg), (rb, rg)))
    return float((ab - ag * bg) / np.sqrt((1 - ag ** 2) * (1 - bg ** 2)))


def ukestrekk(datoer, maal_, seed=2026):
    """95 % interval of maal_(row numbers). Whole weeks are drawn, as in check_modell.mot_enkle. Draws that can't be measured are left out."""
    g = collections.defaultdict(list)
    for i, d in enumerate(datoer):
        g[dt.date.fromisoformat(d).isocalendar()[:2]].append(i)
    uker, rng = [np.array(v) for v in g.values()], np.random.default_rng(seed)
    if len(uker) < 2:
        return None, None
    v = np.array([maal_(np.concatenate([uker[j] for j in rng.integers(0, len(uker), len(uker))])) for _ in range(TREKK)])
    v = v[np.isfinite(v)]
    return (None, None) if len(v) < TREKK / 2 else tuple(avrund(x) for x in np.percentile(v, [2.5, 97.5]))


def maaling(vinter, datoer, maal_, **mer):
    n = len(datoer)
    tall = avrund(maal_(np.arange(n))) if n >= 3 else None
    lav, hoy = ukestrekk(datoer, maal_) if tall is not None else (None, None)
    return {"vinter": vinter, "n": n, "tall": tall, "lav": lav, "hoy": hoy, **mer}


def for_lite(m, nok):
    """A winter with too few rows keeps its counts and loses its numbers: small groups get "for lite data"."""
    return m if nok else m | {k: None for k in ("tall", "lav", "hoy")}


def dommen(vintre, nok, krav, retning, smaa):
    """vintre: the two winters. nok: enough rows? krav: the limit in the direction `retning` (+1 more, -1 less). The interval must also
    keep clear of zero for 'lovende', and of the limit itself for 'bevist'."""
    if not nok or any(v["tall"] is None or v["lav"] is None for v in vintre):
        return "ikke-testet"
    innerst = [v["lav"] if retning > 0 else v["hoy"] for v in vintre]
    if not all(retning * v["tall"] >= krav and retning * i > 0 for v, i in zip(vintre, innerst)):
        return "ikke-stottet"
    return "bevist" if all(retning * i >= krav for i in innerst) and smaa >= MIN_BEVIST else "lovende"


# ───────────────────────── Rows ─────────────────────────

def les(fil):
    with gzip.open(fil) as f:
        return json.load(f)


def rader(h, start, met, terreng):
    """The rows of check_modell.lag_rader with observation, weather and terrain. Same order, and checked."""
    slutt = dict(h["seasons"])[start]
    obs = [o for o, d in vurderte(h) if start <= d.isoformat() <= slutt]
    ut = lag_rader(h, start)
    if len(obs) != len(ut) or any(o["ski"] != r["ski"] or (o["z"] or r["inn"]["z"]) != r["inn"]["z"] for o, r in zip(obs, ut)):
        raise ValueError("the rows don't match the observations")
    return [r | {"obs": o, "met": met["obs"].get(str(o["id"])), "ter": terreng["obs"][str(o["id"])]} for o, r in zip(obs, ut)]


def ryggvind(r):
    """(u, v) per step in the 72 h before the observation, at the height of the ridge, or None when a day is missing. Levels under the
    model's own ground are left out; a ridge outside the levels gets the nearest one."""
    m = r["met"]
    if m is None or None in m["dager"]:
        return None
    t = dt.datetime.fromisoformat(r["obs"]["t"])
    null = dt.datetime.combine(dt.date.fromisoformat(r["inn"]["dato"]) - dt.timedelta(3), dt.time(), dt.UTC)
    ut = []
    for k, dag in enumerate(m["dager"]):
        for i, time in enumerate(TIMER):
            naa = null + dt.timedelta(days=k, hours=time)
            if not t - dt.timedelta(hours=TIMER_TILBAKE) < naa <= t:
                continue
            z = np.array(dag["z"][i], dtype=float)
            bruk = z > m["flate"]
            bruk[NIVAA.index(700)] = True
            o = np.argsort(z[bruk])
            ut.append([np.interp(r["ter"]["rygg"], z[bruk][o], np.array(dag[x][i])[bruk][o]) / 10 for x in ("u", "v")])
    return np.array(ut)


def leindeks(vind, retning):
    """+1: the slope faces the way the wind blows TO (lee). -1: it faces the wind. Mean over the steps with at least 5 m/s, weighted by speed."""
    fart = np.hypot(*vind.T)
    k = fart >= VIND
    if not k.any():
        return None
    til = np.arctan2(vind[k, 0], vind[k, 1])
    return float(np.average(np.cos(til - np.radians(retning)), weights=fart[k]))


def met_dag(r):
    """{natt, natt_sky, temp12, sky} on the ski day at the height of the observation, hours as in kilder/ecmwf.dagvaer."""
    m = r["met"]
    if m is None or m["dager"][3] is None:
        return None
    d = m["dager"][3]
    t = {time: d["t"][i] / 10 + LAPSE * (r["inn"]["z"] - m["flate"]) for i, time in enumerate(TIMER)}
    sky = dict(zip(TIMER, d["sky"]))
    return {"natt": min(t[0], t[6]), "natt_sky": (sky[0] + sky[6]) / 2, "temp12": t[12], "sky": (sky[9] + sky[12]) / 2}


# ───────────────────────── The tests ─────────────────────────

def le_og_vind(vintre):
    le, vind = [], []
    for navn, rr, q in vintre:
        a, b, uten = [], [], 0
        for r, p in zip(rr, q):
            w = ryggvind(r)
            if w is None or not np.isfinite(p):
                uten += 1
                continue
            b.append((r["inn"]["dato"], float(np.hypot(*w.T).max()), r["ski"], p))
            ter = r["ter"]
            if ter["helning"] >= HELNING and ter["klarhet"] >= KLARHET:
                x = leindeks(w, ter["retning"])
                if x is not None:
                    a.append((r["inn"]["dato"], x, r["ski"], p))
        for ut, s in ((le, a), (vind, b)):
            d, x, ski, p = ([s_[i] for s_ in s] for i in range(4))
            x, ski, p = (np.array(v, dtype=float) for v in (x, ski, p))
            mer = {"uten_data": uten, "uten_modell": avrund(rho(x, ski))}
            if ut is le:
                k = np.abs(x) >= 0.5
                mer |= {"bra_le": andel(ski[k & (x > 0)]), "bra_lo": andel(ski[k & (x < 0)])}
            ut.append(maaling(navn, d, lambda i, x=x, ski=ski, p=p: delvis(x[i], ski[i], p[i]), **mer))
    to = le[:2]
    return (
        {"id": "le-side", "dom": dommen(to, min(v["n"] for v in to) >= MIN_LE, KRAV_R, 1, min(v["n"] for v in to)),
         "maal": "partial rank correlation with the rating, given the chance", "krav": f">= +{KRAV_R}, n >= {MIN_LE}", "vintre": le},
        {"id": "vind-i-hoyden", "dom": dommen(vind[:2], min(v["n"] for v in vind[:2]) >= MIN_LE, KRAV_R, -1, min(v["n"] for v in vind[:2])),
         "maal": "partial rank correlation of the strongest ridge wind, 72 h, given the chance", "krav": f"<= -{KRAV_R}", "vintre": vind})


def andel(ski):
    """[% good or better, n], the share only from 50 rows."""
    return [avrund(100 * np.mean(np.asarray(ski) >= BRA), 1) if len(ski) >= MIN_BEVIST else None, len(ski)]


def storm(vintre, modeller):
    ut = []
    for (navn, rr, q), modell in zip(vintre, modeller):
        uten = spaa([{"inn": r["inn"] | {"vind": [None if v is None else 0.0 for v in r["inn"]["vind"]]}} for r in rr], modell)
        d, a, b, bra = [], [], [], []
        for r, p, p0 in zip(rr, q, uten):
            blaaste = [v for v in r["inn"]["vind"][-2:] if v is not None]
            if r["ter"].get("tre", 0) >= SKOG and blaaste and max(blaaste) >= NVE_VIND and np.isfinite(p) and np.isfinite(p0):
                d.append(r["inn"]["dato"])
                a.append(p)
                b.append(p0)
                bra.append(float(r["ski"] >= BRA))
        a, b, bra = map(np.array, (a, b, bra))
        ut.append(maaling(navn, d, lambda i, a=a, b=b, bra=bra: brier(a[i], bra[i]) - brier(b[i], bra[i]),
                          **({"sagt_med": avrund(100 * a.mean(), 1), "sagt_uten": avrund(100 * b.mean(), 1), "faktisk": avrund(100 * bra.mean(), 1)}
                             if len(d) >= MIN_BEVIST else {})))
    ut = [for_lite(v, v["n"] >= MIN_STORM) for v in ut]
    to = ut[:2]
    d = dommen(to, min(v["n"] for v in to) >= MIN_STORM, 0, 1, min(v["n"] for v in to))
    # the rule asks for the better Brier in both winters, without asking for the interval
    if d == "ikke-stottet" and all(v["tall"] > 0 for v in to):
        d = "lovende"
    return {"id": "stormdag", "dom": d, "maal": "Brier with wind minus Brier without, in forest after wind", "krav": f"> 0, n >= {MIN_STORM} per winter", "vintre": ut}


def vaar(h, vintre, modeller):
    ut = []
    for (navn, rr, _), modell, start in zip(vintre, modeller, (V2, V1, V3)):
        d, ja, bra, uten = [], [], [], 0
        for r in rr:
            dato = r["inn"]["dato"]
            if dato[5:7] not in ("03", "04", "05"):
                continue
            v, svar = met_dag(r), None
            celle, tema = str(r["obs"]["cell"]), h["themes"][start]
            if v is not None and celle in tema["rr"]:
                i = (dt.date.fromisoformat(dato) - dt.date.fromisoformat(start)).days
                p, zc, z = modell["params"], r["inn"]["z_celle"], r["inn"]["z"]
                rad = {k: np.array([tema[k][celle][1][i - 2:i + 2]], dtype=float) for k in ("rr", "rrl", "tm")}
                regn = np.fmax(nedbor(rad["rr"], rad["tm"], zc, z, p)["regn"], rad["rrl"])[0]
                sale = tilstand(*(np.array([r["inn"][k]], dtype=float) for k in ("rr", "tm", "sd", "vind")), zc, z, p)["sale"][0, -1]
                # The direction only changes the value, never yes or no, so any slope will do here
                svar = varfore(dato, v["natt"], v["natt_sky"], v["temp12"], v["sky"], regn, sale, {"S": 1})
            if svar is None:
                uten += 1
                continue
            d.append(dato)
            ja.append(svar > 0)
            bra.append(r["ski"] >= BRA)
        ja, bra = np.array(ja, dtype=bool), np.array(bra, dtype=float)

        def forskjell(i, ja=ja, bra=bra):
            a, b = bra[i][ja[i]], bra[i][~ja[i]]
            return 100 * (a.mean() - b.mean()) if len(a) and len(b) else float("nan")
        ut.append(maaling(navn, d, forskjell, ja=int(ja.sum()), nei=int((~ja).sum()), uten_data=uten,
                          **{k: avrund(100 * bra[v].mean(), 1) if v.sum() >= MIN_BEVIST else None for k, v in (("bra_ja", ja), ("bra_nei", ~ja)) if len(ja)}))
    ut = [for_lite(v, v["ja"] >= MIN_JA) for v in ut]
    to = ut[:2]
    d = dommen(to, min(v["ja"] for v in to) >= MIN_JA, KRAV_VAAR, 1, min(min(v["ja"], v["nei"]) for v in to))
    if d == "ikke-stottet" and all(v["tall"] >= KRAV_VAAR for v in to):       # as for Stormdag: the rule doesn't ask for the interval
        d = "lovende"
    return {"id": "varfore", "dom": d, "maal": "points more often good on yes days than on no days", "krav": f">= {KRAV_VAAR:.0f}, yes >= {MIN_JA} per spring", "vintre": ut}


def nve_mot_met(vintre):
    """NVE's tm minus MET's 2 m temperature, K: same height (MET moved by 6 °C per km), same 06-06 day. One value per cell and day."""
    ut = []
    for navn, rr, _ in vintre:
        sett = {}
        for r in rr:
            m, tm = r["met"], r["inn"]["tm"]
            if m is None or None in m["dager"][2:] or not tm or tm[-1] is None:
                continue
            i = [TIMER.index(9), TIMER.index(6) + 1]
            dogn = m["dager"][2]["t"][i[0]:] + m["dager"][3]["t"][:i[1]]
            sett.setdefault((r["obs"]["cell"], r["inn"]["dato"]), tm[-1] - (np.mean(dogn) / 10 + LAPSE * (r["inn"]["z_celle"] - m["flate"])))
        x = np.array(list(sett.values()))
        datoer = [k[1] for k in sett]
        ut.append(maaling(navn, datoer, lambda i, x=x: float(np.mean(x[i])), median=avrund(np.median(x), 2) if len(x) else None,
                          andel_over_10=avrund(100 * np.mean(np.abs(x) > 10), 1) if len(x) else None))
    return ut


def sesongleddet(h, vintre, modeller):
    """Criterion 1: the same rows with and without the season term."""
    ut = []
    for (navn, rr, q), modell, (tren, _) in zip(vintre, modeller, OVERGANG):
        rader_ = [r for s in ((tren,) if isinstance(tren, str) else tren) for r in lag_rader(h, s)]
        klima = float(np.mean([r["ski"] >= BRA for r in rader_]))
        for_ = maal(spaa(rr, modell | {"sesong": {"m": 0.0, "k": 1.0, "d": 0.0}}), rr, klima)
        etter = maal(q, rr, klima)
        ut.append({"vinter": navn, "n": etter["n"]} | {f"{k}_{n}": avrund(m[k]) for k in ("brier", "rho", "sagt") for n, m in (("for", for_), ("etter", etter))}
                  | {"faktisk": avrund(etter["faktisk"]), "port_for": [d[0] for d in dom(for_) if not d[1]], "port_etter": [d[0] for d in dom(etter) if not d[1]]})
    return ut


def kjor(h, met, terreng):
    modeller = [tilpass_paa(h, (t,) if isinstance(t, str) else t) for t, _ in OVERGANG]
    vintre = [(NAVN[test], rr, spaa(rr, m)) for (_, test), m in zip(OVERGANG, modeller) for rr in [rader(h, test, met, terreng)]]
    sesong = sesongleddet(h, vintre, modeller)
    le, vind = le_og_vind(vintre)
    faste = [
        {"id": "forer-tall", "dom": "bevist" if not any(s["port_etter"] for s in sesong[:2]) else "ikke-stottet", "maal": "check:modell, both folds", "krav": "green",
         "vintre": [{"vinter": s["vinter"], "n": s["n"], "tall": s["rho_etter"]} for s in sesong]},
        {"id": "varsler-fram", "dom": "ikke-testet", "maal": "archived forecasts per lead time", "krav": "50 ratings", "vintre": []},
        {"id": "denne-vinteren", "dom": "ikke-testet", "maal": "archive files from the new model, day 0", "krav": "50 ratings", "vintre": []}]
    return {"modell": modeller[2]["versjon"],
            "pastander": [*faste, le, vind, {"id": "blatur", "dom": "ikke-testet", "maal": "sun and calm can't be tested with ski ratings", "krav": "-", "vintre": []},
                          storm(vintre, modeller), vaar(h, vintre, modeller)],
            "sesongledd": sesong, "nveMinusMet": {"historikk": nve_mot_met(vintre), "varsel": None}}


def main(argv):
    ut = kjor(les_historikk(), les(MET), les(TERRENG))
    for p in ut["pastander"]:
        print(f"{p['id']}: {p['dom']}  ({p['maal']}; {p['krav']})")
        for v in p["vintre"]:
            print("   ", json.dumps(v, ensure_ascii=False))
    print("season term", *map(json.dumps, ut["sesongledd"]), sep="\n    ")
    print("NVE tm minus MET, K", *map(json.dumps, ut["nveMinusMet"]["historikk"]), sep="\n    ")
    if "--skriv" in argv:
        DOMMER.write_text(json.dumps(ut, indent=1, ensure_ascii=False, allow_nan=False) + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
