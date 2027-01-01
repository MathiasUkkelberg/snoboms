// Shared by the browser tests. The real publish build in dist/ is served; data files are answered from fixtures with
// page.route (test data can never be built into dist/), and the clock is fixed. Every test also fails if the page asks
// another host for anything, asks for a data file the contract doesn't have, or logs an error.
import { test as base, expect, type Page, type TestInfo } from '@playwright/test';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Datasett, MetaData } from '../../scripts/lib/forventet.ts';
import { navneunntak, samleTekst, sjekkTekster, type Tillatt } from '../../scripts/lib/ord.ts';
import tillatt from '../../scripts/ord-tillatt.json' with { type: 'json' };

export { expect };

export const URL_ROT = 'http://localhost:5189/';
const FIXTURER = fileURLToPath(new URL('../fixtures/web/', import.meta.url));

export interface Vakt { fremmede: string[]; ukjente: string[]; konsoll: string[]; tillat: RegExp[]; verter: string[] }

export const test = base.extend<{ vakt: Vakt }>({
  vakt: [async ({ page, browserName }, use) => {
    const v: Vakt = { fremmede: [], ukjente: [], konsoll: [], tillat: [], verter: [] };
    // WebKit logs this itself when a page is left or reloaded while the app is still saving its set (lager.ts catches the
    // error, the line is printed all the same). Seen on the Linux runner.
    if (browserName === 'webkit') v.tillat.push(/^Cache API operation failed: Context is stopped$/);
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

export interface OmradeData {
  region: number; navn: string; antall: number; retning: string | null; besteDag: string | null;
  dager: { dato: string; sjanse: number | null; nysno: number | null; vind: number | null; temp: number | null; regn: boolean | null; sprik: string | null; vent: string | null }[];
}
export interface ProfilData { id: string; kjort: string; dager: { dato: string; prognose: boolean; lag: { type: string; cm: number }[] | null; spenn: number[] | null }[] }
/** A data set with the files of Phase 2b beside it: the areas and the snow profiles. A set without them serves them empty. */
export type Sett = Datasett & { omrader?: { kjort: string; omrader: OmradeData[] }; profiler?: Record<string, ProfilData> };

/** A fixture set, freshly read, so a test may change it. */
export function les(sett: string): Sett {
  const les1 = <T>(navn: string) => lesFil<T>(`${sett}/${navn}.json`);
  const ut: Sett = {
    meta: les1('meta'), steder: les1('steder'), prognose: les1('prognose'), varsom: les1('varsom'), treff: les1('treff'),
  };
  if (existsSync(`${FIXTURER}${sett}/omrader.json`)) ut.omrader = les1('omrader');
  if (existsSync(`${FIXTURER}${sett}/profil`)) {
    ut.profiler = Object.fromEntries(readdirSync(`${FIXTURER}${sett}/profil`)
      .map((f) => [f.replace(/\.json$/, ''), les1<ProfilData>(`profil/${f.replace(/\.json$/, '')}`)]));
  }
  return ut;
}
export const alderMeta = (navn: string): MetaData => lesFil<MetaData>(`sikkerhet/alder/${navn}.json`);

/** Each region's fetch time follows meta's, as it does in real output. */
export function medMeta(d: Sett, meta: MetaData): Sett {
  const hentet = meta.kilder.find((k) => k.id === 'varsom')?.hentet ?? null;
  return { ...d, meta, varsom: { ...d.varsom, regioner: d.varsom.regioner.map((r) => ({ ...r, hentet })) } };
}

/** As if every source had been asked an hour before `na`: for tests of days and dates, where age is not the point. */
export function hentetFor(d: Sett, na: string): Sett {
  const hentet = new Date(Date.parse(na) - 3_600_000).toISOString().replace('.000Z', 'Z');
  return medMeta(d, { ...d.meta, kilder: d.meta.kilder.map((k) => ({ ...k, hentet })) });
}

/** Only these places. */
export function bare(d: Sett, ...ider: string[]): Sett {
  const steder = d.steder.filter((s) => ider.includes(s.id));
  if (steder.length !== ider.length) throw new Error(`not all of ${ider.join(', ')} are in the fixtures`);
  return { ...d, steder, prognose: { ...d.prognose, steder: Object.fromEntries(ider.map((id) => [id, d.prognose.steder[id]!])) } };
}

/** The same data, moved n days: every date and time, so New Year, 29 February and clock changes can be tried. */
export function flytt(d: Sett, n: number): Sett {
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
  return gaa(d) as Sett;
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

export interface Server { data: Sett; svikt: null | 'nett' | '500' | 'soppel' | 'mangler'; kall: string[]; skann: Skann | null }

/** Answers /snoboms/data/* from `data` and `skann`. Change `server.data`, `.skann` or `.svikt` between loads. */
export async function server(page: Page, vakt: Vakt, data: Sett): Promise<Server> {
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
    const profilId = /^profil\/([^/]+)\.json$/.exec(navn)?.[1];
    const sted = profilId === undefined ? undefined : s.data.steder.find?.((x) => x.id === decodeURIComponent(profilId));
    if (!nokkel && !celledag && !sted && !['celler.json', 'obs.json', 'omrader.json'].includes(navn)) {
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
    // The same run as the rest: moved or aged data keep their areas and profiles, and a set without them has empty ones.
    if (navn === 'omrader.json') return json({ omrader: s.data.omrader?.omrader ?? [], kjort });
    if (sted) return json({ id: sted.id, dager: s.data.profiler?.[sted.id]?.dager ?? [], kjort });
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
export async function vis(page: Page, vakt: Vakt, data: Sett, na: string, sti = './'): Promise<Server> {
  const s = await server(page, vakt, data);
  await page.clock.install({ time: new Date(na) });
  await page.goto(sti);
  await expect(page.locator('.forside')).toBeVisible();
  // Let the map finish loading where it is shown beside the list: WebKit logs an error for a worker cut off by a reload.
  await page.waitForLoadState('networkidle');
  return s;
}

/** The front page's buttons for single days: "Helga" stands first when there is a weekend ahead. */
export const dagknapper = (page: Page) => page.locator('.forside .dagvelger button:not(.dv-helg)');

/** `dager`: the days the picker holds, in its order. The button must carry the date's own number. */
export const velgDag = async (page: Page, dager: string[], dato: string): Promise<void> => {
  const knapp = dagknapper(page).nth(dager.indexOf(dato));
  await expect(knapp.locator('.dv-tall')).toHaveText(String(Number(dato.slice(8))));
  await knapp.click();
  await expect(knapp).toHaveAttribute('aria-pressed', 'true');
};

export async function visBratte(page: Page): Promise<void> {
  const bryter = page.getByRole('switch', { name: /^(Vis bratte turer|Show steep lines)/ });
  if (await bryter.count() && await bryter.getAttribute('aria-checked') !== 'true') await bryter.click();
}

/** WebKit refuses more than 100 history.replaceState() in 10 s, which no reader does and a loop over every place does. */
const roligere = async (page: Page): Promise<void> => {
  if (page.context().browser()?.browserType().name() === 'webkit') await page.waitForTimeout(110);
};
/** Opens a place page the way a link does, and waits until its own files are in. */
export async function apneSide(page: Page, sted: { id: string; navn: string }): Promise<void> {
  await roligere(page);
  await page.evaluate((id) => { location.hash = id; }, sted.id);
  await expect(page.locator('#side-navn')).toHaveText(sted.navn);
  await expect(page.locator('.stedet .profil-melding[role="status"]')).toHaveCount(0);
  await expect(page.locator('.stedet .obs')).not.toContainText(/Henter observasjonene|Fetching observations/);
}
export async function lukkSide(page: Page): Promise<void> {
  await roligere(page);
  await page.locator('.side-tilbake').click();
  await expect(page.locator('.stedet')).toHaveCount(0);
  await expect(page.locator('.forside')).toBeVisible();
}
/** Every one of these place pages in turn. Fails on an empty list, so it can't pass by looking at nothing. */
export async function sider(page: Page, steder: { id: string; navn: string }[], sjekk: (sted: { id: string; navn: string }) => Promise<void>): Promise<void> {
  expect(steder.length, 'no place pages to look at').toBeGreaterThan(0);
  for (const sted of steder) {
    await apneSide(page, sted);
    await sjekk(sted);
    await lukkSide(page);
  }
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
/** The top of a place page: the danger and what stands with it. */
export function lesSide(page: Page) {
  return page.$eval('.stedet article.side', (k) => {
    const t = (v: string) => k.querySelector(v)?.textContent?.replace(/\s+/g, ' ').trim() ?? null;
    const fare = k.querySelector('.side-fare > .farefelt')!;
    const deler = Array.from(k.children).map((x) => x.className);
    return {
      navn: t('#side-navn'), dag: t('.dagvelger [aria-pressed="true"] .dv-tall'),
      tittel: (fare.querySelector('.fm-tittel')?.textContent ?? '').replace(/\s+/g, ' ').trim().replace(/^Snøskredfare: /, ''),
      fareStatus: fare.getAttribute('data-fare') ?? '',
      rute: fare.querySelector('.fm-rute')?.getAttribute('class') ?? '',
      ruteTekst: fare.querySelector('.fm-rute')?.textContent?.trim() ?? '',
      vent: fare.querySelector('.vent strong')?.textContent?.trim() ?? null,
      ventEtter: fare.querySelector('.vent span')?.textContent?.trim() ?? null,
      fareTekst: fare.textContent?.replace(/\s+/g, ' ') ?? '',
      ikke: t('.side-fare .kort-ikke'),
      sjanse: t('.side-sjanse .sjanse-tall'),
      skredproblem: k.querySelector('.side-fare .skredproblem') !== null,
      fareForSjanse: deler.indexOf('side-fare') >= 0 && deler.indexOf('side-fare') < deler.indexOf('side-sjanse'),
      // Anything of the snow that stands before the danger.
      forFaren: deler.slice(0, deler.indexOf('side-fare')).filter((c) => /side-sjanse|beste|vaer|profil/.test(c)),
      regel10: k.querySelector(':scope > [data-tekst="sikkerhet.fast"]') !== null,
    };
  });
}
export const ider = (liste: ({ id: string } | { sted: { id: string } })[]): string[] =>
  liste.map((x) => ('sted' in x ? x.sted.id : x.id));

export const overflyt = (page: Page): Promise<number> => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
