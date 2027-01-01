// "Neste 3–6 dager": an area's fields become sentences with numbers. Direction comes only from `retning` and the best day only
// from `besteDag`: the shown chance is pulled towards normal, so nothing here may be read from `sjanse`. Days are found by date.
// Nothing about danger is written here, except SAFETY rule 5's own sentences.
import type { Dato, Omrade, OmradeDag, Vent } from '../contracts.ts';
import { dagerMellom, dagNavn, t, tall, type Nokkel } from './index.ts';

/** The days the sentences sum up: today and six ahead. */
export const HORISONT = 6;
const VIND_MS = 8;
const LITE_CM = 3;

export const dagerIHorisonten = (o: Omrade, iDag: Dato): OmradeDag[] =>
  o.dager.filter((d) => { const n = dagerMellom(iDag, d.dato); return n >= 0 && n <= HORISONT; }).sort((a, b) => a.dato.localeCompare(b.dato));

export const retningTekst = (o: Omrade): string => {
  const nokkel: Nokkel = o.retning === 'bedre' ? 'neste.bedre' : o.retning === 'likt' ? 'neste.likt' : o.retning === 'verre' ? 'neste.verre' : 'neste.ukjent';
  return t(nokkel);
};

/** The weather behind it, strongest first. Missing values leave a sentence out or say so; they are never 0. */
export function omradeFakta(o: Omrade, iDag: Dato): string[] {
  const dager = dagerIHorisonten(o, iDag);
  const ut: string[] = [];
  const siste = dager.at(-1);
  if (!siste) return ut;
  const dag = (d: Dato) => dagNavn(d, iDag);
  const med = <K extends 'nysno' | 'vind' | 'temp'>(felt: K) => dager.flatMap((d) => (d[felt] === null ? [] : [{ dato: d.dato, v: d[felt] as number }]));
  const hoyest = (l: { dato: Dato; v: number }[]) => l.reduce((a, b) => (b.v > a.v ? b : a));
  const lavest = (l: { dato: Dato; v: number }[]) => l.reduce((a, b) => (b.v < a.v ? b : a));

  const snø = med('nysno');
  if (snø.length > 0) {
    const sum = snø.reduce((s, x) => s + x.v, 0);
    const mest = hoyest(snø);
    const v = { cm: tall(sum), dag: dag(siste.dato), mest: dag(mest.dato), mestCm: tall(mest.v) };
    if (snø.length < dager.length) { if (sum >= LITE_CM) ut.push(t('neste.nysnoMinst', v)); }
    else if (sum < LITE_CM) ut.push(t('neste.nysnoLite', v));
    else ut.push(t(mest.v >= sum / 2 && mest.v >= 5 ? 'neste.nysnoMest' : 'neste.nysno', v));
  }

  // No day is named and nothing is "expected": the rain behind the flag may already have fallen.
  if (dager.some((d) => d.regn === true)) ut.push(t('neste.regn'));

  const vind = med('vind');
  if (vind.length > 0) {
    const m = hoyest(vind);
    if (m.v >= VIND_MS) ut.push(t('neste.vind', { ms: tall(m.v), dag: dag(m.dato) }));
    else if (vind.length === dager.length) ut.push(t('neste.liteVind', { ms: tall(m.v) }));
  }

  const temp = med('temp');
  if (temp.length > 0) {
    const varmest = hoyest(temp);
    const kaldest = lavest(temp);
    if (varmest.v > 0.5) ut.push(t('neste.mildt', { grader: tall(varmest.v), dag: dag(varmest.dato) }));
    else ut.push(t('neste.kaldt', { grader: tall(kaldest.v), dag: dag(kaldest.dato) }));
  }

  const sprik = dager.find((d) => d.sprik === 'mye');
  if (sprik) ut.push(t('neste.sprik', { dag: dag(sprik.dato) }));
  return ut;
}

/**
 * SAFETY rule 5 for one ski day, on the area's medians. Rule 5 looks at labels D and D+1: `nysno` is the 24 h AFTER 06 UTC on its
 * date, so both the entry before and the day's own count. `regn` already covers both labels. Unknown wind counts as strong.
 */
export function omradeVentDag(o: Omrade, dato: Dato): Vent | null {
  const dager = o.dager.filter((d) => { const n = dagerMellom(d.dato, dato); return n === 0 || n === 1; });
  if (dager.some((d) => d.dato === dato && d.regn === true)) return 'regn-pa-sno';
  if (dager.some((d) => d.nysno !== null && d.nysno >= 30)) return 'mye-nysno';
  return dager.some((d) => d.nysno !== null && d.nysno >= 20 && (d.vind === null || d.vind > 10)) ? 'nysno-og-vind' : null;
}

/** The first day in the horizon that rule 5 applies to. */
export function omradeVent(o: Omrade, iDag: Dato): { vent: Vent; dato: Dato } | null {
  for (const d of dagerIHorisonten(o, iDag)) {
    const vent = omradeVentDag(o, d.dato);
    if (vent) return { vent, dato: d.dato };
  }
  return null;
}
