// The map on the screen (spec phase-2 §4 and criteria 3, 7). The colours are judged on the painted pixels. Every cell
// state is also judged pixel by pixel in check:sikkerhet:kart; here it is the page as a whole.
import type { Page } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { FAST, type Datasett } from '../../scripts/lib/forventet.ts';
import { fulltSett, type Fareverdi, type Region } from '../../scripts/lib/fullsett.ts';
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
  // A link with #<id> opens that place's page. Closing it leaves the front page with the place chosen.
  if (sti.includes('#')) {
    await expect(side.locator('#side-navn')).toBeVisible();
    await side.locator('.side-tilbake').click();
  }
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

  // SAFETY rule 3: a region nobody has assessed must not look like level 1-2 ground. The same cells with the same chance
  // are drawn under each status, so what differs between the pictures is what the status adds.
  test('a region that is not assessed is hatched over its snow colours, a level 1 or 2 region is not', async ({ page, vakt }, info) => {
    kunMobil(info);
    const s = await apne(page, vakt, medFare(normal(), 'varslet', 2), (x) => { x.skann = ensartet(70); });
    const bilde = async (data: Datasett): Promise<string> => {
      s.data = data;
      await page.reload();
      await malt(page);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(3000);
      return (await page.locator('.kart-flate').screenshot({
        scale: 'css', style: '.maplibregl-marker, .maplibregl-control-container, .kart-stripe { visibility: hidden !important }',
      })).toString('base64');
    };
    const niva2 = await bilde(medFare(normal(), 'varslet', 2));
    const niva1 = await bilde(medFare(normal(), 'varslet', 1));
    const ikke = await bilde(medFare(normal(), 'ikke-vurdert', null));
    /** The share of the pixels coloured in `a` that look different in `b`. */
    const ulike = (a: string, b: string): Promise<number> => page.evaluate(async ([x, y]) => {
      const les = async (b64: string) => {
        const p = await createImageBitmap(await (await fetch(`data:image/png;base64,${b64}`)).blob());
        const l = new OffscreenCanvas(p.width, p.height).getContext('2d')!;
        l.drawImage(p, 0, 0);
        return l.getImageData(0, 0, p.width, p.height).data;
      };
      const [d, e] = [await les(x!), await les(y!)];
      let farget = 0, andre = 0;
      for (let i = 0; i < d.length; i += 4) {
        if (Math.max(d[i]!, d[i + 1]!, d[i + 2]!) - Math.min(d[i]!, d[i + 1]!, d[i + 2]!) <= 50) continue;
        farget++;
        if (Math.abs(d[i]! - e[i]!) + Math.abs(d[i + 1]! - e[i + 1]!) + Math.abs(d[i + 2]! - e[i + 2]!) > 60) andre++;
      }
      return farget ? andre / farget : -1;
    }, [a, b] as const);
    const kontroll = await ulike(niva2, niva1), skravert = await ulike(niva2, ikke);
    expect(kontroll, 'levels 1 and 2 are drawn alike').toBeGreaterThanOrEqual(0);
    expect(kontroll, 'levels 1 and 2 are drawn alike').toBeLessThan(0.03);
    // A quarter of the tile is line; the rest stays open so the snow colour is still read.
    expect(skravert, 'share of the snow colour under a hatch line').toBeGreaterThan(0.1);
    expect(skravert, 'the snow colour is still read').toBeLessThan(0.5);
  });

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

// ── Every approved place and every region (review 2a round 1, must-fix 1, 3 and 4) ─────────────────────────────────────
// The small fixtures have four regions and a handful of places, and there the strip, the panel and the scroll all looked
// fine. These gates run on phones, on the full set.

const DIST = fileURLToPath(new URL('../../dist', import.meta.url));
const FOR_13_TIMER = '2026-12-31T03:45:00Z';                  // data fetched then are 13 h old at NA
const utstedt = (niva: 1 | 2 | 3 | 4 | 5, status: 'varslet' | 'tendens' = 'varslet'): Fareverdi =>
  ({ status, niva, publisert: '2026-12-31T14:36:39Z' });
