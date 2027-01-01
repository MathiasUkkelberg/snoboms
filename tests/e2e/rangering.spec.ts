// The order of the list and the words of the front page sentence, against an independent copy of the rules.
import { lister, svar, type Datasett } from '../../scripts/lib/forventet.ts';
import { bare, expect, ider, kort, kunMobil, les, lukkSide, ordtest, overflyt, sider, test, velgDag, vis, visBratte } from './hjelp.ts';

const NA = '2026-12-31T12:00:00Z';

/** A few copies of one unremarkable synthetic place, so numbers and names can be chosen. */
function lag(steder: { id: string; navn: string; sjanse: number; losSno?: number; type?: 'tur' | 'heis' | 'bratt'; kilde?: string }[]): Datasett {
  const d = les('sikkerhet');
  const ut: Datasett = { ...d, steder: [], prognose: { ...d.prognose, steder: {} } };
  for (const s of steder) {
    const kilde = s.kilde ?? `varslet-1-${s.type ?? 'tur'}`;
    ut.steder.push({ ...structuredClone(d.steder.find((x) => x.id === kilde)!), id: s.id, navn: s.navn });
    const p = structuredClone(d.prognose.steder[kilde]!);
    for (const dag of p.dager) {
      dag.sjanse = s.sjanse;
      (dag.modus as { pudder: number }).pudder = s.sjanse;
      if (s.losSno !== undefined) dag.losSno = s.losSno;
    }
    ut.prognose.steder[s.id] = p;
  }
  return ut;
}

test('list order and sentence follow the rules on every day', async ({ page, vakt }, info) => {
  kunMobil(info);
  test.setTimeout(90_000);
  const d = les('normal');
  // `normal` was fetched at 15:45Z.
  const nar = '2026-12-31T16:00:00Z';
  await vis(page, vakt, d, nar);
  await visBratte(page);
  const na = new Date(nar);
  for (const dato of d.prognose.dager) {
    await velgDag(page, d.prognose.dager, dato);
    const l = lister(d, dato, na);
    expect(ider(await kort(page, '#lista')), `ranked on ${dato}`).toEqual(ider(l.turer.rangert));
    expect(ider(await kort(page, 'urangert')), `not ranked on ${dato}`).toEqual(ider(l.turer.urangert));
    expect(ider(await kort(page, 'bratte')), `steep on ${dato}`).toEqual(ider([...l.bratte.rangert, ...l.bratte.urangert]));
    const s = svar(d, dato, na);
    if (s) {
      await expect(page.locator('h1')).toHaveText(s.tekst);
      await expect(page.locator('section.svar .sjanse-tall')).toHaveText(`${s.rad.dag.sjanse}%`);
    }
  }
  await expect(page.locator('.antall')).toHaveText(`${d.steder.length} steder er sjekket så langt.`);
});

test('the words follow the chance', async ({ page, vakt }, info) => {
  kunMobil(info);
  const s = await vis(page, vakt, lag([{ id: 'a', navn: 'Ahaugen', sjanse: 95 }]), NA);
  for (const [sjanse, tekst] of [
    [95, 'Best i dag: Ahaugen'], [77, 'Best i dag: Ahaugen'],
    [76, 'Kanskje bra i dag: Ahaugen'], [60, 'Kanskje bra i dag: Ahaugen'],
    [59, 'Ingenting peker seg ut i dag. Høyest nå: Ahaugen'], [53, 'Ingenting peker seg ut i dag. Høyest nå: Ahaugen'],
    [52, 'Ingen av turene ser bra ut i dag. Minst dårlig: Ahaugen'], [0, 'Ingen av turene ser bra ut i dag. Minst dårlig: Ahaugen'],
  ] as const) {
    s.data = lag([{ id: 'a', navn: 'Ahaugen', sjanse }]);
    await page.reload();
    await expect(page.locator('h1'), `${sjanse} %`).toHaveText(tekst);
  }
  // "now" is only said about today.
  s.data = lag([{ id: 'a', navn: 'Ahaugen', sjanse: 55 }]);
  await page.reload();
  await velgDag(page, s.data.prognose.dager, s.data.prognose.dager[1]!);
  await expect(page.locator('h1')).toHaveText('Ingenting peker seg ut i morgen. Høyest: Ahaugen');
});

