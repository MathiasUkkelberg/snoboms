// A shared link opens the same view (spec criterion 13), and a tampered one opens something harmless: every parameter, one
// at a time, with values no page ever wrote.
import type { Page } from '@playwright/test';
import { FAST } from '../../scripts/lib/forventet.ts';
import { expect, kunMobil, les, ordtest, test, vis } from './hjelp.ts';

const NA = '2026-12-31T16:00:00Z';

/** What the front page shows, as data: the pressed buttons, the sentence and the cards. */
const visningen = (side: Page) => side.evaluate(() => {
  const trykket = (v: string) => Array.from(document.querySelectorAll(`.forside ${v} [aria-pressed="true"]`), (e) => e.textContent);
  return {
    dag: trykket('.dagvelger'), modus: trykket('.modus'), filtre: trykket('.filtre'), vis: trykket('.visvelger'),
    h1: document.querySelector('.forside h1')?.textContent, kort: Array.from(document.querySelectorAll('.forside article.kort'), (e) => e.id),
    sprak: document.documentElement.lang,
  };
});

test('the address gives the same view to somebody else', async ({ page, vakt, browser }, info) => {
  kunMobil(info);
  const d = les('normal');
  await vis(page, vakt, d, NA);
  await page.locator('.forside .dagvelger button:not(.dv-helg)').nth(2).click();
  await page.locator('.forside .modus button', { hasText: 'Blåtur' }).click();
  await page.locator('.forside .filtre fieldset').nth(0).getByRole('button', { name: '5 t' }).click();
  await page.locator('.forside .filtre fieldset').nth(1).getByRole('button', { name: 'Topptur' }).click();
  await page.getByRole('button', { name: 'Kart', exact: true }).click();
  await expect(page.locator('.kart')).toBeVisible();
  const url = page.url();
  for (const p of ['dag=2027-01-02', 'modus=blatur', 'kjoretid=5', 'type=tur', 'vis=kart']) expect(url).toContain(p);
  await page.getByRole('button', { name: 'Liste', exact: true }).click();
  const her = await visningen(page);
  // What was pressed is what is shown: two views that both ignored a choice would match each other.
  expect(her.modus).toEqual(['Blåtur']);
  expect(her.filtre).toEqual(['5 t', 'Topptur']);
  expect(her.dag.join()).toMatch(/2/);
  expect(her.dag).toHaveLength(1);
  const nettadresse = url.replace(/[?&]vis=kart/, '');
  // Somebody else: nothing remembered.
  const kontekst = await browser.newContext({ locale: 'nb-NO', timezoneId: 'Europe/Oslo', viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const annen = await kontekst.newPage();
  await vis(annen, vakt, d, NA, nettadresse);
  expect(await visningen(annen)).toEqual(her);
  // With a place: the same page, on the same day.
  const sted = d.steder.find((x) => x.type === 'tur')!;
  await annen.goto(`${nettadresse}#${sted.id}`);
  await expect(annen.locator('#side-navn')).toHaveText(sted.navn);
  await expect(annen.locator('.stedet .dagvelger [aria-pressed="true"] .dv-tall')).toHaveText('2');
  await kontekst.close();
});

const VERDIER = [
  '', ' ', '0', '-1', '99', '5.0', '05', '1e9', 'null', 'undefined', 'NaN', '__proto__', 'constructor', 'toString',
  'bratt', 'TUR', 'Pudder', 'helg ', 'HELG', '2027-13-45', 'æøå ÆØÅ', '%', '%E0%A4%A', '<img src=x onerror=alert(1)>',
  '"><script>alert(1)</script>', "javascript:alert(1)", 'a'.repeat(2000),
];
const PARAMETRE = ['dag', 'vis', 'modus', 'kjoretid', 'type', 'lang'];

for (const navn of PARAMETRE) {
  test(`a tampered ${navn} in the address`, async ({ page, vakt }, info) => {
    kunMobil(info);
    test.setTimeout(150_000);
    const d = les('normal');
    let dialoger = 0;
    page.on('dialog', (x) => { dialoger++; void x.dismiss(); });
    await vis(page, vakt, d, NA);
    const normal = await visningen(page);
    for (const verdi of VERDIER) {
      const sti = `./?${navn}=${verdi.startsWith('%') ? verdi : encodeURIComponent(verdi)}`;
      await page.evaluate(() => localStorage.clear());
      await page.goto(sti);
      await expect(page.locator('.forside'), sti).toBeVisible();
      // The map has its own worker: let it finish before the next load.
      await page.waitForLoadState('networkidle');
      expect(await visningen(page), sti).toEqual(normal);
      await expect(page.locator('footer [data-tekst="sikkerhet.fast"]'), sti).toHaveText(FAST);
      await expect(page.locator('img[src="x"], a[href^="javascript:"]'), sti).toHaveCount(0);
    }
    expect(dialoger).toBe(0);
    await ordtest(page, d);
  });
}

test('tampered and remembered: a bad value in storage or in the hash does nothing', async ({ page, vakt }, info) => {
  kunMobil(info);
  test.setTimeout(90_000);
  const d = les('normal');
  await vis(page, vakt, d, NA);
  const normal = await visningen(page);
  for (const lagret of ['modus=<script>', 'modus=__proto__&kjoretid=99&type=bratt', '%%%', 'dag=1999-01-01', 'x'.repeat(5000)]) {
    await page.evaluate((v) => localStorage.setItem('snoboms.valg', v), lagret);
    await page.goto('./');
    await expect(page.locator('.forside'), lagret).toBeVisible();
    await page.waitForLoadState('networkidle');
    const naa = await visningen(page);
    expect(naa, lagret).toEqual(normal);
  }
  for (const hash of ['#finnes-ikke', '#%', '#%E0%A4%A', '#%22%3E%3Cimg%20src=x%3E', '#__proto__', '#constructor', '#æøå']) {
    await page.evaluate(() => localStorage.clear());
    await page.goto(`./${hash}`);
    await expect(page.locator('.forside'), hash).toBeVisible();
    await expect(page.locator('.stedet'), hash).toHaveCount(0);
    await page.waitForLoadState('networkidle');
  }
});
