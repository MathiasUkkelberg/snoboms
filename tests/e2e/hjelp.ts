// Shared by the browser tests. The real publish build in dist/ is served; data files are answered from fixtures with
// page.route (test data can never be built into dist/), and the clock is fixed. Every test also fails if the page asks
// another host for anything, asks for a data file the contract doesn't have, or logs an error.
import { test as base, expect, type Page, type TestInfo } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Datasett, MetaData } from '../../scripts/lib/forventet.ts';
import { samleTekst, sjekkTekster, type Tillatt } from '../../scripts/lib/ord.ts';
import tillatt from '../../scripts/ord-tillatt.json' with { type: 'json' };

export { expect };

export const URL_ROT = 'http://localhost:5189/';
const FIXTURER = fileURLToPath(new URL('../fixtures/web/', import.meta.url));

export interface Vakt { fremmede: string[]; ukjente: string[]; konsoll: string[]; tillat: RegExp[] }

export const test = base.extend<{ vakt: Vakt }>({
  vakt: [async ({ page }, use) => {
    const v: Vakt = { fremmede: [], ukjente: [], konsoll: [], tillat: [] };
    page.context().on('request', (r) => {
      if (!r.url().startsWith(URL_ROT) && !r.url().startsWith('data:') && !r.url().startsWith('blob:')) v.fremmede.push(r.url());
    });
    page.on('console', (m) => { if (m.type() === 'error') v.konsoll.push(m.text()); });
    page.on('pageerror', (e) => v.konsoll.push(String(e)));
    await use(v);
    expect(v.fremmede, 'requests to another host').toEqual([]);
    expect(v.ukjente, 'requests for data files the contract does not have').toEqual([]);
    expect(v.konsoll.filter((t) => !v.tillat.some((m) => m.test(t))), 'errors in the console').toEqual([]);
  }, { auto: true }],
});

/** Some tests walk through many states: one phone size in each engine is enough for those. */
export function kunMobil(info: TestInfo): void {
  test.skip(!info.project.name.endsWith('-390x844'), 'run on 390 px only, in both engines');
}

export const lesFil = <T>(sti: string): T => JSON.parse(readFileSync(`${FIXTURER}${sti}`, 'utf8')) as T;

/** A fixture set, freshly read, so a test may change it. */
export function les(sett: string): Datasett {
  const les1 = <T>(navn: string) => lesFil<T>(`${sett}/${navn}.json`);
  return {
    meta: les1('meta'), steder: les1('steder'), prognose: les1('prognose'), varsom: les1('varsom'), treff: les1('treff'),
  };
}
export const alderMeta = (navn: string): MetaData => lesFil<MetaData>(`sikkerhet/alder/${navn}.json`);

/** Each region's fetch time follows meta's, as it does in real output. */
export function medMeta(d: Datasett, meta: MetaData): Datasett {
  const hentet = meta.kilder.find((k) => k.id === 'varsom')?.hentet ?? null;
  return { ...d, meta, varsom: { ...d.varsom, regioner: d.varsom.regioner.map((r) => ({ ...r, hentet })) } };
}

/** As if every source had been asked an hour before `na`: for tests of days and dates, where age is not the point. */
export function hentetFor(d: Datasett, na: string): Datasett {
  const hentet = new Date(Date.parse(na) - 3_600_000).toISOString().replace('.000Z', 'Z');
  return medMeta(d, { ...d.meta, kilder: d.meta.kilder.map((k) => ({ ...k, hentet })) });
}

/** Only these places. */
export function bare(d: Datasett, ...ider: string[]): Datasett {
  const steder = d.steder.filter((s) => ider.includes(s.id));
  if (steder.length !== ider.length) throw new Error(`not all of ${ider.join(', ')} are in the fixtures`);
  return { ...d, steder, prognose: { ...d.prognose, steder: Object.fromEntries(ider.map((id) => [id, d.prognose.steder[id]!])) } };
}

/** The same data, moved n days: every date and time, so New Year, 29 February and clock changes can be tried. */
export function flytt(d: Datasett, n: number): Datasett {
  const ms = n * 86_400_000;
  const gaa = (v: unknown): unknown => {
    if (typeof v === 'string') {
      if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(Date.parse(`${v}T12:00:00Z`) + ms).toISOString().slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/.test(v)) return new Date(Date.parse(v) + ms).toISOString().replace('.000Z', 'Z');
      return v;
    }
    if (Array.isArray(v)) return v.map(gaa);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, gaa(x)]));
    return v;
  };
  return gaa(d) as Datasett;
}
export const dagerFra = (fra: string, til: string): number => Math.round((Date.parse(`${til}T12:00:00Z`) - Date.parse(`${fra}T12:00:00Z`)) / 86_400_000);

export interface Server { data: Datasett; svikt: null | 'nett' | '500' | 'soppel' | 'mangler'; kall: string[] }

