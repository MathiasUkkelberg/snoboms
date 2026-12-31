"""The snow state: how much soft, dry snow lies on top, and what has damaged it.

Pure numpy, vectorised over places. Arrays are (n, days), NaN = missing. Wind m/s, snow cm, precipitation mm, temperature °C.
One column is one NVE label: the 24 h ENDING 06 UTC on that date. Order of the daily steps and all constants follow the
prototype (inputs/reference/model.py); test_modell_paritet.py holds us to it.

A series may start late (leading NaN), but it never survives a hole: from the first missing value after the start and onwards
everything is NaN. Nothing is ever filled in with a stand-in value.
"""
import numpy as np

# Fixed structure of the model. Not tuned: `tilpass` only touches the keys in tilpasning.OMRADER.
REGN_MIN, REGN_FULL = 1.0, 5.0            # mm/day: rain counts above 1, full damage from 5
FRYS = -1.5                               # °C: wet snow refreezes below this
SKARE_SKJULT_NY, SKARE_SKJULT_LOS = 25.0, 12.0  # cm: how fast new snow buries the crust, and how much soft snow hides it when skiing
SALE_PER_M = 0.0006                       # base grows 6 % per 100 m above the cell
SKARE_TAP, VAT_FAKTOR = 0.55, 0.45
TYNN_CM, TYNN_GULV = 15.0, 0.35           # at 15 cm base the score is cut to about a third

EFFEKTER = ("VINDSKADE", "REGN", "MILDVAER", "SKARE", "TYNT_DEKKE")


def _andel(x, a, b):
    return np.clip((x - a) / (b - a), 0.0, 1.0)


def _to_d(x):
    return np.atleast_2d(np.asarray(x, dtype=float))


def _kol(x):
    """Scalar or (n,) → broadcastable against (n, days)."""
    return np.asarray(x, dtype=float).reshape(-1, 1)


def hoyde(z_celle, topp):
    """The height the numbers are valid for: a third of the way from the highest NVE cell to the summit. Unknown cell: the summit."""
    z = np.asarray(z_celle, dtype=float)
    t = np.asarray(topp, dtype=float)
    ut = np.where(t > z, z + 0.35 * (t - z), t)
    return float(ut) if ut.ndim == 0 else ut


def vindserie(nve, ec):
    """Daily wind on NVE's scale: NVE where it exists, else k·ECMWF. Neither: NaN.

    ONLY for the model, whose wind threshold is tuned to NVE's 1 km wind. Never for the screen or SAFETY rule 5.
    """
    nve, ec = np.broadcast_arrays(_to_d(nve), _to_d(ec))
    felles = np.isfinite(nve) & np.isfinite(ec)
    antall = felles.sum(axis=1)
    del_ = np.maximum(antall, 1)
    k = np.clip((np.where(felles, nve, 0).sum(axis=1) / del_) / np.maximum(1.0, np.where(felles, ec, 0).sum(axis=1) / del_), 0.1, 0.6)
    k = np.where(antall >= 3, k, 0.25)
    return np.where(np.isfinite(nve), nve, k[:, None] * ec)


def nedbor(rr, tm, z_celle, z, p):
    """Per day, no memory: temperature at the skiing height, new snow in cm and rain in mm."""
    rr, tm = _to_d(rr), _to_d(tm)
    temp = tm + p["lapse"] * (_kol(z) - _kol(z_celle))
    sno_mm = rr * (1 - _andel(temp, p["t_snow"], p["t_rain"]))
    tetthet = 60 + 90 * _andel(temp, -12.0, 0.0)          # kg/m³
    return {"temp": temp, "nysno": sno_mm / tetthet * 100, "regn": rr - sno_mm}