test('ties go to loose snow, then the name in Norwegian order, and names with æøå work as links', async ({ page, vakt }) => {
  // 70 × 0,9 and 90 × 0,7 are both 63, and only loose snow and then the name can part them.
  const d = lag([
    { id: 'aa', navn: 'Åsen', sjanse: 80, losSno: 10 },
    { id: 'oe', navn: 'Øra', sjanse: 80, losSno: 10 },
    { id: 'ae', navn: 'Ærfjellet', sjanse: 80, losSno: 10 },
    { id: 'z', navn: 'Zetten', sjanse: 80, losSno: 10 },
    { id: 'dyp', navn: 'Ålhøa', sjanse: 80, losSno: 40 },
    { id: 'ni', navn: 'Nittinutten', sjanse: 90, losSno: 5, kilde: 'varslet-3-tur' },
    { id: 'sytti', navn: 'Syttia', sjanse: 70, losSno: 50, kilde: 'ikke-vurdert-tur' },
  ]);
  await vis(page, vakt, d, NA);
  expect(ider(await kort(page, '#lista'))).toEqual(['dyp', 'z', 'ae', 'oe', 'aa', 'sytti', 'ni']);
  expect(ider(lister(d, d.prognose.dager[0]!, new Date(NA)).turer.rangert)).toEqual(['dyp', 'z', 'ae', 'oe', 'aa', 'sytti', 'ni']);

  await page.locator('h1 a').click();
  await expect(page).toHaveURL(/#dyp$/);
  await expect(page.locator('#side-navn')).toHaveText('Ålhøa');
  await expect(page.locator('#side-navn')).toBeInViewport();
  await lukkSide(page);
  await expect(page.locator('article[id="dyp"] h2')).toBeVisible();
});

test('long names with æøå fit a narrow screen', async ({ page, vakt }) => {
  const d = les('rart/aeoaa');
  await vis(page, vakt, d, NA);
  await visBratte(page);
  for (const sted of d.steder) await expect(page.locator(`article[id="${sted.id}"] h2`)).toHaveText(sted.navn);
  expect(await overflyt(page)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await overflyt(page)).toBeLessThanOrEqual(0);
  await sider(page, d.steder, async (sted) => {
    expect(await overflyt(page), `${sted.id}: the page of a long name`).toBeLessThanOrEqual(0);
  });
});

test('a single place, 3 m of snow, no snow, bad snow everywhere and all missing', async ({ page, vakt }, info) => {
  kunMobil(info);
  const s = await vis(page, vakt, les('rart/ett-sted'), NA);
  for (const sett of ['ett-sted', 'tre-meter', 'ingen-sno', 'daarlig-overalt', 'alt-null']) {
    s.data = les(`rart/${sett}`);
    await page.reload();
    await expect(page.locator('.forside'), sett).toBeVisible();
    await visBratte(page);
    const tekst = await page.locator('main').innerText();
    expect(tekst, sett).not.toMatch(/NaN|undefined|\bnull\b|Infinity|\[object/);
    const dato = s.data.prognose.dager[0]!;
    const l = lister(s.data, dato, new Date(NA));
    expect(ider(await kort(page, '#lista')), sett).toEqual(ider(l.turer.rangert));
    const forventet = svar(s.data, dato, new Date(NA));
    if (forventet) await expect(page.locator('h1'), sett).toHaveText(forventet.tekst);
    if (sett === 'alt-null') {
      await expect(page.locator('h1'), sett).toHaveText('Ingen turer rangert i dag: vi mangler data.');
      await expect(page.locator('.sjanse-tall'), sett).toHaveCount(0);
    }
    if (sett === 'ingen-sno') await expect(page.locator('h1'), sett).toContainText('Ingen av turene ser bra ut');
    expect(await overflyt(page), sett).toBeLessThanOrEqual(0);
    await ordtest(page, s.data);
    await sider(page, s.data.steder, async () => {
      expect(await page.locator('main .stedet').innerText(), `${sett}: place page`).not.toMatch(/NaN|undefined|\bnull\b|Infinity|\[object/);
      expect(await overflyt(page), `${sett}: place page`).toBeLessThanOrEqual(0);
      await ordtest(page, s.data);
    });
  }
});

test('with no places at all the page says so', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = bare(les('sikkerhet'));
  await vis(page, vakt, d, NA);
  await expect(page.locator('h1')).toHaveText('Ingen steder å vise ennå.');
  await expect(page.locator('article')).toHaveCount(0);
});
