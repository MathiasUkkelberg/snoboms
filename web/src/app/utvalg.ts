// What the front page shows: which day, which places in which order, and what the sentence can say. Pure, no DOM.
// The order comes from rangverdi() and the age from alder()/trinn() in the contract, never from anything of our own.
import {
  alder, BAERENDE, rangeringNa, rangverdi,
  type Dato, type Ferskhet, type Grunn, type HvorforIkke, type Meta, type Modus, type Prognose, type Sted, type StedDag, type StedPrognose,
  type Tid,
} from '../contracts.ts';
import { osloDato, ukedagNr } from '../i18n/index.ts';
import type { Filter } from '../stil/komponenter/Valg.tsx';

/**
 * The days that can be picked (today onwards, by the Oslo date) and the one shown. Without a usable wish it is today
 * until 15:00 Norwegian time, then tomorrow. Nine hours ahead of now is tomorrow's date exactly from 15:00.
 */
export function dagValg(alle: Dato[], na: Date, onske: string | null): { iDag: Dato; dager: Dato[]; valgt: Dato } {
  const iDag = osloDato(na);
  const dager = alle.filter((d) => d >= iDag);
  const etterTre = osloDato(new Date(na.getTime() + 9 * 3_600_000));
  const standard = dager.includes(etterTre) ? etterTre : (dager[0] ?? iDag);
  return { iDag, dager, valgt: onske !== null && dager.includes(onske) ? onske : standard };
}

/**
 * How much the chosen weekend day must beat the other before the card calls it better. ANTATT: spec §6's 8 points, here on the
 * shown number. It drifts towards normal with lead time, and prognose.json doesn't carry the number from before that, so
 * comparable() says when two shown numbers can be held against each other.
 */
const HELG_MARGIN = 8;

/**
 * The pull towards normal depends on `sprik` and lead day, so a gap between two days can be the pull alone. Both need the same
 * known `sprik`. The run's first day isn't pulled at all, so against it the other must be pulled as little as can be: 'enig'.
 */
const comparable = (a: StedDag, b: StedDag, forsteDag: Dato | undefined): boolean =>
  a.sprik !== null && a.sprik === b.sprik && (a.sprik === 'enig' || (a.dato !== forsteDag && b.dato !== forsteDag));

/** helg: both weekend days were compared for this place, and `dag` is clearly the better one. */
export interface Rad { sted: Sted; prognose: StedPrognose; dag: StedDag; verdi: number | null; helg?: boolean }
export interface Gruppe { rangert: Rad[]; urangert: Rad[] }
/** Tours and lifts a mode leaves out of the list: the day doesn't meet its conditions, or we lack the numbers to say. */
export interface Utenfor { ikkePasser: number; mangler: number }

