// "Om Snøboms" (spec phase-3 §8.3): how the number is made, the limits, the avalanche rules, 112 and every credit, at #om and
// without any data. The sentences that must be there are written out here, not read from the texts.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { FAST } from '../../scripts/lib/forventet.ts';
import { expect, kunMobil, les, ordtest, overflyt, server, test, vis, type Sett } from './hjelp.ts';

const NA = '2026-12-31T16:00:00Z';
const SPRAK = ['nb', 'en'] as const;
const NAVN = { nb: 'Om Snøboms', en: 'About Snøboms' };
const MA_STA = {
  nb: [
    'Ved ulykke, ring 112.', 'Det sier ingenting om skredfare.', '«Ikke vurdert» betyr ikke lav fare.', 'Faregrad 4–5: ingen steder rangeres.',
    'Vi lager ingen egen faregrad.', 'Bratte linjer rangeres aldri på en tendens.', 'mer enn 30 timer', 'Vi beskriver ingen ruter.', 'Vi viser aldri mer enn 95 %.',
    // Credits: the ones whose wording a licence fixes, and the rest by name.
    '«Varsler fra Snøskredvarslingen i Norge og www.varsom.no»', '© Kartverket', '© OpenStreetMap contributors',
    'produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved',
    'har ikke noe ansvar for bruk av Copernicus WorldDEM-30', 'Statens vegvesen',
  ],
  en: [
    'In an accident, call 112.', 'It says nothing about avalanche danger.', '“Not assessed” does not mean low danger.', 'Danger level 4–5: no place is ranked.',
    'We never make a danger level of our own.', 'Steep lines are never ranked on a tendency.', 'more than 30 hours old', 'We don’t describe routes.', 'We never show more than 95%.',
    '“Varsler fra Snøskredvarslingen i Norge og www.varsom.no”', '© Kartverket', '© OpenStreetMap contributors',
    'produced using Copernicus WorldDEM-30 © DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018 provided under COPERNICUS by the European Union and ESA; all rights reserved',
    'do not incur any liability for any use of the Copernicus WorldDEM-30', 'Norwegian Public Roads Administration',
  ],
};
// Every source in CREDITS.md, by the name it goes under in either language.
const KILDENAVN = ['NVE', 'MET Norway', 'ECMWF', 'varsom.no', 'regobs.no', 'Kartverket', 'Copernicus', 'OpenStreetMap', 'OSRM', 'Overpass',
  'Valhalla', 'NIBIO', 'Länsstyrelsen', 'Naturvårdsverket', 'ESA WorldCover', 'Wikidata', 'Archivo'];

async function alltid(page: Page, data: Sett, sprak: 'nb' | 'en'): Promise<void> {
  const side = page.locator('.tekstside');
  await expect(side.locator('#side-navn')).toHaveText(NAVN[sprak]);
  await expect(side.locator('#side-navn')).toBeFocused();
  await expect(page).toHaveTitle(`${NAVN[sprak]} · Snøboms`);
  await expect(page.locator('.forside')).toBeHidden();
  for (const tekst of MA_STA[sprak]) await expect(side).toContainText(tekst);
  for (const navn of KILDENAVN) await expect(side.locator('.om-kilder')).toContainText(navn);
  if (sprak === 'nb') await expect(page.locator('footer [data-tekst="sikkerhet.fast"]')).toHaveText(FAST);
  else await expect(page.locator('footer [data-tekst="sikkerhet.fast"]')).toBeVisible();
  await expect(side.locator('a[href="https://www.varsom.no/"]').first()).toBeVisible();
  await ordtest(page, data);
}