const IKKE: Fareverdi = { status: 'ikke-vurdert', niva: null, publisert: null };
/** Three statuses: level 2, level 1 and not assessed (Sweden with it). */
const TRE = (r: Region): Fareverdi => (r.id === 3023 || r.id === 3024 ? utstedt(2) : r.id === 3022 ? utstedt(1) : IKKE);
/** Five statuses: level 4, 3 and 2, a tendency and not assessed. */
const FEM = (r: Region): Fareverdi => (r.id === 3023 ? utstedt(4) : r.id === 3024 ? utstedt(3)
  : r.id === 3022 ? utstedt(2, 'tendens') : r.id === 3018 ? utstedt(2) : IKKE);

/** The page with all places and regions. `bit` is set on every chance byte (128 = rule 5). */
async function apneFullt(side: Page, vakt: Vakt, fare: (r: Region) => Fareverdi, o: { gammel?: boolean; sti?: string; bit?: number } = {}) {
  const full = fulltSett(DIST, normal(), fare);
  const data = hentetFor(full.data, o.gammel ? FOR_13_TIMER : NA);
  expect(data.steder.length, 'all approved places').toBeGreaterThanOrEqual(75);
  expect(full.omrader.length, 'all regions with an outline').toBe(11);
  const celler = full.skann.filer['celler.json'] as { versjon: string; antall: number };
  await apne(side, vakt, data, (s) => {
    s.skann = {
      versjon: celler.versjon, antall: celler.antall,
      dag: (i) => {
        const bytes = Uint8Array.from(full.skann.filer[`celler/${data.prognose.dager[i]}.bin`] as Uint8Array);
        if (o.bit) for (let c = 0; c < celler.antall; c++) bytes[c]! |= o.bit;
        return bytes;
      },
    };
  }, o.sti ?? VIS_KART);
  return { data, omrader: full.omrader };
}
/** The map is there, its colours are asked for and the layout has settled. */
async function ferdig(side: Page): Promise<void> {
  await expect(side.locator('.maplibregl-canvas')).toBeVisible({ timeout: 20_000 });
  await expect(kart(side)).toHaveAttribute('data-snolag', /^\d{4}-/, { timeout: 20_000 });
  await expect(side.locator('.kart .kart-melding[role="status"]').filter({ hasText: /Laster/ })).toHaveCount(0);
  await side.waitForLoadState('networkidle');
  await side.waitForTimeout(800);
}
const kunTelefon = (navn: string): void => {
  test.skip(navn.endsWith('-1440x900'), 'the phone layout');
  test.setTimeout(60_000);
};

