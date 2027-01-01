// What the front page must show for a set of data files, worked out without any code from web/src or pipeline/.
// Used by the Playwright tests (tests/e2e/) and by check:live. The ranking table is the one in sikkerhet.mjs;
// the words and limits are copied from spec phase-1 §4 and docs/SAFETY.md, not read from nb.json.
import { krav, stengtDag } from './sikkerhet.mjs';

export interface FareData { status: string; niva: number | null; region: number | null; publisert: string | null; lenke: string }
export interface DagData {
  dato: string; fare: FareData; vent: string | null; losSno: number | null; sjanse: number | null;
  rangering: Record<string, unknown>; grunner: unknown[]; [felt: string]: unknown;
}
export interface StedData {
  id: string; navn: string; type: 'tur' | 'heis' | 'bratt'; land: string; varsomRegion: number | null;
  stengt: { fra: string; til: string }[]; [felt: string]: unknown;
}
export interface MetaData { kjort: string; kilder: { id: string; hentet: string | null; [felt: string]: unknown }[]; [felt: string]: unknown }
export interface Datasett {
  meta: MetaData;
  steder: StedData[];
  prognose: { kjort: string; dager: string[]; steder: Record<string, { hoyde: number; dager: DagData[] }>; [felt: string]: unknown };
  varsom: {
    kjort: string; kreditering: string;
    regioner: { id: number; type: string; hentet: string | null; dager: { dato: string; fare: FareData; nb: unknown; [felt: string]: unknown }[] }[];
  };
  treff: { pastander: { id: string; dom: string; tekst: { nb: string } }[]; [felt: string]: unknown };
}

export type Trinn = 'fersk' | 'gammel' | 'skjul';
const VERST: Trinn[] = ['fersk', 'gammel', 'skjul'];

/** SAFETY rule 6: older than 12 h = notice, older than 30 h = hidden. Unknown age (never, or > 1 h ahead) = hidden. */
export function trinnFor(meta: MetaData, id: string, na: Date): Trinn {
  const hentet = meta.kilder.find((k) => k.id === id)?.hentet;
  const timer = hentet ? (na.getTime() - Date.parse(hentet)) / 3_600_000 : NaN;
  if (!(timer >= -1)) return 'skjul';
  return timer > 30 ? 'skjul' : timer > 12 ? 'gammel' : 'fersk';
}
export const samletTrinn = (meta: MetaData, na: Date): Trinn =>
  ['nve-gts', 'ecmwf', 'varsom'].map((id) => trinnFor(meta, id, na)).sort((a, b) => VERST.indexOf(b) - VERST.indexOf(a))[0]!;

export const osloDato = (t: Date | string): string => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Oslo' }).format(new Date(t));
export const osloTime = (t: Date): number =>
  Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Oslo', hour: '2-digit', hourCycle: 'h23' }).format(t));
