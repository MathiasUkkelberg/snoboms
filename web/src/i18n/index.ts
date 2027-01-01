// Interface text and formatting. All text lives in nb.json and en.json; components never hold text of their own.
// The language comes from the address (?lang=en) and is set once per page load: switching is a new load.
import type { Dato, Tekst, Tid } from '../contracts.ts';
import en from './en.json';
import nb from './nb.json';

export type Nokkel = keyof typeof nb;
export type Sprak = 'nb' | 'en';
const ORDBOK: Record<Sprak, Record<Nokkel, string>> = { nb, en };

export const sprakFra = (sok: string): Sprak => (new URLSearchParams(sok).get('lang') === 'en' ? 'en' : 'nb');
let valgtSprak: Sprak = typeof location === 'undefined' ? 'nb' : sprakFra(location.search);
export const sprak = (): Sprak => valgtSprak;
/** For tests. The site itself changes language with a new page load. */
export const settSprak = (s: Sprak): void => { valgtSprak = s; };

/** The same address in the other language, with everything else kept. Norwegian is the default and is not written. */
export function medSprak(href: string, s: Sprak): string {
  const url = new URL(href);
  if (s === 'nb') url.searchParams.delete('lang');
  else url.searchParams.set('lang', s);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** A text from the data files. `norsk`: English was asked for and there is none, so it must be marked as Norwegian. */
export const velgTekst = (tekst: Tekst): { tekst: string; norsk: boolean } =>
  valgtSprak === 'en' && tekst.en !== null ? { tekst: tekst.en, norsk: false } : { tekst: tekst.nb, norsk: valgtSprak === 'en' };


export const finnes = (nokkel: string): nokkel is Nokkel => Object.hasOwn(nb, nokkel);

/** A text with {name} filled in. A missing key or value is a bug, so it throws instead of showing a hole. */
export function t(nokkel: Nokkel, verdier: Record<string, string | number> = {}): string {
  return ORDBOK[valgtSprak][nokkel].replace(/\{(\w+)\}/g, (_, navn: string) => {
    const v = verdier[navn];
    if (v === undefined) throw new Error(`text ${nokkel} needs {${navn}}`);
    return String(v);
  });
}

/** Decimal comma (point in English) and a real minus sign. */
export function tall(x: number, desimaler = 0): string {
  const fast = x.toFixed(desimaler);
  const s = valgtSprak === 'en' ? fast : fast.replace('.', ',');
  if (Number(fast) === 0) return s.replace('-', '');
  return s.replace('-', '−');
}

const somDag = (d: Dato): Date => new Date(`${d}T12:00:00Z`);
export const dagerMellom = (fra: Dato, til: Dato): number => Math.round((somDag(til).getTime() - somDag(fra).getTime()) / 86_400_000);
export const ukedagNr = (d: Dato): number => somDag(d).getUTCDay();
export const datoTall = (d: Dato): number => somDag(d).getUTCDate();
const maned = (d: Dato): string => t(`dag.maned.${somDag(d).getUTCMonth() + 1}` as Nokkel);
export const ukedag = (d: Dato): string => t(`dag.lang.${ukedagNr(d)}` as Nokkel);
export const datoNavn = (d: Dato): string => t('dag.datoNavn', { dato: datoTall(d), maned: maned(d) });
export const ukedagKort = (d: Dato): string => t(`dag.kort.${ukedagNr(d)}` as Nokkel);

/** "i dag", "i morgen", "lørdag". A week or more ahead the date comes too, since the weekday repeats. */
export function dagNavn(dato: Dato, iDag: Dato): string {
  const n = dagerMellom(iDag, dato);
  if (n === 0) return t('dag.iDag');
  if (n === 1) return t('dag.iMorgen');
  if (n > 1 && n < 7) return ukedag(dato);
  return `${ukedag(dato)} ${datoNavn(dato)}`;
}

const oslo = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Oslo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
function osloDeler(na: Date): { dato: Dato; klokke: string } {
  const d = Object.fromEntries(oslo.formatToParts(na).map((p) => [p.type, p.value]));
  return { dato: `${d.year}-${d.month}-${d.day}`, klokke: `${d.hour}:${d.minute}` };
}
/** The calendar date in Norway: "today" for the ranking, never index 0. */
export const osloDato = (na: Date): Dato => osloDeler(na).dato;

/** "torsdag 31. des. kl. 16:00", Norwegian time. */
export function tidspunkt(tid: Tid): string {
  const { dato, klokke } = osloDeler(new Date(tid));
  return t('dag.tidspunkt', { dag: ukedag(dato), dato: datoTall(dato), maned: maned(dato), tid: klokke });
}

/** Hours from Trondheim as "2 t 20 min", to the nearest five minutes. */
export function kjoretid(timer: number): string {
  const totalt = Math.round((timer * 60) / 5) * 5;
  const h = Math.floor(totalt / 60);
  const min = totalt % 60;
  if (h === 0) return t('kort.minutter', { min });
  return min === 0 ? t('kort.heleTimer', { t: h }) : t('kort.timer', { t: h, min });
}

/**
 * The parts of index.html that no component draws. The built page is Norwegian, so only English changes anything:
 * the title, the description, every element with data-t and the two fixed footer lines (data-tekst). The link stays.
 */
export function brukSprak(dok: Document = document): void {
  dok.documentElement.lang = valgtSprak;
  if (valgtSprak === 'nb') return;
  dok.title = t('app.navn');
  dok.querySelector('meta[name="description"]')?.setAttribute('content', t('app.beskrivelse'));
  for (const el of Array.from(dok.querySelectorAll('[data-t], footer [data-tekst]'))) {
    const nokkel = (el.getAttribute('data-t') ?? el.getAttribute('data-tekst'))!;
    if (!finnes(nokkel)) continue;
    const tekst = t(nokkel);
    const lenke = el.querySelector('a');
    if (!lenke) { el.textContent = tekst; continue; }
    const [foran, etter = ''] = tekst.split(lenke.textContent!);
    el.replaceChildren(foran!, lenke, etter);
  }
}
