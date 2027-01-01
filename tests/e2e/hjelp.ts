// Shared by the browser tests. The real publish build in dist/ is served; data files are answered from fixtures with
// page.route (test data can never be built into dist/), and the clock is fixed. Every test also fails if the page asks
// another host for anything, asks for a data file the contract doesn't have, or logs an error.
import { test as base, expect, type Page, type TestInfo } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Datasett, MetaData } from '../../scripts/lib/forventet.ts';
import { navneunntak, samleTekst, sjekkTekster, type Tillatt } from '../../scripts/lib/ord.ts';
import tillatt from '../../scripts/ord-tillatt.json' with { type: 'json' };

export { expect };

export const URL_ROT = 'http://localhost:5189/';
const FIXTURER = fileURLToPath(new URL('../fixtures/web/', import.meta.url));

export interface Vakt { fremmede: string[]; ukjente: string[]; konsoll: string[]; tillat: RegExp[]; verter: string[] }

export const test = base.extend<{ vakt: Vakt }>({
  vakt: [async ({ page }, use) => {
    const v: Vakt = { fremmede: [], ukjente: [], konsoll: [], tillat: [], verter: [] };
    page.context().on('request', (r) => {
      if (!r.url().startsWith(URL_ROT) && !r.url().startsWith('data:') && !r.url().startsWith('blob:') &&
        !v.verter.includes(new URL(r.url()).hostname)) v.fremmede.push(r.url());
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

/** The terrain scan the server answers with. Bytes of day number `i` in the forecast's `dager`. */
export interface Skann { versjon: string; antall: number; hentet?: string; kjort?: string; dag: (i: number) => Uint8Array }
export interface CellerMetaFil { kjort: string; hentet: string; versjon: string; antall: number; dager: string[] }

/** The recorded scan: 400 cells round Oppdal. */
export function skannet(): Skann {
  const m = lesFil<CellerMetaFil>('normal/celler.json');
  return { versjon: m.versjon, antall: m.antall, dag: (i) => readFileSync(`${FIXTURER}normal/celler/${m.dager[i % m.dager.length]}.bin`) };
}
/** The same cells, all with one chance and no reasons. */
export function ensartet(sjanse: number): Skann {
  const s = skannet();
  return { ...s, dag: () => new Uint8Array(2 * s.antall).fill(sjanse, 0, s.antall) };
}

export interface Server { data: Datasett; svikt: null | 'nett' | '500' | 'soppel' | 'mangler'; kall: string[]; skann: Skann | null }

/** Answers /snoboms/data/* from `data` and `skann`. Change `server.data`, `.skann` or `.svikt` between loads. */
export async function server(page: Page, vakt: Vakt, data: Datasett): Promise<Server> {
  const s: Server = { data, svikt: null, kall: [], skann: skannet() };
  // The recorded cells have their own small index; dist/ only holds the full one.
  const indeks = `celler-index.${s.skann!.versjon}.bin`;
  await page.route(`**/snoboms/terreng/${indeks}`, (rute) =>
    rute.fulfill({ status: 200, contentType: 'application/octet-stream', body: readFileSync(`${FIXTURER}normal/${indeks}`) }));
  await page.route('**/snoboms/data/**', async (rute) => {
    const navn = new URL(rute.request().url()).pathname.replace('/snoboms/data/', '');
    s.kall.push(navn);
    const nokkel = /^(meta|steder|prognose|varsom|treff)\.json$/.exec(navn)?.[1] as keyof Datasett | undefined;
    const celledag = /^celler\/(\d{4}-\d{2}-\d{2})\.bin$/.exec(navn)?.[1];
    if (!nokkel && !celledag && navn !== 'celler.json' && navn !== 'obs.json') {
      vakt.ukjente.push(navn);
      return rute.fulfill({ status: 404, body: '' });
    }
    if (s.svikt === 'nett') return rute.abort('internetdisconnected');
    if (s.svikt === '500') return rute.fulfill({ status: 500, body: 'feil' });
    if (s.svikt === 'soppel') return rute.fulfill({ status: 200, contentType: 'application/json', body: '<html>ikke JSON' });
    if (s.svikt === 'mangler') return rute.fulfill({ status: 404, body: '' });
    const json = (verdi: unknown) => rute.fulfill({ status: 200, contentType: 'application/json; charset=utf-8', body: JSON.stringify(verdi) });
    if (nokkel) return json(s.data[nokkel]);
    const { kjort, kilder } = s.data.meta;
    if (navn === 'obs.json') return json({ ...lesFil<object>('normal/obs.json'), kjort });
    const { skann } = s;
    const dager = s.data.prognose.dager;
    if (!skann || (celledag && !dager.includes(celledag))) return rute.fulfill({ status: 404, body: '' });
    if (celledag) return rute.fulfill({ status: 200, contentType: 'application/octet-stream', body: Buffer.from(skann.dag(dager.indexOf(celledag))) });
    // Same run and NVE time as the rest, unless a test says otherwise: moved or aged data stay one set.
    return json({
      kjort: skann.kjort ?? kjort, hentet: skann.hentet ?? kilder.find((k) => k.id === 'nve-gts')?.hentet ?? kjort,
      versjon: skann.versjon, antall: skann.antall, dager,
    });
  });
  return s;
}

/** Coloured pixels of the map itself: markers, badges and buttons are hidden, the hillshade is grey. */
export const farget = async (side: Page): Promise<number> => (await fargede(side)).antall;
/** How many, and where some of them are, in CSS pixels of the map. */
export async function fargede(side: Page): Promise<{ antall: number; punkter: { x: number; y: number }[] }> {
  const png = await side.locator('.kart-flate').screenshot({
    scale: 'css',
    style: '.maplibregl-marker, .maplibregl-control-container, .kart-stripe { visibility: hidden !important }',
  });
  return side.evaluate(async (b64) => {
    const bilde = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
    const lerret = new OffscreenCanvas(bilde.width, bilde.height).getContext('2d')!;
    lerret.drawImage(bilde, 0, 0);
    const d = lerret.getImageData(0, 0, bilde.width, bilde.height).data;
    const alle: { x: number; y: number }[] = [];
    for (let i = 0; i < d.length; i += 4) {
      if (Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!) <= 50) continue;
      alle.push({ x: (i / 4) % bilde.width, y: Math.floor(i / 4 / bilde.width) });
    }
    const steg = Math.max(1, Math.floor(alle.length / 12));
    return { antall: alle.length, punkter: alle.filter((_, n) => n % steg === Math.floor(steg / 2)) };
  }, png.toString('base64'));
}

/** Opens the front page with these data at this time. */
export async function vis(page: Page, vakt: Vakt, data: Datasett, na: string, sti = './'): Promise<Server> {
  const s = await server(page, vakt, data);
  await page.clock.install({ time: new Date(na) });
  await page.goto(sti);
  await expect(page.locator('.forside')).toBeVisible();
  // Let the map finish loading where it is shown beside the list: WebKit logs an error for a worker cut off by a reload.
  await page.waitForLoadState('networkidle');
  return s;
}

export const velgDag = async (page: Page, dager: string[], dato: string): Promise<void> => {
  await page.locator('.dagvelger button').nth(dager.indexOf(dato)).click();
  await expect(page.locator('.dagvelger button').nth(dager.indexOf(dato))).toHaveAttribute('aria-pressed', 'true');
};

export async function visBratte(page: Page): Promise<void> {
  const bryter = page.getByRole('switch', { name: /^Vis bratte turer/ });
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
  expect(sjekkTekster(biter, tillatt as Tillatt, sitater, navneunntak(data?.steder ?? []))).toEqual([]);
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
