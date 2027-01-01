// Filters (driving time, type) and "Helga" (spec WP15): what is listed, what is said when nothing is left, and what is
// remembered. A steep line is never switched on by a link.
import { lister, rangering, trinnFor, type Datasett, type Rad } from '../../scripts/lib/forventet.ts';
import { expect, ider, kort, kunMobil, les, ordtest, test, velgDag, vis, visBratte, type Sett } from './hjelp.ts';

const NA = '2026-12-31T16:00:00Z';
type Filter = { kjoretid?: number; type?: 'tur' | 'heis' };

const filtrer = (d: Sett, f: Filter): Sett => ({
  ...d,
  steder: d.steder.filter((s) => (f.kjoretid === undefined || (typeof s.kjoretid === 'number' && s.kjoretid <= f.kjoretid))
    && (f.type === undefined || s.type === 'bratt' || s.type === f.type)),
});
const velg = (side: import('@playwright/test').Page, gruppe: number, navn: string) =>
  side.locator('.forside .filtre fieldset').nth(gruppe).getByRole('button', { name: navn, exact: true }).click();

test('driving time and type narrow the list, and the address says which', async ({ page, vakt }, info) => {
  kunMobil(info);
  test.setTimeout(90_000);
  const d = les('normal');
  await vis(page, vakt, d, NA);
  await visBratte(page);
  const dato = d.prognose.dager[1]!;
  await velgDag(page, d.prognose.dager, dato);
  for (const f of [{ kjoretid: 5 }, { kjoretid: 3, type: 'tur' }, { type: 'heis' }, { type: 'tur' }, {}] as Filter[]) {
    await velg(page, 0, f.kjoretid === undefined ? 'Alle' : `${f.kjoretid} t`);
    await velg(page, 1, f.type === undefined ? 'Alle' : f.type === 'tur' ? 'Topptur' : 'Heis og frikjøring');
    const l = lister(filtrer(d, f), dato, new Date(NA));
    const hva = JSON.stringify(f);
    expect(ider(await kort(page, '#lista')), hva).toEqual(ider(l.turer.rangert));
    expect(ider(await kort(page, 'urangert')), hva).toEqual(ider(l.turer.urangert));
    const url = new URL(page.url());
    expect(url.searchParams.get('kjoretid'), hva).toBe(f.kjoretid === undefined ? null : String(f.kjoretid));
    expect(url.searchParams.get('type'), hva).toBe(f.type ?? null);
    const topp = l.turer.rangert[0];
    if (topp) await expect(page.locator('.forside h1 a')).toHaveText(topp.sted.navn);
    await ordtest(page, d);
  }
});

test('type=bratt in a link is ignored: the switch is off and nothing steep is listed', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  expect(d.steder.some((s) => s.type === 'bratt')).toBe(true);
  await vis(page, vakt, d, NA, './?type=bratt');
  await expect(page.getByRole('switch', { name: /^Vis bratte turer/ })).toHaveAttribute('aria-checked', 'false');
  await expect(page.locator('section[aria-labelledby="bratte"]')).toHaveCount(0);
  const l = lister(d, d.prognose.dager[1]!, new Date(NA));
  expect(ider(await kort(page, '#lista'))).toEqual(ider(l.turer.rangert));
  expect(await page.$$eval('article.kort .kort-meta', (alle) => alle.filter((e) => /Bratt/i.test(e.textContent!)).length)).toBe(0);
});

test('a filter that leaves nothing says which one, and offers to remove it', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  for (const s of d.steder) s.kjoretid = 4;
  await vis(page, vakt, d, NA, './?kjoretid=1&type=heis');
  await expect(page.locator('.tomt')).toContainText('Ingen steder av typen Heis og frikjøring innen 1 t kjøring fra Trondheim.');
  await expect(page.locator('article.kort')).toHaveCount(0);
  await ordtest(page, d);
  await page.getByRole('button', { name: 'Vis alle kjøretider' }).click();
  await expect(page.locator('.tomt')).toHaveCount(0);
  await expect(page.locator('#lista article.kort').first()).toBeVisible();
  await expect(page).not.toHaveURL(/kjoretid/);
  await expect(page).toHaveURL(/type=heis/);
});

/** The better of Saturday and Sunday for each place, by rank value. */
function helg(d: Datasett, dager: string[], na: Date): Rad[] {
  const alle = dager.map((dato) => lister(d, dato, na));
  return d.steder.filter((s) => s.type !== 'bratt').map((s) => {
    const rader = alle.flatMap((l) => [...l.turer.rangert, ...l.turer.urangert].filter((r) => r.sted.id === s.id));
    return [...rader].sort((a, b) => Math.round((b.verdi ?? -1) * 1000) - Math.round((a.verdi ?? -1) * 1000))[0]!;
  });
}

