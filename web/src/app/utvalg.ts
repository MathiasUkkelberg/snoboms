// What the front page shows: which day, which places in which order, and what the sentence can say. Pure, no DOM.
// The order comes from rangverdi() and the age from alder()/trinn() in the contract, never from anything of our own.
import {
  alder, BAERENDE, rangeringNa, rangverdi,
  type Dato, type Ferskhet, type HvorforIkke, type Meta, type Prognose, type Sted, type StedDag, type StedPrognose, type Tid,
} from '../contracts.ts';
import { osloDato } from '../i18n/index.ts';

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

export interface Rad { sted: Sted; prognose: StedPrognose; dag: StedDag; verdi: number | null }
export interface Gruppe { rangert: Rad[]; urangert: Rad[] }

const paNavn = (a: Rad, b: Rad): number => a.sted.navn.localeCompare(b.sted.navn, 'nb');
/** Rounded, so 70 × 0,9 and 90 × 0,7 are the tie they look like. Ties are then settled by loose snow and name. */
const avrundet = (x: number | null): number => Math.round((x ?? 0) * 1000);
const paRang = (a: Rad, b: Rad): number =>
  avrundet(b.verdi) - avrundet(a.verdi) || (b.dag.losSno ?? -1) - (a.dag.losSno ?? -1) || paNavn(a, b);

/** `skjult` (SAFETY rule 6): there is no ranking, so everything is one group by name. */
export function utvalg(
  steder: Sted[], prognose: Prognose, dato: Dato, varsom: Ferskhet, skjult: boolean,
): { turer: Gruppe; bratte: Gruppe } {
  const rader = steder.flatMap((sted): Rad[] => {
    const p = prognose.steder[sted.id];
    const dag = p?.dager.find((d) => d.dato === dato);
    return p && dag ? [{ sted, prognose: p, dag, verdi: rangverdi(sted.type, dag, 'pudder', varsom) }] : [];
  });
  const del = (liste: Rad[]): Gruppe => skjult
    ? { rangert: [...liste].sort(paNavn), urangert: [] }
    : { rangert: liste.filter((r) => r.verdi !== null).sort(paRang), urangert: liste.filter((r) => r.verdi === null).sort(paNavn) };
  return {
    turer: del(rader.filter((r) => r.sted.type !== 'bratt')),
    bratte: del(rader.filter((r) => r.sted.type === 'bratt')),
  };
}

/** What the map draws: exactly the places the list shows, in the list's order. */
export const kartRader = (turer: Gruppe, bratte: Gruppe, visBratte: boolean): Rad[] =>
  [...turer.rangert, ...turer.urangert, ...(visBratte ? [...bratte.rangert, ...bratte.urangert] : [])];

export type Svarvalg = { topp: Rad; grunn?: undefined } | { topp: null; grunn: HvorforIkke | 'blandet' | 'gammel' };

/** What the front page sentence stands on. Steep lines are never in it. null = we have no tours or lifts at all. */
export function svarValg(turer: Gruppe, varsom: Ferskhet, skjult: boolean): Svarvalg | null {
  if (skjult) return { topp: null, grunn: 'gammel' };
  const topp = turer.rangert[0];
  if (topp) return { topp };
  const grunner = new Set(turer.urangert.map((r) => {
    const rang = rangeringNa(r.sted.type, r.dag, varsom);
    return rang.rangert ? 'mangler-data' : rang.hvorforIkke;
  }));
  if (grunner.size === 0) return null;
  return { topp: null, grunn: grunner.size === 1 ? [...grunner][0]! : 'blandet' };
}

/** The oldest fetch among the sources the ranking stands on. null when any of them has no believable time. */
export function hentetTid(meta: Meta, na: Date): Tid | null {
  const tider = BAERENDE.map((id) => (alder(meta, id, na) === null ? null : meta.kilder.find((k) => k.id === id)!.hentet));
  if (tider.some((x) => x === null)) return null;
  return (tider as Tid[]).sort((a, b) => Date.parse(a) - Date.parse(b))[0]!;
}
