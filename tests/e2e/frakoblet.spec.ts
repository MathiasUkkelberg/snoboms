// A phone with no coverage (spec criterion 14, SAFETY rule 6 without a network). The one spec with the service worker on,
// against a server of its own: WebKit with a worker never shows page.route the requests, and "offline" here means that the
// server is gone.
import type { Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { tjener, type Tjener } from '../../scripts/lib/tjener.ts';
import { expect, ider, kort, kunMobil, les, lesFil, ordtest, test, type Sett } from './hjelp.ts';

const DIST = fileURLToPath(new URL('../../dist', import.meta.url));
const NA = '2026-12-31T16:00:00Z';                 // the `normal` set was fetched at 15:45Z
const GAMMELT = /^Gamle data, sist hentet .+ kl\. \d\d:\d\d\./;

test.use({ serviceWorkers: 'allow' });

function filer(d: Sett): Record<string, unknown> {
  return {
    'meta.json': d.meta, 'steder.json': d.steder, 'prognose.json': d.prognose, 'varsom.json': d.varsom, 'treff.json': d.treff,
    'omrader.json': d.omrader, 'obs.json': { ...lesFil<object>('normal/obs.json'), kjort: d.meta.kjort },
    ...Object.fromEntries(Object.entries(d.profiler!).map(([id, p]) => [`profil/${id}.json`, p])),
  };
}
const lagret = (side: Page) => side.evaluate(async () => {
  const ut: string[] = [];
  for (const navn of await caches.keys()) {
    for (const k of await (await caches.open(navn)).keys()) ut.push(`${navn} ${new URL(k.url).pathname}`);
  }
  return ut.sort();
});
const melding = (side: Page) => side.locator('.forside .melding:not(.kart .melding)');

/** The page online once, with one place page visited, and everything it should keep on the device. */
async function besok(side: Page, t: Tjener, d: Sett, id: string): Promise<void> {
  await side.clock.install({ time: new Date(NA) });
  await side.goto(t.url);
  await expect(side.locator('.forside')).toBeVisible();
  await expect(melding(side)).toHaveCount(0);
  await expect(side.locator('.neste .omrade').first()).toBeVisible();
  await side.evaluate((h) => { location.hash = h; }, id);
  await expect(side.locator('.stedet .profil-full')).toBeVisible();
  await expect.poll(() => lagret(side)).toEqual(expect.arrayContaining([
    'snoboms-skall /snoboms/', 'snoboms-data /snoboms/lagret/sett', 'snoboms-data /snoboms/lagret/omrader.json',
    `snoboms-data /snoboms/lagret/profil/${id}.json`, 'snoboms-data /snoboms/lagret/obs.json',
  ]));
  await side.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await side.locator('.side-tilbake').click();
  // No data file is ever the worker's to keep: those are the app's, with their age.
  expect((await lagret(side)).filter((x) => /\/data\/|\/terreng\//.test(x))).toEqual([]);
}

test('without a network: the last data with their age, and they grow old like any other', async ({ page, vakt }, info) => {
  kunMobil(info);
  test.setTimeout(60_000);
  vakt.verter.push('127.0.0.1');
  vakt.tillat.push(/Failed to load resource|Could not connect|network|access control|Load failed|Failed to fetch/i);
  const d = les('normal');
  const sted = d.steder.find((x) => x.type === 'tur')!;
  const annet = d.steder.filter((x) => x.type === 'tur')[1]!;
  let t = await tjener(DIST, filer(d));
  const port = Number(new URL(t.url).port);
  try {
    await besok(page, t, d, sted.id);
    const foer = ider(await kort(page, '#lista'));
    await t.lukk();

    await page.reload();
    await expect(page.locator('.forside')).toBeVisible();
    await expect(melding(page), 'a saved copy is called old whatever its age').toContainText(GAMMELT);
    expect(ider(await kort(page, '#lista'))).toEqual(foer);
    await expect(page.locator('.neste .omrade').first()).toBeVisible();
    await ordtest(page, d);
    await page.evaluate((h) => { location.hash = h; }, sted.id);
    await expect(page.locator('.stedet .melding')).toContainText(GAMMELT);
    await expect(page.locator('.stedet .profil-full')).toBeVisible();
    await page.locator('.side-tilbake').click();
    // A page never visited: the danger and the numbers are in the set, the profile is not.
    await page.evaluate((h) => { location.hash = h; }, annet.id);
    await expect(page.locator('.stedet .side-fare .farefelt')).toBeVisible();
    await expect(page.locator('.stedet .profil-melding')).toHaveText('Vi har ikke snøprofilen for dette stedet.');
    await page.locator('.side-tilbake').click();

    await page.clock.setSystemTime(new Date('2027-01-01T04:45:00Z'));          // 13 h after the fetch
    await page.reload();
    await expect(melding(page)).toContainText(GAMMELT);
    await expect(page.locator('.forside .svar .fm-linje.fm-gammel')).toContainText('Kan være utdatert.');
    await ordtest(page, d);

    await page.clock.setSystemTime(new Date('2027-01-01T22:45:00Z'));          // 31 h
    await page.reload();
    await expect(page.locator('.forside h1')).toHaveText('Dataene er for gamle. Vi peker ikke ut noe sted.');
    await expect(page.locator('.forside .svar .sjanse')).toHaveCount(0);
    for (const tall of await page.locator('.forside article.kort .sjanse').allInnerTexts()) expect(tall).toContain('Gammelt tall');
    await expect(page.locator('.neste')).toContainText('Dataene er for gamle til å si noe om dagene framover.');
    await ordtest(page, d);
    await page.evaluate((h) => { location.hash = h; }, sted.id);
    await expect(page.locator('.stedet article.side')).toHaveClass(/er-gammel/);
    await expect(page.locator('.stedet .beste .sjanse')).toHaveCount(0);
    await page.locator('.side-tilbake').click();

    // The network is back with a newer run: it wins over the saved one.
    const ny = structuredClone(d);
    const kjort = '2027-01-01T22:00:00Z';
    ny.meta = { ...ny.meta, kjort, kilder: ny.meta.kilder.map((k) => ({ ...k, hentet: kjort })) };
    ny.prognose.kjort = ny.varsom.kjort = ny.omrader!.kjort = kjort;
    ny.varsom.regioner.forEach((r) => { r.hentet = kjort; });
    ny.steder.find((x) => x.id === foer[0])!.navn = 'Nytt navn fra ny kjøring';
    t = await tjener(DIST, filer(ny), { port });
    await page.reload();
    await expect(page.locator(`article[id="${foer[0]}"] h2`)).toHaveText('Nytt navn fra ny kjøring');
    await expect(melding(page)).toHaveCount(0);
  } finally {
    await t.lukk();
  }
});

test('without a network and without a saved set: an explanation, no numbers', async ({ page, vakt }, info) => {
  kunMobil(info);
  vakt.verter.push('127.0.0.1');
  vakt.tillat.push(/Failed to load resource|Could not connect|network|access control|Load failed|Failed to fetch/i);
  const d = les('normal');
  const t = await tjener(DIST, filer(d));
  await besok(page, t, d, d.steder.find((x) => x.type === 'tur')!.id);
  await t.lukk();
  await page.evaluate(() => caches.delete('snoboms-data'));
  await page.reload();
  await expect(page.getByText('Fikk ikke hentet dataene.')).toBeVisible();
  await expect(page.locator('article')).toHaveCount(0);
  await expect(page.locator('footer [data-tekst="sikkerhet.fast"]')).toBeVisible();
});

test('the version that removes itself takes the worker and what it kept', async ({ page, vakt }, info) => {
  kunMobil(info);
  vakt.verter.push('127.0.0.1');
  const d = les('normal');
  let t = await tjener(DIST, filer(d));
  const port = Number(new URL(t.url).port);
  try {
    await besok(page, t, d, d.steder.find((x) => x.type === 'tur')!.id);
    await t.lukk();
    const sw = readFileSync(`${DIST}/sw.js`, 'utf8');
    expect(sw).toContain('const FJERN = false;');
    t = await tjener(DIST, filer(d), { port, overstyr: { 'sw.js': sw.replace('const FJERN = false;', 'const FJERN = true;') } });
    // The browser asks for a newer worker on its own now and then: asked here, so the test doesn't wait a day.
    await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r?.update()).then(() => undefined));
    await expect.poll(() => lagret(page)).toEqual([]);
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.getRegistrations().then((r) => r.length))).toBe(0);
  } finally {
    await t.lukk();
  }
});
