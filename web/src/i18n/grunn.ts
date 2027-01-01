// A reason code becomes a sentence. It claims only what the Grunn carries.
import type { Dato, Grunn, Modus } from '../contracts.ts';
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
  const tekst = t(nokkel, {
    tall: g.tall === undefined ? '' : tall(g.tall),
    // A weekday only says which day when it is at most six days before the ski day.
    siden: !sidenOk ? '' : dagerMellom(g.siden!, dato) <= 6 ? ukedag(g.siden!) : datoNavn(g.siden!),
    retning: g.vindFra === undefined ? '' : t(`retning.${g.vindFra}`),
  });
  // Stormdag's reasons against are about the forest's height, not the card's: without saying so, "God såle" and "Tynt med
  // snø" stand side by side.
  if (g.modus !== 'stormdag' || g.retning !== 'mot') return tekst;
  return t('grunn.iSkogen', { grunn: tekst.charAt(0).toLowerCase() + tekst.slice(1) });
}

/** The reasons to show in a mode: those that explain the chance, and the mode's own. A mode reason never explains the Pudder number. */
export const forModus = (grunner: Grunn[], modus: Modus = 'pudder'): Grunn[] =>
  grunner.filter((g) => g.modus === undefined || g.modus === modus);

/** The strongest reason for and the strongest against. `grunner` is sorted strongest first. */
export function sterkeste(grunner: Grunn[], modus: Modus = 'pudder'): Grunn[] {
  const liste = forModus(grunner, modus);
  return (['for', 'mot'] as const).flatMap((r) => liste.find((g) => g.retning === r) ?? []);
}