for (const sprak of SPRAK) {
  test(`a link of its own: the rules, 112 and every credit (${sprak})`, async ({ page, vakt }) => {
    const d = les('normal');
    await server(page, vakt, d);
    await page.clock.install({ time: new Date(NA) });
    await page.goto(`./${sprak === 'en' ? '?lang=en' : ''}#om`);
    await page.waitForLoadState('networkidle');
    await alltid(page, d, sprak);
    // Every link says where it goes, and every one is https.
    const lenker = await page.$$eval('.om-kilder a', (alle) => alle.map((a) => a.getAttribute('href') ?? ''));
    expect(lenker.length).toBeGreaterThanOrEqual(15);
    for (const l of lenker) expect(l).toMatch(/^https:\/\//);
  });

  test(`320 px, also with 200 % text: nothing sticks out (${sprak})`, async ({ page, vakt }, info) => {
    kunMobil(info);
    await page.setViewportSize({ width: 320, height: 640 });
    await vis(page, vakt, les('normal'), NA, `./${sprak === 'en' ? '?lang=en' : ''}`);
    await page.locator('footer .om-lenke a').click();
    await expect(page.locator('.tekstside .om')).toBeVisible();
    for (const storrelse of ['100%', '200%']) {
      await page.addStyleTag({ content: `html{font-size:${storrelse}}` });
      const ute = await page.evaluate(() => Array.from(document.querySelectorAll('.tekstside *, footer *'))
        .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5)
        .slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${e.getAttribute('class')} in .${e.parentElement?.getAttribute('class')}`));
      expect(await overflyt(page), `${storrelse}: ${ute.join(', ')}`).toBeLessThanOrEqual(0);
      expect(ute, storrelse).toEqual([]);
    }
  });

  for (const tema of ['light', 'dark'] as const) {
    test(`no serious accessibility problems, ${tema}, ${sprak}`, async ({ page, vakt }) => {
      await page.emulateMedia({ colorScheme: tema });
      await vis(page, vakt, les('normal'), NA, `./${sprak === 'en' ? '?lang=en' : ''}`);
      await page.locator('footer .om-lenke a').click();
      await expect(page.locator('.tekstside .om')).toBeVisible();
      const { violations } = await new AxeBuilder({ page }).analyze();
      expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id}: ${v.help} (${v.nodes[0]?.target.join(' ')})`)).toEqual([]);
    });
  }
}

test('both links open it, and back returns to the front page', async ({ page, vakt }) => {
  const d = les('normal');
  await vis(page, vakt, d, NA);
  for (const [velger, lukk] of [
    ['.forside .om-lenke a', () => page.locator('.side-tilbake').click()],
    ['footer .om-lenke a', () => page.goBack()],
  ] as const) {
    await page.locator(velger).click();
    await expect(page).toHaveURL(/#om$/);
    await alltid(page, d, 'nb');
    await lukk();
    await expect(page.locator('.tekstside')).toHaveCount(0);
    await expect(page.locator('.forside')).toBeVisible();
    await expect(page).not.toHaveURL(/#/);
    await expect(page).toHaveTitle('Snøboms · Hvor er snøen god?');
    // The reader is put back on what they used to get there.
    await expect(page.locator(velger)).toBeFocused();
  }
});

test('with no data at all: 112 and the way to the warning are there, and back says what is wrong', async ({ page, vakt }, info) => {
  kunMobil(info);
  vakt.tillat.push(/Failed to load resource|Could not connect|internet|network|access control|Load failed|Failed to fetch/i);
  const s = await server(page, vakt, les('normal'));
  s.svikt = 'nett';
  await page.clock.install({ time: new Date(NA) });
  await page.goto('./#om');
  await expect(page.locator('.tekstside .om')).toBeVisible();
  await expect(page.locator('.tekstside .om-nod')).toHaveText('Ved ulykke, ring 112.');
  await expect(page.locator('footer [data-tekst="sikkerhet.fast"]')).toHaveText(FAST);
  await page.waitForLoadState('networkidle');
  await page.locator('.side-tilbake').click();
  await expect(page.locator('.tekstside')).toHaveCount(0);
  await expect(page.locator('#app h1, #app [role="alert"], #app [role="status"]').first()).toBeVisible();
  await expect(page.locator('footer .om-lenke a')).toBeVisible();
});

test('the link preview image the page names is in the build, 1200 × 630', async ({ page, vakt }, info) => {
  kunMobil(info);
  await vis(page, vakt, les('normal'), NA);
  const navngitt = await page.locator('meta[property="og:image"]').getAttribute('content');
  expect(navngitt).toBe('https://mathiasukkelberg.github.io/snoboms/og.png');
  const svar = await page.request.get('./og.png');
  expect(svar.status()).toBe(200);
  const b = await svar.body();
  expect([b.subarray(1, 4).toString(), b.readUInt32BE(16), b.readUInt32BE(20)]).toEqual(['PNG', 1200, 630]);
});
