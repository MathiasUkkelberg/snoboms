// Budgets (phase-2 criterion 8) on a simulated slow 4G phone. The list: readable within 2 s, at most 250 kB over the wire for
// our own code and data, with every approved place. The map: usable within 4 s, cell colours within 8 s, on a full-size
// made-up scan.
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Datasett, StedData } from '../../scripts/lib/forventet.ts';
import { fulltSkann, medRegioner } from '../../scripts/lib/skann.ts';
import { tjener } from '../../scripts/lib/tjener.ts';
import { farget, les } from './hjelp.ts';

const DIST = fileURLToPath(new URL('../../dist', import.meta.url));
const NA = '2026-12-31T16:00:00Z';
const fil = <T>(navn: string): T => JSON.parse(readFileSync(new URL(`../../data-static/${navn}.json`, import.meta.url), 'utf8')) as T;

/** Every approved place as it is published, with a forecast borrowed from a fixture place of the same type. */
function stort(): Datasett {
  const d = les('normal');
  const terreng = new Map(fil<{ id: string }[]>('steder-terreng').map((r) => [r.id, r]));
  const godkjente = fil<(StedData & { status: string })[]>('steder').filter((s) => s.status === 'godkjent');
  const felt = Object.keys(d.steder[0]!);
  const ut: Datasett = { ...d, steder: [], prognose: { ...d.prognose, steder: {} } };
  for (const s of godkjente) {
    const alt: Record<string, unknown> = { ...s, ...terreng.get(s.id) };
    const mal = d.steder.find((x) => x.type === s.type) ?? d.steder[0]!;
    ut.steder.push(Object.fromEntries(Object.entries(alt).filter(([k]) => felt.includes(k))) as unknown as StedData);
    ut.prognose.steder[s.id] = d.prognose.steder[mal.id]!;
  }
  return ut;
}
const filer = (d: Datasett): Record<string, unknown> => Object.fromEntries(Object.entries(d).map(([k, v]) => [`${k}.json`, v]));

/** Slow 4G: 1.6 Mbit/s down, 750 kbit/s up, 150 ms round trip. Only Chromium can slow the network down. */
async function treg(page: Page): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750 });
}

test('@liste readable within 2 s on slow 4G, at most 250 kB', async ({ page, browserName }, info) => {
  test.skip(!info.project.name.endsWith('-390x844'), 'a phone budget');
  const d = stort();
  const t = await tjener(DIST, Object.fromEntries(Object.entries(d).map(([k, v]) => [`${k}.json`, v])));
  try {
    // WebKit still counts the bytes.
    if (browserName === 'chromium') await treg(page);
    await page.clock.install({ time: new Date(NA) });
    const start = Date.now();
    await page.goto(t.url);
    await expect(page.locator('#lista article.kort').first()).toBeVisible({ timeout: 15_000 });
    const sekunder = (Date.now() - start) / 1000;
    await page.waitForLoadState('networkidle');
    const byte = t.sendt.reduce((sum, x) => sum + x.byte, 0);
    console.log(`${info.project.name}: ${d.steder.length} places, list after ${sekunder.toFixed(2)} s, ${(byte / 1000).toFixed(0)} kB in ${t.sendt.length} requests`);
    for (const navn of ['meta', 'steder', 'prognose', 'varsom', 'treff']) expect(t.sendt.map((x) => x.sti)).toContain(`/snoboms/data/${navn}.json`);
    expect(byte, 'first load, bytes over the wire').toBeLessThanOrEqual(250_000);
    if (browserName === 'chromium') expect(sekunder, 'seconds until the list can be read').toBeLessThanOrEqual(2);
  } finally {
    await t.lukk();
  }
});

test('@kart usable within 4 s and coloured within 8 s on slow 4G, full-size scan', async ({ page }, info) => {
  test.setTimeout(90_000);
  test.skip(info.project.name !== 'chromium-390x844', 'a phone budget, and only Chromium can slow the network down');
  const d = stort();
  const skann = fulltSkann(DIST, d.meta.kjort, d.prognose.dager);
  const t = await tjener(DIST, { ...filer({ ...d, varsom: medRegioner(d.varsom, skann.regioner) }), ...skann.filer, 'obs.json': { kjort: d.meta.kjort, observasjoner: [] } });
  try {
    await treg(page);
    await page.clock.install({ time: new Date(NA) });
    const start = Date.now();
    const sek = () => (Date.now() - start) / 1000;
    await page.goto(`${t.url}?vis=kart`);
    // Usable: the map is there and a place on it takes a tap.
    // The places lie close at this zoom: take one whose own centre is on top, as a thumb would have to.
    const ledig = () => page.$$eval('.kart .maplibregl-marker button[data-type]', (alle) => alle.findIndex((k) => {
      const r = k.getBoundingClientRect();
      return k.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }));
    await expect.poll(ledig, { timeout: 20_000 }).toBeGreaterThanOrEqual(0);
    const symbol = page.locator('.kart .maplibregl-marker button[data-type]').nth(await ledig());
    const navn = await symbol.getAttribute('aria-label');
    await symbol.click({ timeout: 20_000 });
    await expect(page.locator(`.kart .maplibregl-marker button[aria-label="${navn}"]`)).toHaveAttribute('aria-pressed', 'true');
    const brukbart = sek();
    // Coloured: snow colours on the painted map, not only a source that was added.
    await expect(page.locator('.kart')).toHaveAttribute('data-snolag', /^\d{4}-/, { timeout: 20_000 });
    await expect.poll(() => farget(page), { timeout: 20_000, intervals: [100] }).toBeGreaterThan(2000);
    const farger = sek();
    const byte = t.sendt.reduce((sum, x) => sum + x.byte, 0);
    console.log(`${skann.antall} cells: map usable after ${brukbart.toFixed(2)} s, colours after ${farger.toFixed(2)} s, ${(byte / 1000).toFixed(0)} kB in ${t.sendt.length} requests`);
    expect(t.sendt.some((x) => x.sti.endsWith('.bin') && x.sti.includes('/celler/')), 'a day of cells was fetched').toBe(true);
    expect(brukbart, 'seconds until the map is usable').toBeLessThanOrEqual(4);
    expect(farger, 'seconds until the colours are there').toBeLessThanOrEqual(8);
  } finally {
    await t.lukk();
  }
});