test.describe('the map with every place and every region, on a phone', () => {
  // `bratte`: every place, the steep ones too, switched on in the list and then «Kart».
  for (const [hva, fare, grense, gammel, bratte] of [
    ['three statuses', TRE, 0.25, false, false], ['three statuses', TRE, 0.25, true, false],
    ['five statuses', FEM, 0.35, false, false], ['five statuses', FEM, 0.35, true, false],
    ['three statuses', TRE, 0.25, false, true], ['five statuses', FEM, 0.35, true, true],
  ] as const) {
    const alder = gammel ? '13 h old' : 'fresh';
    test(`badges: ${hva}, ${alder}${bratte ? ', steep places too' : ''}, at most ${grense * 100} % of the map`, async ({ page, vakt }, info) => {
      kunTelefon(info.project.name);
      const { data, omrader } = await apneFullt(page, vakt, fare, { gammel, ...(bratte ? { sti: './' } : {}) });
      if (bratte) {
        await expect(page.locator('#lista article.kort').first()).toBeVisible();
        await visBratte(page);
        await page.getByRole('button', { name: 'Kart', exact: true }).click();
      }
      await ferdig(page);
      await page.locator('.kart-ramme').evaluate((e) => e.scrollIntoView({ block: 'start' }));
      const ider = () => page.$$eval('.kart [data-region]', (alle) => alle.map((e) => Number((e as HTMLElement).dataset.region)).sort((a, b) => a - b));
      await expect.poll(ider, { message: 'every region once, in the strip or on the map' }).toEqual(omrader.map((o) => o.id).sort((a, b) => a - b));

      const malt = await page.evaluate(() => {
        const ramme = document.querySelector('.kart-ramme')!.getBoundingClientRect();
        const bokser = Array.from(document.querySelectorAll('.kart-stripe *'), (e) => e.getBoundingClientRect()).filter((r) => r.width > 0 && r.height > 0);
        const bunn = Math.max(ramme.top, ...bokser.map((r) => r.bottom));
        const symboler = Array.from(document.querySelectorAll('.kart .maplibregl-marker button[data-type]'));
        return {
          andel: (bunn - ramme.top) / ramme.height,
          symboler: symboler.length,
          under: symboler.filter((s) => s.getBoundingClientRect().top < bunn - 0.5).map((s) => s.getAttribute('aria-label')),
          brutt: Array.from(document.querySelectorAll('.kart .fm-navn'))
            .filter((n) => n.getClientRects().length !== 1 || n.getBoundingClientRect().right > ramme.right + 0.5).map((n) => n.textContent),
          navnIStripen: document.querySelectorAll('.kart-stripe .fm-navn').length,
          iStripen: document.querySelectorAll('.kart-stripe [data-region]').length,
          // Each badge in the strip: what is on top in its middle?
          tar: Array.from(document.querySelectorAll('.kart-stripe .fm-gruppe, .kart-stripe > [data-region]'), (e) => {
            const r = e.getBoundingClientRect();
            return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)?.tagName;
          }),
          gammelt: document.querySelector('.kart-stripe')!.textContent!.match(/Gammelt varsel/g)?.length ?? 0,
        };
      });
      console.log(`MAAL ${info.project.name} ${hva} ${alder} ${JSON.stringify(malt)} ${await page.evaluate(() => JSON.stringify({
        fonts: [document.fonts.status, ...Array.from(document.fonts, (f) => `${f.family} ${f.weight} ${f.status}`)],
        ramme: [document.querySelector('.kart-ramme')!.clientWidth, document.querySelector('.kart-ramme')!.clientHeight],
        linjer: Array.from(document.querySelectorAll('.kart-stripe *'), (e) => { const r = e.getBoundingClientRect(); return [String(e.getAttribute('class')), Math.round(r.x), Math.round(r.y), Math.round(r.width), Math.round(r.height)]; }),
      }))}`);
      expect.soft(malt.andel, 'how far down the strip reaches, as a share of the map').toBeLessThanOrEqual(grense);
      expect(malt.symboler, 'place symbols on the map').toBe(data.steder.filter((s) => bratte || s.type !== 'bratt').length);
      expect.soft(malt.under, 'place symbols that start under the strip').toEqual([]);
      expect.soft(malt.navnIStripen, 'every region in the strip is named').toBe(malt.iStripen);
      expect.soft(malt.brutt, 'names that break or are cut').toEqual([]);
      expect.soft(malt.tar.filter((t) => t !== 'CANVAS'), 'touches go through the strip to the map').toEqual([]);
      if (gammel) expect.soft(malt.gammelt, '«Gammelt varsel» is said once').toBe(1);
      // Every region carries its own status, not a neighbour's.
      const vist = await page.$$eval('.kart [data-region]', (alle) => alle.map((e) => {
        const d = (e as HTMLElement).dataset;
        return `${d.region} ${d.fare} ${d.niva ?? '-'}`;
      }).sort());
      const ventet = omrader.map((o) => {
        const f = o.id === 9001 ? { status: 'utenfor-norge', niva: null } : data.varsom.regioner.find((r) => r.id === o.id)!.dager.find((d) => d.dato === '2026-12-31')!.fare;
        return `${o.id} ${f.status} ${f.niva ?? '-'}`;
      }).sort();
      expect.soft(vist).toEqual(ventet);
      await ordtest(page, data);
    });
  }

  // ── The tapped square kilometre (must-fix 3) ──
  // A wild reindeer cell in Romsdal (the review's point), tapped from a map that opens on the nearest open place.
  const RUTE = { lat: 62.4518, lon: 7.7505 };
  const VED = 'storhesten';
  const piksel = (lon: number, lat: number): [number, number] => {      // Web Mercator at zoom 9, 512 px tiles
    const b = 512 * 2 ** 9;
    return [(lon + 180) / 360 * b, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * b];
  };
  async function trykk(side: Page, data: Datasett) {
    const sted = data.steder.find((s) => s.id === VED)!;
    await side.getByRole('button', { name: 'Kart', exact: true }).click();
    await ferdig(side);
    const symbol = side.locator('.kart .maplibregl-marker button[aria-pressed="true"]');
    await expect(symbol).toBeVisible();
    const [x, y] = piksel(RUTE.lon, RUTE.lat), [sx, sy] = piksel(Number(sted.lon), Number(sted.lat));
    const mal = async () => {
      const s = (await symbol.boundingBox())!;
      return { x: s.x + s.width / 2 + x - sx, y: s.y + s.height / 2 + y - sy };
    };
    // With a notice above the map the cell can lie below a small screen: scroll to it, as a thumb would.
    const under = (await mal()).y - (side.viewportSize()!.height - 10);
    if (under > 0) await side.evaluate((dy) => scrollBy(0, dy), under + 40);
    const paaKartet = (p: { x: number; y: number }) => side.evaluate((q) => document.elementFromPoint(q.x, q.y)?.tagName === 'CANVAS', p);
    const punkt = await mal();
    // A place's card over the map (as it was on fdb5968) is closed first, as a thumb would have to.
    if (!await paaKartet(punkt) && await side.locator('.kartark-lukk').count()) await side.locator('.kartark-lukk').click();
    expect(await paaKartet(punkt), 'the map is on top where the cell is').toBe(true);
    await side.mouse.click(punkt.x, punkt.y);
    const panel = side.locator('.rutepanel');
    await expect(panel.locator('.rp-villrein'), 'the tap hit the reindeer cell').toBeAttached();
    await side.waitForTimeout(500);
    return panel;
  }
  /** Which of these are on the screen as they stand: whole, and not covered or scrolled out of sight. No scrolling. */
  const usett = (side: Page, velgere: string[]) => side.evaluate((alle) => alle.filter((velger) => {
    const e = document.querySelector(`.rutepanel ${velger}`);
    if (!e) return true;
    const r = e.getBoundingClientRect();
    return r.height === 0 || r.top < -0.5 || r.bottom > innerHeight + 0.5
      || ![r.top + 2, r.top + r.height / 2, r.bottom - 2].every((y) => e.contains(document.elementFromPoint(r.left + r.width / 2, y)));
  }), velgere);

  test('tapped reindeer cell, level 2: danger, reindeer, chance, reasons and rule 10 without scrolling', async ({ page, vakt }, info) => {
    kunTelefon(info.project.name);
    const { data } = await apneFullt(page, vakt, TRE, { sti: `./#${VED}` });
    const panel = await trykk(page, data);
    // Reasons may be below the edge on the small phone.
    const liten = info.project.name.endsWith('-375x667');
    const maa = ['.farefelt', '.rp-villrein', '.sjanse-tall', ...(liten ? [] : ['.grunner']), '.fast-linje'];
    expect.soft(await usett(page, maa), 'not on the screen').toEqual([]);
    const plass = await panel.evaluate((p) => {
      const r = (v: string) => p.querySelector(v)!.getBoundingClientRect();
      return {
        hoyde: p.getBoundingClientRect().height, vindu: innerHeight,
        rekke: ['.farefelt', '.rp-villrein', '.sjanse-tall', '.grunner'].map((v) => r(v).top),
        lukk: r('.rp-lukk'), fare: r('.farefelt'),
      };
    });
    expect.soft(plass.rekke, 'danger, reindeer, chance, reasons').toEqual([...plass.rekke].sort((a, b) => a - b));
    expect.soft(Math.abs(plass.lukk.top - plass.fare.top), '«Lukk» stands on the row of the danger').toBeLessThan(24);
    expect.soft(plass.hoyde, 'the panel keeps its height').toBeLessThanOrEqual(Math.max(0.45 * plass.vindu, 288) + 2);
    await ordtest(page, data);
  });

  for (const [hva, fare, o] of [
    ['a tendency', (r: Region): Fareverdi => (r.id === 3023 ? utstedt(2, 'tendens') : TRE(r)), {}],
    ['rule 5', TRE, { bit: 128 }],
    ['an old warning', TRE, { gammel: true }],
  ] as const) {
    test(`tapped cell with ${hva}: the warning first, and the panel says when there is more`, async ({ page, vakt }, info) => {
      kunTelefon(info.project.name);
      const { data } = await apneFullt(page, vakt, fare, { ...o, sti: `./#${VED}` });
      const panel = await trykk(page, data);
      expect.soft(await usett(page, ['.farefelt', '.fast-linje']), 'not on the screen').toEqual([]);
      const rest = () => panel.evaluate((p) => {
        const rull = p.querySelector('.rp-rull') ?? p.closest('.kart-panel') ?? p;
        return rull.scrollHeight - rull.clientHeight - rull.scrollTop;
      });
      if (await rest() > 4) {
        expect(await usett(page, ['.rp-mer']), 'there is more below, and nothing says so').toEqual([]);
        await panel.locator('.rp-rull').evaluate((e) => e.scrollTo(0, e.scrollHeight));
        await expect(panel.locator('.rp-mer'), 'gone at the end').toHaveCount(0);
        expect(await usett(page, ['.rp-rull > :last-child', '.fast-linje']), 'the end can be reached').toEqual([]);
      } else {
        await expect(panel.locator('.rp-mer')).toHaveCount(0);
      }
      await ordtest(page, data);
    });
  }

  // ── A tap on «Kart» shows the map (must-fix 4) ──
  for (const valgt of [false, true]) {
    for (const gammel of [false, true]) {
      test(`a tap on Kart brings the map up, ${gammel ? '13 h old' : 'fresh'}${valgt ? ', with a place chosen' : ''}`, async ({ page, vakt }, info) => {
        kunTelefon(info.project.name);
        await apneFullt(page, vakt, TRE, { gammel, sti: valgt ? `./#${VED}` : './' });
        await expect(page.locator('#lista article.kort').first()).toBeVisible();
        await page.getByRole('button', { name: 'Kart', exact: true }).click();
        await ferdig(page);
        const malt = await page.evaluate(() => {
          const kart = document.querySelector('.kart-ramme')!.getBoundingClientRect();
          const ark = document.querySelector('.kartark')?.getBoundingClientRect();
          // A chosen place's card must not lie over the map.
          const bunn = Math.min(kart.bottom, innerHeight, ark && ark.top < kart.bottom ? ark.top : Infinity);
          return { velger: document.querySelector('.visvelger')!.getBoundingClientRect().top, andel: Math.max(0, bunn - Math.max(kart.top, 0)) / kart.height };
        });
        expect.soft(Math.abs(malt.velger), 'the Liste | Kart switch is at the top of the screen').toBeLessThanOrEqual(1);
        expect.soft(malt.andel, 'share of the map in view').toBeGreaterThanOrEqual(0.6);
      });
    }
  }

  test('a link to the map opens at the top, with the answer and its danger', async ({ page, vakt }, info) => {
    kunTelefon(info.project.name);
    await apneFullt(page, vakt, TRE);
    await ferdig(page);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    await expect(page.locator('.svar')).toBeInViewport();
  });
});
