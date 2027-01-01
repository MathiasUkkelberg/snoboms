// The place page (spec WP15): the order of its parts, how it opens and closes, and what it fetches only when asked.
import { FAST, merkeTittel } from '../../scripts/lib/forventet.ts';
import { apneSide, expect, kunMobil, les, lesSide, ordtest, test, velgDag, vis, visBratte } from './hjelp.ts';

const NA = '2026-12-31T16:00:00Z';

test('opens from a card, in the order danger, chance, profile, weather, reports, drive, links, rule 10', async ({ page, vakt }) => {
  const d = les('normal');
  const s = await vis(page, vakt, d, NA);
  const id = await page.locator('#lista article.kort').first().getAttribute('id');
  const sted = d.steder.find((x) => x.id === id)!;
  expect(s.kall.filter((n) => n.startsWith('profil/'))).toEqual([]);
  await page.locator(`article[id="${id}"] a.kort-mer`).click();
  await expect(page).toHaveURL(new RegExp(`#${id}$`));
  await expect(page.locator('#side-navn')).toHaveText(sted.navn);
  await expect(page.locator('#side-navn')).toBeFocused();
  await expect(page.locator('.forside')).toBeHidden();
  await expect(page.locator('.stedet .profil-full')).toBeVisible();
  await expect(page.locator('.stedet .obs')).toBeVisible();
  expect(s.kall.filter((n) => n.startsWith('profil/'))).toEqual([`profil/${id}.json`]);
  const deler = await page.$eval('.stedet article.side', (a) => Array.from(a.children, (x) => x.getAttribute('class') ?? x.tagName.toLowerCase()));
  const rekke = ['side-fare', 'side-sjanse', 'side-vaer', 'obs', 'reise', 'side-lenker', 'fast-linje'];
  expect(deler.filter((c) => rekke.includes(c))).toEqual(rekke.filter((c) => deler.includes(c)));
  for (const del of rekke.filter((c) => c !== 'side-vaer')) expect(deler, del).toContain(del);
  await expect(page.locator('.stedet .profil-full')).toContainText('Tegnet av modellen, ikke gravd.');
  await expect(page.locator('.stedet article.side > [data-tekst="sikkerhet.fast"]')).toHaveText(FAST);
  await ordtest(page, d);
});

test('the back button and "Tilbake" close it, and the reader is where they were', async ({ page, vakt, browserName }) => {
  const d = les('normal');
  await vis(page, vakt, d, NA);
  const lenke = page.locator('#lista article.kort a.kort-mer').nth(3);
  await lenke.scrollIntoViewIfNeeded();
  const y = await page.evaluate(() => scrollY);
  for (const lukk of [() => page.goBack(), () => page.locator('.side-tilbake').click()]) {
    await lenke.click();
    await expect(page.locator('#side-navn')).toBeVisible();
    await lukk();
    await expect(page.locator('.stedet')).toHaveCount(0);
    await expect(lenke).toBeInViewport();
    // Safari does not focus a link on click, so there is nothing to give the focus back to by keyboard.
    if (browserName === 'chromium') await expect(lenke).toBeFocused();
    expect(Math.abs(await page.evaluate(() => scrollY) - y)).toBeLessThanOrEqual(60);
    await expect(page).not.toHaveURL(/#/);
  }
});

test('a link of its own closes to the front page, and the choices stand', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  const sted = d.steder.find((x) => x.type === 'tur')!;
  await vis(page, vakt, d, NA, './?dag=2027-01-02#nothing');
  await expect(page.locator('.stedet')).toHaveCount(0);
  await page.goto(`./?dag=2027-01-02#${sted.id}`);
  await expect(page.locator('#side-navn')).toHaveText(sted.navn);
  expect((await lesSide(page)).dag).toBe('2');
  await page.locator('.stedet .dagvelger button').nth(3).click();
  await page.locator('.side-tilbake').click();
  await expect(page.locator('.forside')).toBeVisible();
  await expect(page).toHaveURL(/dag=2027-01-03/);
  await expect(page).not.toHaveURL(/#/);
});

test('a steep line from a link opens with its danger first, and stays off in the list', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  const bratt = d.steder.find((x) => x.type === 'bratt')!;
  await vis(page, vakt, d, NA);
  await apneSide(page, bratt);
  const side = await lesSide(page);
  expect(side.fareForSjanse).toBe(true);
  expect(side.forFaren).toEqual([]);
  // Beyond the published warnings a steep line has no number.
  await page.locator('.stedet .dagvelger button').nth(5).click();
  expect((await lesSide(page)).sjanse).toBeNull();
  await page.locator('.side-tilbake').click();
  await expect(page.getByRole('switch', { name: /^Vis bratte turer/ })).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator(`#lista article[id="${bratt.id}"]`)).toHaveCount(0);
  await visBratte(page);
  await expect(page.locator(`article[id="${bratt.id}"]`)).toBeVisible();
});

test('the best day is the one in the data, with its danger, and "Vis" goes there', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  const sted = d.steder.find((x) => x.type === 'tur')!;
  const dato = d.prognose.dager[1]!;
  Object.assign(d.prognose.steder[sted.id]!, { besteDag: dato });
  const dag = d.prognose.steder[sted.id]!.dager[1]!;
  expect(dag.fare.status).toBe('varslet');
  await vis(page, vakt, d, NA);
  await velgDag(page, d.prognose.dager, d.prognose.dager[4]!);
  await apneSide(page, sted);
  const beste = page.locator('.stedet .beste');
  await expect(beste.locator('.beste-dag')).toHaveText('I morgen peker seg ut');
  await expect(beste.locator('.sjanse-tall')).toHaveText(`${dag.sjanse}%`);
  await expect(beste.locator('.farefelt .fm-tittel')).toContainText(merkeTittel(dag.fare, dag.vent));
  await beste.getByRole('button', { name: 'Vis i morgen' }).click();
  expect((await lesSide(page)).dag).toBe('1');
  // Null: said in words.
  Object.assign(d.prognose.steder[sted.id]!, { besteDag: null });
  await page.reload();
  await expect(page.locator('.stedet .beste')).toContainText('Ingen dag peker seg ut');
});

test('a profile that cannot be had leaves the rest of the page', async ({ page, vakt }, info) => {
  kunMobil(info);
  vakt.tillat.push(/Failed to load resource/);
  const d = les('normal');
  const sted = d.steder.find((x) => x.type === 'tur')!;
  await vis(page, vakt, d, NA);
  await page.route('**/snoboms/data/profil/**', (r) => r.fulfill({ status: 500, body: 'x' }));
  await apneSide(page, sted);
  await expect(page.locator('.stedet .profil-melding')).toHaveText('Vi har ikke snøprofilen for dette stedet.');
  await expect(page.locator('.stedet .side-fare .farefelt')).toBeVisible();
  await expect(page.locator('.stedet article.side > [data-tekst="sikkerhet.fast"]')).toHaveText(FAST);
});
