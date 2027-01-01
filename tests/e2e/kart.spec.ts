// The map on the screen (spec phase-2 §4 and criteria 3, 7). The colours are judged on the painted pixels. Every cell
// state is also judged pixel by pixel in check:sikkerhet:kart; here it is the page as a whole.
import type { Page } from '@playwright/test';
import { FAST, type Datasett } from '../../scripts/lib/forventet.ts';
import {
  ensartet, expect, fargede, farget, hentetFor, kunMobil, les, ordtest, overflyt, server, skannet, test, velgDag, visBratte, type Server, type Vakt,
} from './hjelp.ts';

const NA = '2026-12-31T15:45:00Z';
const VIS_KART = './?vis=kart';
const kart = (side: Page) => side.locator('.kart');

/** Opens the map with these data. `endre` changes the server before the page loads. */
async function apne(side: Page, vakt: Vakt, data: Datasett, endre?: (s: Server) => void, sti = VIS_KART, na = NA): Promise<Server> {
  const s = await server(side, vakt, data);
  endre?.(s);
  await side.clock.install({ time: new Date(na) });
  await side.goto(sti);
  await expect(side.locator('.forside')).toBeVisible();
  return s;
}

const normal = () => les('normal');
/** Every region gets this warning on every day. */
function medFare(d: Datasett, status: string, niva: number | null): Datasett {
  const ut = structuredClone(d);
  // An issued warning has its issue time; without one the page would write 1 January 1970.
  const publisert = status === 'varslet' || status === 'tendens' ? '2026-12-31T14:36:39Z' : null;
  for (const r of ut.varsom.regioner) for (const dag of r.dager) Object.assign(dag.fare, { status, niva, publisert });
  return ut;
}
/** Colours are drawn: the source is there and pixels have come. */
async function malt(side: Page): Promise<void> {
  await expect(kart(side)).toHaveAttribute('data-snolag', /^\d{4}-/);
  await expect.poll(() => farget(side), { timeout: 15_000 }).toBeGreaterThan(100);
}
/** Nothing coloured, also after the map has had time to draw. Real time: the page's clock is faked, the drawing isn't. */
async function umalt(side: Page): Promise<void> {
  await expect(side.locator('.maplibregl-canvas')).toBeVisible();
  await side.waitForLoadState('networkidle');
  await side.waitForTimeout(3000);
  expect(await farget(side)).toBe(0);
}