def kjor(rr, tm, sd, vind, z_celle, z, p, uten=None):
    """tilstand() plus what the reasons need. uten: {effect: bool per row}, runs the model as if that effect didn't exist."""
    rr, tm, sd, vind = np.broadcast_arrays(*map(_to_d, (rr, tm, sd, vind)))
    n, dager = rr.shape
    uten = {e: np.broadcast_to(np.asarray((uten or {}).get(e, False), dtype=bool), (n,)) for e in EFFEKTER}
    dag = nedbor(rr, tm, z_celle, z, p)
    dz = _kol(z) - _kol(z_celle)
    sale = sd * (1 + SALE_PER_M * dz)
    gyldig = np.isfinite(rr) & np.isfinite(dag["temp"]) & np.isfinite(sale) & np.isfinite(vind)
    i_live = np.logical_and.accumulate(gyldig | ~np.logical_or.accumulate(gyldig, axis=1), axis=1) & gyldig

    ny, regn, t, w = (np.where(i_live, x, 0.0) for x in (dag["nysno"], dag["regn"], dag["temp"], vind))
    regner = i_live & (regn > REGN_MIN) & ~uten["REGN"][:, None]
    tiner = i_live & (t > p["melt_t"]) & ~uten["MILDVAER"][:, None]
    fryser = i_live & (t < FRYS)
    f_regn = np.where(regner, p["rain_kill"] ** np.minimum(1.0, regn / REGN_FULL), 1.0)
    f_mild = np.where(tiner, np.maximum(0.0, 1 - p["warm_kill"] * np.minimum(3.0, t + 0.3)), 1.0)
    f_vind = np.where(uten["VINDSKADE"][:, None], 1.0, np.exp(-p["wind_k"] * np.maximum(0.0, w - p["wind_thr"])))
    f_skare = p["crust_decay"] * np.exp(-ny / SKARE_SKJULT_NY)

    los, skorpe, vat = np.zeros(n), np.zeros(n), np.zeros(n, dtype=bool)
    ut = {k: np.full((n, dager), np.nan) for k in ("los", "skorpe", "vat", "tap_vind", "tap_regn", "tap_mild", "fros")}
    for i in range(dager):
        satt = los * p["settle"]
        etter_regn = satt * f_regn[:, i]
        etter_mild = etter_regn * f_mild[:, i]
        vat = vat | regner[:, i] | tiner[:, i]
        fros = vat & fryser[:, i]
        skorpe = np.where(fros, 1.0, skorpe) * f_skare[:, i]
        vat = vat & ~fros
        for_vind = etter_mild + ny[:, i]
        los = for_vind * f_vind[:, i]
        for k, v in (("los", los), ("skorpe", skorpe), ("vat", vat), ("fros", fros), ("tap_regn", satt - etter_regn),
                     ("tap_mild", etter_regn - etter_mild), ("tap_vind", for_vind - los)):
            ut[k][:, i] = v
    ut = {k: np.where(i_live, v, np.nan) for k, v in ut.items()}
    return {"nysno": np.where(i_live, ny, np.nan), "regn": np.where(i_live, regn, np.nan), "temp": np.where(i_live, t, np.nan),
            "sale": np.where(i_live, sale, np.nan), **ut}


def tilstand(rr, tm, sd, vind, z_celle, z, p):
    """State at 06 UTC on each label: nysno (cm that day), los (cm soft snow), skorpe (0–1), vat (0/1), regn (mm), temp, sale (cm)."""
    alt = kjor(rr, tm, sd, vind, z_celle, z, p)
    return {k: alt[k] for k in ("nysno", "los", "skorpe", "vat", "regn", "temp", "sale")}


def poeng(tilstand, p, uten=None):
    """0–100: depth of soft snow (saturating), less for crust under thin snow, wet snow and a thin base."""
    uten = uten or {}
    los = tilstand["los"]
    dybde = np.minimum(1.0, los / (los + p["h_half"]) * 1.55)
    skare = np.where(_kol(uten.get("SKARE", False)) > 0, 0.0, SKARE_TAP * tilstand["skorpe"] * np.exp(-los / SKARE_SKJULT_LOS))
    vat = 1 - (1 - VAT_FAKTOR) * tilstand["vat"]
    b = np.where(_kol(uten.get("TYNT_DEKKE", False)) > 0, 1.0, _andel(tilstand["sale"], TYNN_CM, p["base_half"] + 20))
    return 100 * dybde * (1 - skare) * vat * (TYNN_GULV + (1 - TYNN_GULV) * b)


def start_etter_hull(serier, i_dag, krav=20):
    """Cut every series to what comes after its last hole before day `i_dag`. Fewer than `krav` whole days before it: all NaN.

    A hole on `i_dag` or later is left alone: tilstand() gives NaN from there on. serier: list of (n, days). Returns copies.
    """
    serier = [np.array(x) for x in np.broadcast_arrays(*map(_to_d, serier))]
    hel = np.logical_and.reduce([np.isfinite(x) for x in serier])[:, :i_dag]
    antall = np.logical_and.accumulate(hel[:, ::-1], axis=1).sum(axis=1)       # whole days in a row up to the day before
    for_start = np.arange(serier[0].shape[1])[None, :] < (i_dag - antall)[:, None]
    ute = for_start | (antall < krav)[:, None]
    for x in serier:
        x[ute] = np.nan
    return serier