/** The coming Saturday and Sunday (on a Saturday: today and tomorrow), as far as we have them. */
export function helgeDager(dager: Dato[], iDag: Dato): Dato[] {
  const tilLordag = (6 - ukedagNr(iDag) + 7) % 7;
  const etter = (n: number) => new Date(Date.parse(`${iDag}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
  return [etter(tilLordag), etter(tilLordag + 1)].filter((d) => dager.includes(d));
}

/** A place with an unknown driving time is not "within" any. The type is about tours and lifts; steep lines have a switch. */
export const filtrer = (steder: Sted[], { kjoretid, type }: Filter): Sted[] => steder.filter((s) =>
  (kjoretid === null || (s.kjoretid !== null && s.kjoretid <= kjoretid)) && (type === null || s.type === 'bratt' || s.type === type));

const paNavn = (a: Rad, b: Rad): number => a.sted.navn.localeCompare(b.sted.navn, 'nb');
/** Rounded, so 70 × 0,9 and 90 × 0,7 are the tie they look like. Ties are then settled by loose snow and name. */
const avrundet = (x: number | null): number => Math.round((x ?? 0) * 1000);
const paRang = (a: Rad, b: Rad): number =>
  avrundet(b.verdi) - avrundet(a.verdi) || (b.dag.losSno ?? -1) - (a.dag.losSno ?? -1) || paNavn(a, b);

/**
 * `dato` is one day, or the two of the weekend: each place is then listed once, with its better day.
 * `skjult` (SAFETY rule 6): there is no ranking, so everything is one group by name.
 */
export function utvalg(
  steder: Sted[], prognose: Prognose, dato: Dato | Dato[], varsom: Ferskhet, skjult: boolean, modus: Modus = 'pudder',
): { turer: Gruppe; bratte: Gruppe; utenfor: Utenfor } {
  const datoer = typeof dato === 'string' ? [dato] : dato;
  const utenfor: Utenfor = { ikkePasser: 0, mangler: 0 };
  const rader = steder.flatMap((sted): Rad[] => {
    const p = prognose.steder[sted.id];
    if (!p) return [];
    const valg = datoer.flatMap((d): Rad[] => {
      const dag = p.dager.find((x) => x.dato === d);
      return dag ? [{ sted, prognose: p, dag, verdi: rangverdi(sted.type, dag, modus, varsom) }] : [];
    });
    const forste = valg[0];
    if (!forste) return [];
    // Too old to rank, so too old to say which day is better, or which meets a mode's conditions.
    if (skjult) return [forste];
    const medVerdi = valg.filter((r) => r.verdi !== null);
    // A stable sort: on a tie the earlier day stands.
    const [best, annen] = [...medVerdi].sort((a, b) => avrundet(b.verdi) - avrundet(a.verdi));
    if (best) {
      // On the number itself: the danger factor chooses the day, but does not make its snow better.
      const helg = annen !== undefined && comparable(best.dag, annen.dag, prognose.dager[0])
        && best.dag.modus[modus]! - annen.dag.modus[modus]! >= HELG_MARGIN;
      return [{ ...best, helg }];
    }
    // Outside Pudder a ranked day without a value is not in the list: it would look like a ranked card under "Ikke rangert".
    const rangerte = modus === 'pudder' ? [] : valg.filter((r) => rangeringNa(sted.type, r.dag, varsom).rangert);
    if (rangerte.length === 0) return [forste];
    if (sted.type !== 'bratt') utenfor[rangerte.some((r) => r.dag.modus[modus] === 0) ? 'ikkePasser' : 'mangler'] += 1;
    return [];
  });
  const del = (liste: Rad[]): Gruppe => skjult
    ? { rangert: [...liste].sort(paNavn), urangert: [] }
    : { rangert: liste.filter((r) => r.verdi !== null).sort(paRang), urangert: liste.filter((r) => r.verdi === null).sort(paNavn) };
  return {
    turer: del(rader.filter((r) => r.sted.type !== 'bratt')),
    bratte: del(rader.filter((r) => r.sted.type === 'bratt')),
    utenfor,
  };
}

/** What the map draws: exactly the places the list shows, in the list's order. */
export const kartRader = (turer: Gruppe, bratte: Gruppe, visBratte: boolean): Rad[] =>
  [...turer.rangert, ...turer.urangert, ...(visBratte ? [...bratte.rangert, ...bratte.urangert] : [])];

export type Svarvalg =
  | { topp: Rad; grunn?: undefined }
  | { topp: null; grunn: HvorforIkke | 'blandet' | 'gammel' | 'ingen-passer' };

/** What the front page sentence stands on. Steep lines are never in it. null = we have no tours or lifts at all. */
export function svarValg(
  turer: Gruppe, varsom: Ferskhet, skjult: boolean, utenfor: Utenfor = { ikkePasser: 0, mangler: 0 },
): Svarvalg | null {
  if (skjult) return { topp: null, grunn: 'gammel' };
  const topp = turer.rangert[0];
  if (topp) return { topp };
  if (utenfor.ikkePasser > 0) return { topp: null, grunn: 'ingen-passer' };
  const grunner = new Set<HvorforIkke>(turer.urangert.map((r) => {
    const rang = rangeringNa(r.sted.type, r.dag, varsom);
    return rang.rangert ? 'mangler-data' : rang.hvorforIkke;
  }));
  if (utenfor.mangler > 0) grunner.add('mangler-data');
  if (grunner.size === 0) return null;
  return { topp: null, grunn: grunner.size === 1 ? [...grunner][0]! : 'blandet' };
}

/** The place page: which day it shows. null = nothing to show, and the front page stays. */
export function sideValg(
  steder: Sted[], prognose: Prognose, id: string | null, dato: Dato | Dato[], varsom: Ferskhet, skjult: boolean, modus: Modus,
): { sted: Sted; prognose: StedPrognose; dato: Dato } | null {
  const sted = steder.find((s) => s.id === id);
  const p = sted && prognose.steder[sted.id];
  if (!sted || !p) return null;
  const { turer, bratte } = utvalg([sted], prognose, dato, varsom, skjult, modus);
  const rad = kartRader(turer, bratte, true)[0];
  const valgt = rad?.dag.dato ?? (typeof dato === 'string' ? dato : dato[0]);
  return valgt !== undefined && p.dager.some((d) => d.dato === valgt) ? { sted, prognose: p, dato: valgt } : null;
}

/**
 * "Helga": what Saturday and Sunday each give one place, so they can be held side by side. Empty unless both are there.
 * A day that isn't ranked shows no number.
 */
export function helgTall(rad: Rad, dager: Dato[], varsom: Ferskhet): { dag: StedDag; tall: number | null }[] {
  const ut = dager.flatMap((d) => {
    const dag = rad.prognose.dager.find((x) => x.dato === d);
    return dag ? [{ dag, tall: rangeringNa(rad.sted.type, dag, varsom).rangert ? dag.sjanse : null }] : [];
  });
  return ut.length === 2 ? ut : [];
}

/** 0 = the day doesn't meet the mode's conditions. null is something else: missing data, or out of season. */
export const utenforModus = (dag: StedDag, modus: Modus): boolean => modus !== 'pudder' && dag.modus[modus] === 0;

/** SPRIK speaks of the number ("tallet er dratt mot det vanlige"): where none is shown, the reason goes. */
export const grunnerVedTall = (grunner: Grunn[], medTall: boolean): Grunn[] =>
  medTall ? grunner : grunner.filter((g) => g.kode !== 'SPRIK');

/** The same for a place that is handed on to be drawn: only the shown day's reasons can lose one. */
export const prognoseVedTall = (p: StedPrognose, dato: Dato, medTall: boolean): StedPrognose =>
  medTall ? p : { ...p, dager: p.dager.map((d) => (d.dato === dato ? { ...d, grunner: grunnerVedTall(d.grunner, false) } : d)) };

/** The oldest fetch among the sources the ranking stands on. null when any of them has no believable time. */
export function hentetTid(meta: Meta, na: Date): Tid | null {
  const tider = BAERENDE.map((id) => (alder(meta, id, na) === null ? null : meta.kilder.find((k) => k.id === id)!.hentet));
  if (tider.some((x) => x === null)) return null;
  return (tider as Tid[]).sort((a, b) => Date.parse(a) - Date.parse(b))[0]!;
}
