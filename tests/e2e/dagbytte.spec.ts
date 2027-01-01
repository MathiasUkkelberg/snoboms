// Which day is shown: the default, the picker, the URL (also tampered with), midnight, New Year, 29 February and the
// two clock changes. "Today" is the date in Oslo, never the first day in the data.
import type { Page } from '@playwright/test';
import { dagNavn, dagValg, svar, type Datasett } from '../../scripts/lib/forventet.ts';
import { dagerFra, dagknapper, expect, flytt, hentetFor, kunMobil, les, lukkSide, ordtest, test, velgDag, vis } from './hjelp.ts';

// The clock for the saved `normal` set, which was fetched at 15:45Z: after 15:00 in Norway.
const NA = '2026-12-31T16:00:00Z';
const valgtKnapp = (page: Page) => page.locator('.forside .dagvelger button[aria-pressed="true"]');
const dagTall = (dato: string) => String(Number(dato.slice(8)));

/** The picker shows exactly these days with this one chosen, and the sentence speaks of it. */
async function sjekkDag(page: Page, d: Datasett, na: Date, onske: string | null = null): Promise<void> {
  const { iDag, dager, valgt } = dagValg(d.prognose.dager, na, onske);
  await expect(page.locator('.forside .dagvelger button .dv-tall')).toHaveText(dager.map(dagTall));
  await expect(valgtKnapp(page).locator('.dv-tall')).toHaveText(dagTall(valgt));
  const s = svar(d, valgt, na);
  if (s) await expect(page.locator('h1')).toHaveText(s.tekst);
  else await expect(page.locator('h1')).toContainText(dagNavn(valgt, iDag));
  // The note on forecast days is there from tomorrow on, and only then.
  const fram = d.treff.pastander.find((p) => p.id === 'varsler-fram')?.tekst.nb;
  if (fram) await expect(page.locator('.forside > p.forbehold', { hasText: fram })).toHaveCount(valgt > iDag ? 1 : 0);
}

test('today until 15:00 in Norway, then tomorrow', async ({ browser, vakt, page }, info) => {
  kunMobil(info);
  void vakt;
  void page;
  for (const na of ['2026-12-31T13:59:00Z', '2026-12-31T14:01:00Z']) {
    const kontekst = await browser.newContext({ locale: 'nb-NO', timezoneId: 'Europe/Oslo', viewport: { width: 390, height: 844 } });
    const side = await kontekst.newPage();
    const d = hentetFor(les('normal'), na);
    await vis(side, vakt, d, na, 'http://localhost:5189/snoboms/');
    await sjekkDag(side, d, new Date(na));
    await kontekst.close();
  }
});

test('the picker changes the day, the URL and the numbers, and a shared link keeps it', async ({ page, vakt }) => {
  const d = les('normal');
  const na = new Date(NA);
  await vis(page, vakt, d, NA);
  await sjekkDag(page, d, na);
  await expect(dagknapper(page)).toHaveCount(9);
  for (const dato of [d.prognose.dager[3]!, d.prognose.dager[8]!, d.prognose.dager[1]!]) {
    await velgDag(page, d.prognose.dager, dato);
    await expect(page).toHaveURL(new RegExp(`\\?dag=${dato}`));
    await sjekkDag(page, d, na, dato);
    await expect(valgtKnapp(page)).toBeInViewport();
  }
  await page.reload();
  await expect(page.locator('.forside')).toBeVisible();
  await sjekkDag(page, d, na, d.prognose.dager[1]!);
  // What is not proven about this winter is always in view near the list, whatever the day.
  const vinter = d.treff.pastander.find((p) => p.id === 'denne-vinteren')!.tekst.nb;
  await expect(page.locator('#lista').getByText(vinter, { exact: true })).toBeVisible();
});

test('a tampered URL gives the default day and no trouble', async ({ page, vakt }, info) => {
  kunMobil(info);
  test.setTimeout(90_000);
  const d = les('normal');
  await vis(page, vakt, d, NA);
  for (const sti of [
    '?dag=1999-01-01', '?dag=2026-12-30', '?dag=2027-02-29', '?dag=2027-01-09', '?dag=', '?dag=i-dag', '?dag=%',
    '?dag=%E0%A4%A', '?dag=%3Cscript%3Ealert(1)%3C%2Fscript%3E', '?dag[]=2027-01-02', '?dag=2027-01-02%20', '?modus=tull&tid=99',
    '#finnes-ikke', '#%', '#%E0%A4%A', '#%22%3E%3Cimg%20src=x%20onerror=alert(1)%3E', '?dag=2027-01-02&dag=1999-01-01#snota',
  ]) {
    let dialog = false;
    page.once('dialog', (x) => { dialog = true; void x.dismiss(); });
    await page.goto(`./${sti}`);
    // A hash that names a place opens its page: the front page is behind it.
    const id = new URL(page.url()).hash.slice(1);
    if (d.steder.some((x) => x.id === id)) {
      await expect(page.locator('#side-navn'), sti).toBeVisible();
      await lukkSide(page);
    }
    await expect(page.locator('.forside'), sti).toBeVisible();
    const onske = new URL(page.url()).searchParams.get('dag');
    await sjekkDag(page, d, new Date(NA), onske);
    await expect(page.locator('img[src="x"]'), sti).toHaveCount(0);
    expect(dialog, sti).toBe(false);
  }
});

test('New Year: at 00:35 in Norway, 31 December is gone', async ({ page, vakt }) => {
  const d = les('rart/nyttaar');
  const na = '2026-12-31T23:35:00Z';
  await vis(page, vakt, d, na, './?dag=2026-12-31');
  await expect(dagknapper(page)).toHaveCount(8);
  await expect(dagknapper(page).first()).toHaveAccessibleName('I dag 1');
  await sjekkDag(page, d, new Date(na), '2026-12-31');
});

test('a tab left open over midnight drops yesterday', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = hentetFor(les('normal'), '2026-12-31T22:58:00Z');
  await vis(page, vakt, d, '2026-12-31T22:58:00Z');
  await expect(dagknapper(page)).toHaveCount(9);
  await page.clock.fastForward('03:00');
  await expect(dagknapper(page)).toHaveCount(8);
  await sjekkDag(page, d, new Date('2026-12-31T23:01:00Z'));
});

for (const [navn, dag0, na] of [
  ['29 February', '2028-02-25', '2028-02-25T12:00:00Z'],
  ['29 February as today', '2028-02-29', '2028-02-28T23:30:00Z'],
  ['the night the clocks go forward', '2027-03-27', '2027-03-27T22:30:00Z'],
  ['just after midnight in summer time', '2027-03-28', '2027-03-28T22:30:00Z'],
  ['the night the clocks go back', '2027-10-30', '2027-10-30T22:30:00Z'],
  ['the afternoon the clocks have gone back', '2027-10-31', '2027-10-31T13:59:00Z'],
] as const) {
  test(`dates and default day: ${navn}`, async ({ page, vakt }, info) => {
    kunMobil(info);
    const original = les('normal');
    const d = hentetFor(flytt(original, dagerFra(original.prognose.dager[0]!, dag0)), na);
    await vis(page, vakt, d, na);
    await sjekkDag(page, d, new Date(na));
    for (const dato of dagValg(d.prognose.dager, new Date(na)).dager.slice(0, 6)) {
      await velgDag(page, dagValg(d.prognose.dager, new Date(na)).dager, dato);
      await sjekkDag(page, d, new Date(na), dato);
    }
    await ordtest(page, d);
  });
}