test('Helga lists each place once, on its better day, and the danger is that day’s', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  // A clear difference for one place, so the choice of day is visible.
  const en = d.steder.find((s) => s.type === 'tur')!;
  const dager = ['2027-01-02', '2027-01-03'];
  for (const [i, dato] of dager.entries()) {
    const dag = d.prognose.steder[en.id]!.dager.find((x) => x.dato === dato)!;
    dag.sjanse = i === 0 ? 20 : 88;
    (dag.modus as { pudder: number }).pudder = dag.sjanse;
  }
  await vis(page, vakt, d, NA);
  await page.locator('.forside .dagvelger .dv-helg').click();
  await expect(page).toHaveURL(/dag=helg/);
  await expect(page.locator('.forside .dagvelger button[aria-pressed="true"]')).toHaveText('Helga');
  const na = new Date(NA);
  const rader = helg(d, dager, na);
  const rangert = rader.filter((r) => r.verdi !== null)
    .sort((a, b) => Math.round(b.verdi! * 1000) - Math.round(a.verdi! * 1000) || (b.dag.losSno ?? -1) - (a.dag.losSno ?? -1) || a.sted.navn.localeCompare(b.sted.navn, 'nb'));
  const liste = await kort(page, '#lista');
  expect(ider(liste)).toEqual(ider(rangert));
  expect(new Set(ider(liste)).size).toBe(liste.length);
  for (const k of liste) expect(k.sjanse, k.id).toBe(`${rangert.find((r) => r.sted.id === k.id)!.dag.sjanse}%`);
  await expect(page.locator(`article[id="${en.id}"]`)).toContainText('Av de to helgedagene er søndag best her.');
  await ordtest(page, d);
});

test('Helga with one day at level 4 takes the other, and with both says why', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  const en = d.steder.find((s) => s.type === 'tur')!;
  const fire = (dato: string) => {
    const dag = d.prognose.steder[en.id]!.dager.find((x) => x.dato === dato)!;
    dag.fare = { status: 'varslet', niva: 4, region: en.varsomRegion, publisert: '2026-12-31T14:36:39Z', lenke: 'https://www.varsom.no/' };
    dag.rangering = { rangert: false, hvorforIkke: 'faregrad' };
  };
  fire('2027-01-03');
  const s = await vis(page, vakt, d, NA, './?dag=helg');
  expect(trinnFor(d.meta, 'varsom', new Date(NA))).toBe('fersk');
  let k = (await kort(page, '#lista')).find((x) => x.id === en.id);
  expect(k?.tittel).not.toContain('Faregrad 4');
  expect(k?.sjanse).not.toBeNull();
  expect(rangering(en, d.prognose.steder[en.id]!.dager.find((x) => x.dato === '2027-01-03')!, 'fersk').rangert).toBe(false);
  fire('2027-01-02');
  s.data = d;
  await page.reload();
  await expect(page.locator('.forside')).toBeVisible();
  k = (await kort(page, 'urangert')).find((x) => x.id === en.id);
  expect(k?.sjanse).toBeNull();
  expect(k?.tittel).toBe('Faregrad 4 Stor');
});

test('mode and filters are remembered, but a link says what it says', async ({ page, vakt }, info) => {
  kunMobil(info);
  const d = les('normal');
  await vis(page, vakt, d, NA);
  await velg(page, 0, '5 t');
  await page.locator('.forside .modus button', { hasText: 'Blåtur' }).click();
  await page.goto('./');
  await expect(page.locator('.forside')).toBeVisible();
  await expect(page).toHaveURL(/modus=blatur/);
  await expect(page).toHaveURL(/kjoretid=5/);
  await page.goto('./?dag=2027-01-02');
  await expect(page.locator('.forside .modus button[aria-pressed="true"]')).toHaveText('Pudder');
  await expect(page.locator('.forside .filtre fieldset').first().locator('[aria-pressed="true"]')).toHaveText('Alle');
  // Nothing but the view is kept on the device.
  const lagret = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage }, cookie: document.cookie }));
  expect(Object.keys(lagret.local)).toEqual(['snoboms.valg']);
  expect(lagret.local['snoboms.valg']).toMatch(/^[a-z0-9=&]*$/);
  expect(lagret.session).toEqual({});
  expect(lagret.cookie).toBe('');
});