/** Answers /snoboms/data/*.json from `data`. Change `server.data` or `server.svikt` between loads. */
export async function server(page: Page, vakt: Vakt, data: Datasett): Promise<Server> {
  const s: Server = { data, svikt: null, kall: [] };
  await page.route('**/snoboms/data/**', async (rute) => {
    const navn = new URL(rute.request().url()).pathname.replace('/snoboms/data/', '');
    s.kall.push(navn);
    const nokkel = /^(meta|steder|prognose|varsom|treff)\.json$/.exec(navn)?.[1] as keyof Datasett | undefined;
    if (!nokkel) {
      vakt.ukjente.push(navn);
      return rute.fulfill({ status: 404, body: '' });
    }
    if (s.svikt === 'nett') return rute.abort('internetdisconnected');
    if (s.svikt === '500') return rute.fulfill({ status: 500, body: 'feil' });
    if (s.svikt === 'soppel') return rute.fulfill({ status: 200, contentType: 'application/json', body: '<html>ikke JSON' });
    if (s.svikt === 'mangler') return rute.fulfill({ status: 404, body: '' });
    return rute.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(s.data[nokkel]) });
  });
  return s;
}

/** Opens the front page with these data at this time. */
export async function vis(page: Page, vakt: Vakt, data: Datasett, na: string, sti = './'): Promise<Server> {
  const s = await server(page, vakt, data);
  await page.clock.install({ time: new Date(na) });
  await page.goto(sti);
  await expect(page.locator('.forside')).toBeVisible();
  return s;
}

export const velgDag = async (page: Page, dager: string[], dato: string): Promise<void> => {
  await page.locator('.dagvelger button').nth(dager.indexOf(dato)).click();
  await expect(page.locator('.dagvelger button').nth(dager.indexOf(dato))).toHaveAttribute('aria-pressed', 'true');
};

export async function visBratte(page: Page): Promise<void> {
  const bryter = page.getByRole('switch');
  if (await bryter.count() && await bryter.getAttribute('aria-checked') !== 'true') await bryter.click();
}

/** Opens every card and waits until its long part is built: Varsom's texts only exist then. */
export async function apneAlle(page: Page): Promise<void> {
  await page.$$eval('article.kort details', (alle) => alle.forEach((d) => { (d as HTMLDetailsElement).open = true; }));
  await expect.poll(() => page.$$eval('article.kort details', (alle) => alle.filter((d) => !d.querySelector('.kort-inne h3')).length)).toBe(0);
}

/** SAFETY rule 1 on what is on the page now. Official texts may only be quoted exactly as in varsom.json. */
export async function ordtest(page: Page, data: Datasett | null): Promise<void> {
  const sitater = new Set<string>();
  const samle = (v: unknown): void => {
    if (typeof v === 'string') sitater.add(v.normalize('NFC').replace(/\s+/g, ' ').trim());
    else if (v && typeof v === 'object') Object.values(v).forEach(samle);
  };
  samle(data?.varsom);
  const biter = await page.evaluate(samleTekst, undefined);
  expect(biter.length).toBeGreaterThan(3);
  expect(sjekkTekster(biter, tillatt as Tillatt, sitater)).toEqual([]);
}

export interface Kort {
  id: string; navn: string; urangert: boolean; gammel: boolean;
  forst: string;               // class of the first element in the card
  fareForHode: boolean;        // the danger stands above the name
  ikke: string | null;         // why it is not ranked
  sjanse: string | null;       // the number in front
  tittel: string; fareStatus: string; rute: string; ruteTekst: string;
  vent: string | null; ventEtter: string | null; fareTekst: string;
  ned: string | null; skredproblem: boolean;
}

/** The cards in one part of the page, in screen order. */
export function kort(page: Page, del: '#lista' | 'urangert' | 'bratte'): Promise<Kort[]> {
  const velger = del === '#lista' ? '#lista > article' : `section[aria-labelledby="${del}"] > article`;
  return page.$$eval(velger, (alle) => alle.map((k) => {
    const t = (v: string, rot: Element = k) => rot.querySelector(v)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    const barn = Array.from(k.children);
    const fare = k.querySelector(':scope > .farefelt')!;
    const hode = k.querySelector(':scope > .kort-hode')!;
    return {
      id: k.id, navn: t('h2') ?? '', urangert: k.classList.contains('kort-urangert'), gammel: k.classList.contains('er-gammel'),
      forst: barn[0]?.className ?? '',
      fareForHode: barn.indexOf(fare) < barn.indexOf(hode),
      ikke: t(':scope > .kort-ikke'),
      sjanse: t('.sjanse-tall', hode),
      tittel: (t('.fm-tittel', fare) ?? '').replace(/^Snøskredfare: /, ''),
      fareStatus: fare.getAttribute('data-fare') ?? '',
      rute: fare.querySelector('.fm-rute')?.getAttribute('class') ?? '',
      ruteTekst: t('.fm-rute', fare) ?? '',
      vent: t('.vent strong', fare), ventEtter: t('.vent span', fare), fareTekst: fare.textContent?.replace(/\s+/g, ' ') ?? '',
      ned: t(':scope > p.liten'), skredproblem: k.querySelector(':scope > .skredproblem') !== null,
    };
  }));
}
export const ider = (liste: ({ id: string } | { sted: { id: string } })[]): string[] =>
  liste.map((x) => ('sted' in x ? x.sted.id : x.id));

export const overflyt = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