test.describe('the terrain map', () => {
  test('phone: the list comes first, and nothing of the map is fetched before it is asked for', async ({ page, vakt }, info) => {
    kunMobil(info);
    const s = await apne(page, vakt, normal(), (x) => { x.skann = ensartet(70); }, './');
    await expect(page.locator('#lista article.kort').first()).toBeVisible();
    await page.waitForLoadState('networkidle');
    expect(s.kall.filter((n) => n.startsWith('celler') || n === 'obs.json')).toEqual([]);
    await expect(page.locator('.kart')).toHaveCount(0);
    await page.getByRole('button', { name: 'Kart', exact: true }).click();
    await expect(page).toHaveURL(/[?&]vis=kart/);
    await malt(page);
    expect(await overflyt(page)).toBeLessThanOrEqual(0);
    await ordtest(page, normal());
    await page.getByRole('button', { name: 'Liste', exact: true }).click();
    await expect(page.locator('#lista article.kort').first()).toBeVisible();
  });

  test('wide screen: list and map side by side', async ({ page, vakt }, info) => {
    test.skip(!info.project.name.endsWith('-1440x900'), 'the wide layout');
    await apne(page, vakt, normal(), (x) => { x.skann = ensartet(70); }, './');
    await expect(page.locator('#lista article.kort').first()).toBeVisible();
    await malt(page);
    expect(await overflyt(page)).toBeLessThanOrEqual(0);
    await ordtest(page, normal());
  });

  for (const [status, niva] of [['varslet', 4], ['varslet', 5], ['tendens', 4], ['mangler', null]] as const) {
    test(`no colour at all when every region is ${status} ${niva ?? ''}`, async ({ page, vakt }, info) => {
      kunMobil(info);
      await apne(page, vakt, medFare(normal(), status, niva), (s) => { s.skann = ensartet(70); });
      await expect(page.locator('.kart [data-region]').first()).toBeVisible();
      // The day's cells are on the map and asked for: what is judged next is what they paint.
      await expect(kart(page)).toHaveAttribute('data-snolag', /^\d{4}-/);
      await umalt(page);
    });
  }

  test('level 1 is coloured, level 3 too, and the badge always stands beside the colours', async ({ page, vakt }, info) => {
    kunMobil(info);
    const s = await apne(page, vakt, medFare(normal(), 'varslet', 1), (x) => { x.skann = ensartet(70); });
    await malt(page);
    await expect(page.locator('.kart [data-region][data-niva="1"]').first()).toBeVisible();
    s.data = medFare(normal(), 'varslet', 3);
    await page.reload();
    await malt(page);
    await expect(page.locator('.kart [data-region][data-niva="3"]').first()).toBeVisible();
  });

  test('13 h: colours and a notice. 31 h, or cells that old: no colour', async ({ page, vakt }, info) => {
    kunMobil(info);
    const for13 = hentetFor(normal(), '2026-12-31T03:45:00Z');                 // fetched 02:45, 13 h before NA
    const s = await apne(page, vakt, for13, (x) => { x.skann = ensartet(70); });
    await malt(page);
    await expect(page.locator('.kart .melding')).toBeVisible();
    // Fresh ranking, old cells.
    s.data = hentetFor(normal(), NA);
    s.skann = { ...ensartet(70), hentet: '2026-12-30T08:45:00Z' };
    await page.reload();
    await expect(kart(page)).toHaveAttribute('data-snolag', 'av');
    await expect(page.locator('.kart .melding')).toContainText('Terrengfargene er skjult');
    await umalt(page);
  });

  test('no scan, a wrong version or another run: a message, no colour, and the places stay', async ({ page, vakt }, info) => {
    kunMobil(info);
    vakt.tillat.push(/status of 404/);
    const s = await apne(page, vakt, normal(), (x) => { x.skann = null; });
    const melding = page.locator('.kart .kart-melding');
    await expect(melding).toHaveText('Terrengskannen er ikke klar.');
    await expect(kart(page)).toHaveAttribute('data-snolag', 'av');
    await expect(page.locator('.kart .maplibregl-marker button').first()).toBeVisible();
    for (const feil of [{ versjon: 'ffffffff' }, { kjort: '2026-12-31T01:00:00Z' }, { antall: 401 }]) {
      s.skann = { ...skannet(), ...feil };
      await page.waitForLoadState('networkidle');                 // a reload mid-load makes WebKit log the aborted worker
      await page.reload();
      await expect(melding, JSON.stringify(feil)).toHaveText('Kartdataene henger ikke sammen. Last siden på nytt.');
      await expect(kart(page)).toHaveAttribute('data-snolag', 'av');
    }
  });

  test('without WebGL the map says so and the list works', async ({ page, vakt }, info) => {
    kunMobil(info);
    await page.addInitScript(() => {
      const ekte = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, type: string, ...rest: unknown[]) {
        return type.startsWith('webgl') ? null : (ekte as (...a: unknown[]) => unknown).call(this, type, ...rest);
      } as typeof ekte;
    });
    await apne(page, vakt, normal());
    await expect(page.locator('.kart .kart-melding')).toContainText('Kartet virker ikke i denne nettleseren');
    await page.getByRole('button', { name: 'Liste', exact: true }).click();
    await expect(page.locator('#lista article.kort').first()).toBeVisible();
  });

  test('no other host until a layer is switched on, then only that one', async ({ page, vakt }, info) => {
    kunMobil(info);
    const spurt: string[] = [];
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
    for (const vert of ['cache.kartverket.no', 'gis3.nve.no']) {
      await page.route(`https://${vert}/**`, (rute) => {
        spurt.push(vert);
        return rute.fulfill({ status: 200, contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: png });
      });
    }
    await apne(page, vakt, normal(), (x) => { x.skann = ensartet(70); });
    await malt(page);
    expect(spurt).toEqual([]);
    vakt.verter.push('cache.kartverket.no');
    await page.getByRole('switch', { name: 'Topografisk kart' }).click();
    await expect.poll(() => spurt.includes('cache.kartverket.no')).toBe(true);
    expect(spurt).not.toContain('gis3.nve.no');
    vakt.verter.push('gis3.nve.no');
    await page.getByRole('switch', { name: 'Bratthet og utløp' }).click();
    await expect.poll(() => spurt.includes('gis3.nve.no')).toBe(true);
    // NVE's blue is run-out: no snow colour under or over it.
    await expect(kart(page)).toHaveAttribute('data-snolag', 'av');
  });

  test('changing day fetches that day once and draws it', async ({ page, vakt }, info) => {
    kunMobil(info);
    const data = normal();
    const s = await apne(page, vakt, data, (x) => { x.skann = ensartet(70); });
    await malt(page);
    const dato = data.prognose.dager[4]!;
    await velgDag(page, data.prognose.dager, dato);
    await expect(kart(page)).toHaveAttribute('data-snolag', dato);
    await malt(page);
    expect(s.kall.filter((n) => n === `celler/${dato}.bin`)).toHaveLength(1);
  });

  test('a tap on a slope: the danger first, then one number for the square kilometre', async ({ page, vakt }, info) => {
    kunMobil(info);
    await apne(page, vakt, medFare(normal(), 'varslet', 2), (x) => { x.skann = ensartet(62); });
    await malt(page);
    const panel = page.locator('.rutepanel');
    // Tap on coloured spots until one isn't under a marker or a badge.
    for (const punkt of (await fargede(page)).punkter) {
      if (await panel.locator('.sjanse-tall').count()) break;
      await page.locator('.kart-flate').click({ position: punkt, force: true });
    }
    await expect(panel.locator('.sjanse-tall')).toHaveText('62%');
    await expect(panel).toContainText('Ett tall for hele kilometerruta.');
    await expect(panel).toContainText(FAST);
    const tekst = (await panel.innerText()).replace(/\s+/g, ' ');
    expect(tekst.indexOf('Faregrad 2')).toBeGreaterThan(-1);
    expect(tekst.indexOf('Faregrad 2')).toBeLessThan(tekst.indexOf('62'));
    await ordtest(page, normal());
  });

  test('steep places are on the map only when the switch is on', async ({ page, vakt }, info) => {
    kunMobil(info);
    const data = normal();
    expect(data.steder.some((x) => x.type === 'bratt'), 'the fixtures hold no steep place').toBe(true);
    await apne(page, vakt, data);
    await expect(page.locator('.kart .maplibregl-marker [data-type]').first()).toBeAttached();
    await expect(page.locator('.kart [data-type="bratt"].kartsymbol, .kart .maplibregl-marker [data-type="bratt"]')).toHaveCount(0);
    await visBratte(page);
    await expect(page.locator('.kart .maplibregl-marker [data-type="bratt"]').first()).toBeAttached();
  });
});
