// Phase 0 smoke + axe on the placeholder: Chromium and WebKit, three sizes, light and dark.
import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { samleTekst, sjekkTekster } from '../../scripts/lib/ord.ts';
import tillatt from '../../scripts/ord-tillatt.json' with { type: 'json' };

const FAST = 'Snøboms viser hvor snøen kan være god, ikke om det er trygt. Les varselet på varsom.no og vurder selv.';

test('placeholder says what it is and shows no snow numbers', async ({ page }) => {
  const fremmede: string[] = [];
  const konsoll: string[] = [];
  page.on('request', (r) => {
    if (!r.url().startsWith('http://localhost:5189/') && !r.url().startsWith('data:')) fremmede.push(r.url());
  });
  page.on('console', (m) => { if (m.type() === 'error') konsoll.push(m.text()); });
  page.on('pageerror', (e) => konsoll.push(e.message));

  const svar = await page.goto('./');
  expect(svar?.status()).toBe(200);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Snøboms');
  await expect(page.getByText('Under bygging', { exact: true })).toBeVisible();
  const linje = page.locator('[data-tekst="sikkerhet.fast"]');
  await expect(linje).toBeVisible();
  await expect(linje).toHaveText(FAST);
  await expect(linje.getByRole('link', { name: 'varsom.no' })).toHaveAttribute('href', 'https://www.varsom.no/');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  expect(await page.locator('body').innerText()).not.toMatch(/\d|%/);
  await expect(page.locator('html')).toHaveAttribute('lang', 'nb');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);

  expect(sjekkTekster(await page.evaluate(samleTekst, undefined), tillatt)).toEqual([]);
  expect(fremmede).toEqual([]);
  expect(konsoll).toEqual([]);
});

for (const tema of ['light', 'dark'] as const) {
  test(`no serious accessibility problems, ${tema}`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: tema });
    await page.goto('./');
    const { violations } = await new AxeBuilder({ page }).analyze();
    expect(violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
}