export const plussDager = (dato: string, n: number): string => new Date(Date.parse(`${dato}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The days in the picker and the one chosen: today until 15:00 Norwegian time, then tomorrow, unless the URL names one. */
export function dagValg(alle: string[], na: Date, onske: string | null = null): { iDag: string; dager: string[]; valgt: string } {
  const iDag = osloDato(na);
  const dager = alle.filter((d) => d >= iDag);
  const forvalgt = osloTime(na) >= 15 ? plussDager(iDag, 1) : iDag;
  const standard = dager.includes(forvalgt) ? forvalgt : (dager[0] ?? iDag);
  return { iDag, dager, valgt: onske !== null && dager.includes(onske) ? onske : standard };
}

export type Rang = { rangert: true; faktor: number } | { rangert: false; hvorforIkke: string };

/** The ranking table, then: an old warning never lifts a place (level 1–2 counts as not assessed). */
export function rangering(sted: StedData, dag: DagData, varsom: Trinn): Rang {
  const r = krav(sted.type, dag.fare, stengtDag(sted.stengt, dag.dato), dag.sjanse) as Rang;
  if (varsom === 'fersk' || !r.rangert) return r;
  if (sted.type === 'bratt') return { rangert: false, hvorforIkke: 'bratt-uten-varsel' };
  return { rangert: true, faktor: r.faktor === 0.7 ? 0.7 : 0.9 };
}

export interface Rad { sted: StedData; dag: DagData; rang: Rang; verdi: number | null }
export interface Gruppe { rangert: Rad[]; urangert: Rad[] }
export interface Lister { turer: Gruppe; bratte: Gruppe; skjult: boolean }

const navn = (a: Rad, b: Rad): number => a.sted.navn.localeCompare(b.sted.navn, 'nb');
const hel = (x: number | null): number => Math.round((x ?? 0) * 1000);

/** The lists in screen order. Hidden data: no ranking, one list by name. */
export function lister(d: Datasett, dato: string, na: Date): Lister {
  const varsom = trinnFor(d.meta, 'varsom', na);
  const skjult = samletTrinn(d.meta, na) === 'skjul' || dagValg(d.prognose.dager, na).dager.length === 0;
  const rader = d.steder.flatMap((sted): Rad[] => {
    const dag = d.prognose.steder[sted.id]?.dager.find((x) => x.dato === dato);
    if (!dag) return [];
    const rang = rangering(sted, dag, varsom);
    return [{ sted, dag, rang, verdi: rang.rangert && dag.sjanse !== null ? dag.sjanse * rang.faktor : null }];
  });
  const del = (liste: Rad[]): Gruppe => skjult
    ? { rangert: [...liste].sort(navn), urangert: [] }
    : {
        rangert: liste.filter((r) => r.verdi !== null)
          .sort((a, b) => hel(b.verdi) - hel(a.verdi) || (b.dag.losSno ?? -1) - (a.dag.losSno ?? -1) || navn(a, b)),
        urangert: liste.filter((r) => r.verdi === null).sort(navn),
      };
  return { turer: del(rader.filter((r) => r.sted.type !== 'bratt')), bratte: del(rader.filter((r) => r.sted.type === 'bratt')), skjult };
}

const UKEDAG = ['søndag', 'mandag', 'tirsdag', 'onsdag', 'torsdag', 'fredag', 'lørdag'];
const MANED = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'];
export function dagNavn(dato: string, iDag: string): string {
  const n = Math.round((Date.parse(`${dato}T12:00:00Z`) - Date.parse(`${iDag}T12:00:00Z`)) / 86_400_000);
  if (n === 0) return 'i dag';
  if (n === 1) return 'i morgen';
  const d = new Date(`${dato}T12:00:00Z`);
  const uke = UKEDAG[d.getUTCDay()]!;
  return n > 1 && n < 7 ? uke : `${uke} ${d.getUTCDate()}. ${MANED[d.getUTCMonth()]}`;
}

/** The front page sentence. null = no name: the page must say why instead (or that there are no places). */
export function svar(d: Datasett, dato: string, na: Date): { tekst: string; rad: Rad } | null {
  const l = lister(d, dato, na);
  const rad = l.turer.rangert[0];
  if (l.skjult || !rad) return null;
  const dag = dagNavn(dato, osloDato(na));
  const x = rad.sted.navn;
  const s = rad.dag.sjanse!;
  const tekst = s >= 77 ? `Best ${dag}: ${x}`
    : s >= 60 ? `Kanskje bra ${dag}: ${x}`
    : s >= 53 ? `Ingenting peker seg ut ${dag}. ${dag === 'i dag' ? 'Høyest nå' : 'Høyest'}: ${x}`
    : `Ingen av turene ser bra ut ${dag}. Minst dårlig: ${x}`;
  return { tekst, rad };
}

const NIVA = ['', 'Liten', 'Moderat', 'Betydelig', 'Stor', 'Meget stor'];
/** The title of the danger badge, per official status. */
export function merkeTittel(fare: FareData, vent: string | null): string {
  if (fare.status === 'varslet') return `Faregrad ${fare.niva} ${NIVA[fare.niva!]}`;
  if (fare.status === 'tendens') return `Tendens ${fare.niva} ${NIVA[fare.niva!]}`;
  if (fare.status === 'ikke-vurdert') return 'Ikke vurdert';
  // With "vent" the Swedish sentence stands after it, and the title only says the status.
  if (fare.status === 'utenfor-norge') return vent ? 'Ikke vurdert' : 'Ikke vurdert her. Sjekk lavinprognoser.se';
  return 'Varselet kunne ikke hentes';
}
/** SAFETY rule 5. The part after the colon never changes. */
export const VENT_TEKST: Record<string, string> = {
  'mye-nysno': 'Mye nysnø: vent på skredvarselet.',
  'nysno-og-vind': 'Mye nysnø og vind: vent på skredvarselet.',
  'regn-pa-sno': 'Regn på snø: vent på skredvarselet.',
};
export const B_REGION = 'Varsom varsler ikke daglig her.';
export const SVERIGE = 'Ikke vurdert her. Sjekk lavinprognoser.se';
export const FAST = 'Snøboms viser hvor snøen kan være god, ikke om det er trygt. Les varselet på varsom.no og vurder selv.';
/** SAFETY rule 10: the emergency number, right under the line above and always visible. */
export const NODNUMMER = 'Nødnummer: 112';
/** The footer's two lines, only when they stand in this order with nothing between them. */
export const NODLINJE = 'footer [data-tekst="sikkerhet.fast"] + [data-tekst="sikkerhet.nodnummer"]';
export const OSM_LENKE = 'https://www.openstreetmap.org/copyright';
