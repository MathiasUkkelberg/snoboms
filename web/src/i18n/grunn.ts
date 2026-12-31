// A reason code becomes a sentence. It claims only what the Grunn carries.
import type { Dato, Grunn } from '../contracts.ts';
import { dagerMellom, datoNavn, finnes, t, tall, ukedag, type Nokkel } from './index.ts';

/**
 * Units and dates follow pipeline/modell/grunner.py. For VINDSKADE, REGN, MILDVAER and SKARE `siden` is the day it happened, which
 * can lie ahead of today, so those sentences carry no past tense. VINDSKADE's `tall` is the real 06–06 mean wind, never the scaled one.
 */
export function grunnTekst(g: Grunn, dato: Dato): string {
  const base = `grunn.${g.kode}`;
  if (g.tall !== undefined && Math.round(g.tall) === 0 && finnes(`${base}.null`)) return t(`${base}.null` as Nokkel);
  const sidenOk = g.siden !== undefined && dagerMellom(g.siden, dato) >= 1;
  const har = { tall: g.tall !== undefined, siden: sidenOk, fra: g.vindFra !== undefined };
  const kandidater = [
    ['tall', 'siden', 'fra'], ['tall', 'siden'], ['siden', 'fra'], ['tall', 'fra'], ['tall'], ['siden'], ['fra'],
  ] as const;
  const valgt = kandidater.find((k) => k.every((d) => har[d]) && finnes(`${base}.${k.join('.')}`));
  const nokkel = (valgt ? `${base}.${valgt.join('.')}` : base) as Nokkel;
  return t(nokkel, {
    tall: g.tall === undefined ? '' : tall(g.tall),
    // A weekday only says which day when it is at most six days before the ski day.
    siden: !sidenOk ? '' : dagerMellom(g.siden!, dato) <= 6 ? ukedag(g.siden!) : datoNavn(g.siden!),
    retning: g.vindFra === undefined ? '' : t(`retning.${g.vindFra}`),
  });
}

/** The strongest reason for and the strongest against. `grunner` is sorted strongest first. */
export function sterkeste(grunner: Grunn[]): Grunn[] {
  return (['for', 'mot'] as const).flatMap((r) => grunner.find((g) => g.retning === r) ?? []);
}
