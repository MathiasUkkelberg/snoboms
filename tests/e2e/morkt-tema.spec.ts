// Dark theme: really dark, readable, and the official danger still tells levels apart. Plus the keyboard.
import AxeBuilder from '@axe-core/playwright';
import { apneSide, dagknapper, expect, kunMobil, les, test, vis, visBratte } from './hjelp.ts';

const NA = '2026-12-31T16:00:00Z';

/** Relative brightness 0–1 of a CSS colour as the browser reports it. */
const lysstyrke = (farge: string): number => {
  const [r, g, b] = (farge.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number).map((x) => (farge.startsWith('color(') ? x : x / 255));
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
};

test('dark theme is dark, light is light', async ({ page, vakt }, info) => {
  kunMobil(info);
  await page.emulateMedia({ colorScheme: 'light' });
  await vis(page, vakt, les('normal'), NA);
  const farger = () => page.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.body).color]);
  const [lysBunn, lysTekst] = await farger();
  expect(lysstyrke(lysBunn!)).toBeGreaterThan(0.6);
  expect(lysstyrke(lysTekst!)).toBeLessThan(0.3);
  await page.emulateMedia({ colorScheme: 'dark' });
  const [morkBunn, morkTekst] = await farger();
  expect(lysstyrke(morkBunn!)).toBeLessThan(0.2);
  expect(lysstyrke(morkTekst!)).toBeGreaterThan(0.6);
});

for (const tema of ['light', 'dark'] as const) {
  test(`every level and state of the danger badge is readable, ${tema}`, async ({ page, vakt }, info) => {
    kunMobil(info);
    test.setTimeout(90_000);
    await page.emulateMedia({ colorScheme: tema });
    const d = les('sikkerhet');
    await vis(page, vakt, d, NA);
    await visBratte(page);
    const alvorlige = async () => {
      const { violations } = await new AxeBuilder({ page }).analyze();
      return violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
        .map((v) => `${v.id}: ${v.help} (${v.nodes.length}, e.g. ${v.nodes[0]?.target.join(' ')})`);
    };
    expect(await alvorlige()).toEqual([]);
    for (const sak of ['varslet-1-bratt', 'varslet-3-tur', 'varslet-4-tur', 'tendens-5-tur', 'b-region-tur', 'sverige-tur', 'mangler-tur', 'vent-mye-nysno-tur']) {
      await apneSide(page, d.steder.find((x) => x.id === sak)!);
      expect(await alvorlige(), `page of ${sak}`).toEqual([]);
      await page.locator('.side-tilbake').click();
    }
    // Unassessed is never green: its square is the neutral hatching.
    for (const flate of await page.$$eval('.fm-skravert', (alle) => alle.map((e) => `${getComputedStyle(e).backgroundImage} ${getComputedStyle(e).backgroundColor}`))) {
      for (const [, r, g, b] of flate.matchAll(/rgba?\((\d+), (\d+), (\d+)/g)) {
        expect(Number(g) > Number(r) + 40 && Number(g) > Number(b) + 40, `green in ${flate}`).toBe(false);
      }
    }
  });
}

test('the keyboard reaches the list, the days, the switch and the cards', async ({ page, vakt, browserName }, info) => {
  kunMobil(info);
  const d = les('normal');
  await vis(page, vakt, d, NA);
  // Safari only moves to links with the Option key, so tabbing is checked in Chromium.
  if (browserName === 'chromium') {
    await page.keyboard.press('Tab');
    await expect(page.locator('a.hopp')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#lista')).toBeFocused();
  }
  const dag = dagknapper(page).nth(2);
  await dag.focus();
  await page.keyboard.press('Enter');
  await expect(dag).toHaveAttribute('aria-pressed', 'true');
  const bryter = page.getByRole('switch', { name: /^Vis bratte turer/ });
  await bryter.focus();
  await page.keyboard.press('Space');
  await expect(bryter).toHaveAttribute('aria-checked', 'true');
  const mer = page.locator('article.kort a.kort-mer').first();
  await mer.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#side-navn')).toBeFocused();
  // Closing puts the focus back where it came from.
  await page.locator('.side-tilbake').focus();
  await page.keyboard.press('Enter');
  await expect(mer).toBeFocused();
});
