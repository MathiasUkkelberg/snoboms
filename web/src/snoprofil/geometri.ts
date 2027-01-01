// Scales for the snow profile. One fixed scale for every place, so two strips can be compared at a glance.
import type { Lag, ProfilDag, Sprik } from '../contracts.ts';

/** Soft snow and anything on top of the old surface: linear, up to this many cm. Above it the column is cut off and labelled. */
export const TAK_CM = 50;
/** The old base below the surface is squeezed (square root), so 10 cm still looks thin and 300 cm doesn't drown the rest. */
export const SALE_TAK_CM = 250;

export interface Mal {
  bredde: number; hoyde: number;
  venstre: number;           // room for the cm ruler
  flate: number;             // y of the old snow surface, the fixed zero line
  opp: number;               // pixels from the surface up to TAK_CM
  ned: number;               // pixels from the surface down to SALE_TAK_CM
  skra: number;              // half width of the slope between two days
}
export const STRIPE: Mal = { bredde: 360, hoyde: 86, venstre: 22, flate: 52, opp: 40, ned: 15, skra: 4 };
export const KORT: Mal = { bredde: 360, hoyde: 214, venstre: 24, flate: 128, opp: 100, ned: 36, skra: 5 };

export const FULL: Mal = { bredde: 360, hoyde: 300, venstre: 24, flate: 192, opp: 150, ned: 50, skra: 3 };

export const yOver = (mal: Mal, cm: number): number => mal.flate - (Math.min(Math.max(cm, 0), TAK_CM) / TAK_CM) * mal.opp;
export const dybde = (mal: Mal, cm: number): number => Math.sqrt(Math.min(Math.max(cm, 0), SALE_TAK_CM) / SALE_TAK_CM) * mal.ned;
export const kolonne = (mal: Mal, n: number): number => (mal.bredde - mal.venstre) / Math.max(n, 1);

export interface Kolonne {
  x0: number; x1: number;
  /** Snow on the old surface, from the surface up. cm is cumulative: `til` of one band is `fra` of the next. */
  band: { type: Exclude<Lag, 'gammel'>; fra: number; til: number }[];
  gammel: number;            // cm of old base
  topp: number;              // cm above the old surface, not cut at TAK_CM
  los: number;               // cm of soft snow (new + older). The number written over the column
}

export function kolonner(mal: Mal, dager: ProfilDag[]): (Kolonne | null)[] {
  const b = kolonne(mal, dager.length);
  return dager.map((d, i) => {
    if (d.lag === null) return null;
    let sum = 0;
    let gammel = 0;
    const band: Kolonne['band'] = [];
    for (const l of d.lag) {
      if (l.type === 'gammel') gammel += l.cm;
      else if (l.cm > 0) {
        band.push({ type: l.type, fra: sum, til: sum + l.cm });
        sum += l.cm;
      }
    }
    const los = band.reduce((s, x) => s + (x.type === 'los' || x.type === 'nysno' ? x.til - x.fra : 0), 0);
    return { x0: mal.venstre + i * b, x1: mal.venstre + (i + 1) * b, band, gammel, topp: sum, los };
  });
}

/** The order of the layers from the ground up, read from the data itself: the contract fixes no order between them. */
export function rekkefolge(dager: ProfilDag[]): Exclude<Lag, 'gammel'>[] {
  const ut: Exclude<Lag, 'gammel'>[] = [];
  for (const d of dager) {
    let etter = -1;
    for (const { type, cm } of d.lag ?? []) {
      if (type === 'gammel' || cm <= 0) continue;
      const i = ut.indexOf(type);
      if (i === -1) ut.splice(++etter, 0, type);
      else etter = Math.max(etter, i);
    }
  }
  return ut;
}

/**
 * `spenn` is the TOTAL snow height, the drawing's zero line is the old surface: take the day's old base off and clamp to the
 * scale. The range always holds the drawn top, so the blur never floats free of the column.
 */
export function spennOver(spenn: [number, number], gammel: number, topp: number): { lav: number; hoy: number } {
  const klem = (cm: number) => Math.min(Math.max(cm, 0), TAK_CM);
  return { lav: klem(Math.min(spenn[0] - gammel, topp)), hoy: klem(Math.max(spenn[1] - gammel, topp)) };
}

/** Neighbouring days with data: the layers are drawn as one piece and break where data is missing. */
export function strekk<T>(liste: (T | null)[]): { start: number; del: T[] }[] {
  const ut: { start: number; del: T[] }[] = [];
  liste.forEach((v, i) => {
    if (v === null) return;
    const siste = ut.at(-1);
    if (siste && siste.start + siste.del.length === i) siste.del.push(v);
    else ut.push({ start: i, del: [v] });
  });
  return ut;
}

/** A layered band across several days: flat over each day, sloping between them. */
export function bandBane(mal: Mal, kol: Kolonne[], over: (k: Kolonne) => number, under: (k: Kolonne) => number): string {
  const kant = (y: (k: Kolonne) => number) =>
    kol.flatMap((k, i) => [
      [k.x0 + (i === 0 ? 0 : mal.skra), y(k)],
      [k.x1 - (i === kol.length - 1 ? 0 : mal.skra), y(k)],
    ]);
  const punkter = [...kant(over), ...kant(under).reverse()];
  return `M${punkter.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')}Z`;
}

/** 0 = sharp edge. Grows with lead time and with disagreement between the forecasts; unknown counts as "mye". */
export function uklarhet(fremover: number, sprik: Sprik | null | undefined): number {
  if (fremover <= 0) return 0;
  const s = sprik === 'enig' ? 0 : sprik === 'litt' ? 0.3 : 0.6;
  return Math.min(1, (fremover / 8) * 0.55 + s);
}
