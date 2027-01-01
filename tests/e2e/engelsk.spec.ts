// English (spec criterion 14): every part of the page, the safety lines word for word, Varsom's own English text or the
// Norwegian one marked as Norwegian, and no Norwegian left over.
import type { Page } from '@playwright/test';
import { apneSide, dagknapper, expect, kunMobil, les, ordtest, overflyt, test, velgDag, vis, visBratte, type Sett } from './hjelp.ts';

const NA = '2026-12-31T16:00:00Z';
const FAST = 'Snøboms shows where the snow may be good, not whether it is safe. Read the avalanche warning on varsom.no and judge for yourself.';
const NOD = 'Emergency number: 112';
const STORMDAG = 'Less wind below the treeline, not less avalanche danger. Check the warning and what\'s above you.';

/** Norwegian words in the text that isn't marked as Norwegian. Names of places and areas are names, not language. */
async function norsk(page: Page, d: Sett): Promise<string[]> {
  const navn = [...d.steder.flatMap((s) => [s.navn, String(s.omrade)]), ...(d.omrader?.omrader.map((o) => o.navn) ?? []), 'Snøboms', 'Norsk']
    .sort((a, b) => b.length - a.length);
  return page.evaluate((alle) => {
    const ut: string[] = [];
    const gaa = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = gaa.nextNode(); n; n = gaa.nextNode()) {
      const e = n.parentElement!;
      if (e.closest('[lang="nb"], script, style, noscript, [hidden]')) continue;
      let t = n.textContent!;
      for (const x of alle) t = t.split(x).join(' ');
      if (/(^|[^\p{L}])(og|ikke|snø|dag|på|til|fra|med|vind|varsel|skred|stedet|meter)(?![\p{L}])/iu.test(t)) ut.push(t.trim().slice(0, 100));
    }
    return ut;
  }, navn);
}

async function sjekk(page: Page, d: Sett, hvor: string): Promise<void> {
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.locator('footer [data-tekst="sikkerhet.fast"]'), hvor).toHaveText(FAST);
  await expect(page.locator('footer [data-tekst="sikkerhet.fast"] a'), hvor).toHaveAttribute('href', 'https://www.varsom.no/');
  await expect(page.locator('footer [data-tekst="sikkerhet.nodnummer"]'), hvor).toHaveText(NOD);
  expect(await norsk(page, d), `${hvor}: Norwegian left over`).toEqual([]);
  expect(await overflyt(page), hvor).toBeLessThanOrEqual(0);
  await ordtest(page, d);
}

test('the front page, the modes, the map and the place page in English', async ({ page, vakt }, info) => {
  kunMobil(info);
  test.setTimeout(120_000);
  const d = les('normal');
  await vis(page, vakt, d, NA, './?lang=en');
  await expect(page).toHaveTitle('Snøboms · Where\'s the snow good?');
  await sjekk(page, d, 'front page');
  await expect(page.locator('.forside .svar .fm-tittel')).toContainText(/Avalanche|danger|assessed|Check/i);
  await visBratte(page);
  await sjekk(page, d, 'with steep lines');
  for (const modus of ['Bluebird', 'Storm day']) {
    await page.locator('.forside .modus button', { hasText: modus }).click();
    await sjekk(page, d, modus);
    await expect(page.locator('.forside')).toContainText(/still on trial/i);
  }
  await expect(page.locator('.forside .stormdag-linje')).toHaveText(STORMDAG);
  await page.locator('.forside .modus button', { hasText: 'Powder' }).click();
  await page.getByRole('button', { name: 'Map', exact: true }).click();
  await expect(page.locator('.kart .maplibregl-marker button').first()).toBeAttached();
  await page.waitForLoadState('networkidle');
  await sjekk(page, d, 'map');
  await page.getByRole('button', { name: 'List', exact: true }).click();
  for (const sted of [d.steder.find((x) => x.type === 'tur')!, d.steder.find((x) => x.type === 'bratt')!]) {
    await apneSide(page, sted);
    if (await page.locator('.side-fare summary').count()) await page.locator('.side-fare summary').click();
    await sjekk(page, d, `page of ${sted.id}`);
    await page.locator('.side-tilbake').click();
  }
});

