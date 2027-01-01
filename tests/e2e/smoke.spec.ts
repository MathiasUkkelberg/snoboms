// The front page at all sizes in both engines: it shows the answer, it keeps the permanent lines, it fits the screen,
// axe finds nothing serious, and without data it says so.
import AxeBuilder from '@axe-core/playwright';
import { FAST, NODLINJE, NODNUMMER, OSM_LENKE } from '../../scripts/lib/forventet.ts';
import { apneSide, expect, les, ordtest, overflyt, server, test, velgDag, vis, visBratte } from './hjelp.ts';

const NA = '2026-12-31T15:45:00Z';

test('front page shows the answer, its danger and the permanent lines', async ({ page, vakt }) => {
  const data = les('normal');
  await vis(page, vakt, data, NA);
  await expect(page.locator('header .navn')).toHaveText('Snøboms');
  await expect(page.locator('header .utprove')).toHaveText('Under utprøving');
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('section.svar .farefelt')).toBeVisible();
  const linje = page.locator('footer [data-tekst="sikkerhet.fast"]');
  await expect(linje).toHaveText(FAST);
  await expect(linje.getByRole('link', { name: 'varsom.no' })).toHaveAttribute('href', 'https://www.varsom.no/');
  await expect(page.locator(NODLINJE)).toBeVisible();
  await expect(page.locator(NODLINJE)).toHaveText(NODNUMMER);
  const osm = page.locator('footer').getByRole('link', { name: 'openstreetmap.org/copyright' });
  await expect(osm).toBeVisible();
  await expect(osm).toHaveAttribute('href', OSM_LENKE);
  await expect(page.locator('footer')).toContainText(data.varsom.kreditering);
  await expect(page.locator('footer #kilder li')).toHaveCount(4);
  await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);   // launched: search engines may list it
  await expect(page.locator('html')).toHaveAttribute('lang', 'nb');
  expect(await overflyt(page)).toBeLessThanOrEqual(0);
  await ordtest(page, data);
});

test('nothing sticks out, also with everything opened and text at 200 %', async ({ page, vakt }) => {
  const data = les('normal');
  await vis(page, vakt, data, NA);
  await visBratte(page);
  expect(await overflyt(page)).toBeLessThanOrEqual(0);
  await ordtest(page, data);
  // 200 % text on a narrow phone.
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await overflyt(page)).toBeLessThanOrEqual(0);
  await page.addStyleTag({ content: 'html{font-size:200%}' });
  const ute = await page.evaluate(() => Array.from(document.querySelectorAll('body *'))
    .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5 && !e.closest('.dagvelger, .sp, svg'))
    .slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${e.getAttribute('class')} in .${e.parentElement?.getAttribute('class')}`));
  expect(await overflyt(page), `320 px, 200 % text: ${ute.join(', ')}`).toBeLessThanOrEqual(0);
});

test('nothing sticks out on a place page, also with the warning unfolded and text at 200 %', async ({ page, vakt }) => {
  const data = les('normal');
  await vis(page, vakt, data, NA);
  await apneSide(page, data.steder.find((x) => x.type === 'tur')!);
  if (await page.locator('.side-fare summary').count()) await page.locator('.side-fare summary').click();
  expect(await overflyt(page)).toBeLessThanOrEqual(0);
  await ordtest(page, data);
  await page.addStyleTag({ content: 'html{font-size:200%}' });
  for (const [width, height] of [[375, 667], [320, 640]] as const) {
    await page.setViewportSize({ width, height });
    const ute = await page.evaluate(() => Array.from(document.querySelectorAll('.stedet *'))
      .filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5 && !e.closest('.dagvelger, .sp, svg'))
      .slice(0, 3).map((e) => `${e.tagName.toLowerCase()}.${e.getAttribute('class')} in .${e.parentElement?.getAttribute('class')}`));
    expect(await overflyt(page), `${width} px, 200 % text: ${ute.join(', ')}`).toBeLessThanOrEqual(0);
  }
});

for (const tema of ['light', 'dark'] as const) {
  test(`no serious accessibility problems, ${tema}`, async ({ page, vakt }) => {
    await page.emulateMedia({ colorScheme: tema });
    const data = les('normal');
    await vis(page, vakt, data, NA);
    await visBratte(page);
    await velgDag(page, data.prognose.dager, data.prognose.dager[2]!);
    const alvorlige = async () => {
      const { violations } = await new AxeBuilder({ page }).analyze();
      return violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id}: ${v.help} (${v.nodes[0]?.target.join(' ')})`);
    };
    expect(await alvorlige()).toEqual([]);
    await apneSide(page, data.steder.find((x) => x.type === 'tur')!);
    if (await page.locator('.side-fare summary').count()) await page.locator('.side-fare summary').click();
    expect(await alvorlige(), 'the place page').toEqual([]);
  });
}

test('without data the page says so, keeps the permanent line and shows no number', async ({ page, vakt }) => {
  vakt.tillat.push(/Failed to load resource/);
  const data = les('normal');
  const s = await server(page, vakt, data);
  s.svikt = 'mangler';
  await page.clock.install({ time: new Date(NA) });
  await page.goto('./');
  await expect(page.getByText('Fikk ikke hentet dataene.')).toBeVisible();
  await expect(page.locator('footer [data-tekst="sikkerhet.fast"]')).toHaveText(FAST);
  await expect(page.locator(NODLINJE)).toBeVisible();
  await expect(page.locator(NODLINJE)).toHaveText(NODNUMMER);
  expect(await page.locator('main').innerText()).not.toMatch(/\d|%/);
  await ordtest(page, null);
  s.svikt = null;
  await page.getByRole('button', { name: 'Last på nytt' }).click();
  await expect(page.locator('.forside')).toBeVisible();
});

test('without JavaScript the page says what it needs and where the warning is', async ({ browser }) => {
  const kontekst = await browser.newContext({ javaScriptEnabled: false });
  const side = await kontekst.newPage();
  await side.goto('http://localhost:5189/snoboms/');
  const melding = side.locator('main noscript > div');
  await expect(melding).toBeVisible();
  await expect(melding).toContainText('Snøboms trenger JavaScript');
  await expect(melding).toContainText('varsom.no');
  await expect(side.locator('main > p')).toBeHidden();
  await expect(side.locator('[data-tekst="sikkerhet.fast"]')).toHaveText(FAST);
  await expect(side.locator(NODLINJE)).toBeVisible();
  await expect(side.locator(NODLINJE)).toHaveText(NODNUMMER);
  await kontekst.close();
});