for (const harEngelsk of [true, false]) {
  test(`a warning ${harEngelsk ? 'with' : 'without'} English text on the place page`, async ({ page, vakt }, info) => {
    kunMobil(info);
    const d = les('normal');
    const sted = d.steder.find((x) => x.type === 'tur' && d.varsom.regioner.find((r) => r.id === x.varsomRegion)?.dager[1]?.en)!;
    const dag = d.varsom.regioner.find((r) => r.id === sted.varsomRegion)!.dager[1]!;
    const en = dag.en as { hovedbudskap: string };
    const nb = dag.nb as { hovedbudskap: string };
    if (!harEngelsk) dag.en = null;
    await vis(page, vakt, d, NA, './?lang=en&dag=2027-01-01');
    await apneSide(page, sted);
    await page.locator('.side-fare summary').click();
    const hoved = page.locator('.stedet .varsel-hoved');
    await expect(hoved).toHaveText((harEngelsk ? en : nb).hovedbudskap.trim());
    if (harEngelsk) await expect(page.locator('.stedet .varsel [lang="nb"]')).toHaveCount(0);
    else {
      await expect(hoved).toHaveAttribute('lang', 'nb');
      await expect(page.locator('.stedet .paa-norsk').first()).toBeVisible();
    }
    await ordtest(page, d);
  });
}

test('the danger titles and states in English, never blank', async ({ page, vakt }, info) => {
  kunMobil(info);
  test.setTimeout(90_000);
  const d = les('sikkerhet');
  await vis(page, vakt, d, '2026-12-31T12:00:00Z', './?lang=en');
  await visBratte(page);
  const NIVA = ['', 'Low', 'Moderate', 'Considerable', 'High', 'Very high'];
  const titler = await page.$$eval('.forside article.kort', (alle) => alle.map((k) => [k.id, k.querySelector('.farefelt')!.getAttribute('data-fare'), k.querySelector('.fm-tittel')!.textContent!.replace(/\s+/g, ' ')]));
  expect(titler.length, 'a card per place, the steep ones too').toBe(d.steder.length);
  for (const [id, status, tittel] of titler as [string, string, string][]) {
    const niva = d.prognose.steder[id]!.dager[0]!.fare.niva;
    if (status === 'varslet' || status === 'tendens') expect(tittel, id).toContain(`${niva} ${NIVA[niva!]}`);
    else expect(tittel, id).toMatch(status === 'mangler' ? /could not|couldn't|not be fetched/i : /not assessed|not rated|lavinprognoser/i);
    expect(tittel, id).not.toMatch(/Faregrad|Ikke|Varselet/);
  }
  await ordtest(page, d);
});

test('"right now" is only said about today', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  for (const p of Object.values(d.prognose.steder)) {
    for (const x of p.dager) {
      if (x.sjanse === null) continue;
      x.sjanse = 55;
      (x.modus as { pudder: number }).pudder = 55;
    }
  }
  await vis(page, vakt, d, NA, './?lang=en');
  for (const [i, ord] of [[0, /^Nothing stands out today\. Highest right now: /], [1, /^Nothing stands out tomorrow\. Highest: /]] as const) {
    await velgDag(page, d.prognose.dager, d.prognose.dager[i]!);
    await expect(page.locator('h1')).toHaveText(ord);
  }
});

test('the language link keeps the view, both ways', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  await vis(page, vakt, d, NA);
  await dagknapper(page).nth(3).click();
  await page.locator('.forside .modus button', { hasText: 'Blåtur' }).click();
  await page.locator('a.sprakvelger').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveURL(/dag=2027-01-03/);
  await expect(page).toHaveURL(/modus=blatur/);
  await expect(page).toHaveURL(/lang=en/);
  await expect(page.locator('.forside')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.locator('a.sprakvelger').click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'nb');
  await expect(page).not.toHaveURL(/lang=/);
});
