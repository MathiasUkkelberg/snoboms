// Budgets (TECH_SPEC): the list is readable within 2 s on a simulated 4G phone, and the first load of our own code and
// data is at most 250 kB over the wire. Data for 60 places, more than are published today.
import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import type { Datasett } from '../../scripts/lib/forventet.ts';
import { tjener } from '../../scripts/lib/tjener.ts';
import { les } from './hjelp.ts';

const DIST = fileURLToPath(new URL('../../dist', import.meta.url));
const STEDER = 60;

function stort(): Datasett {
  const d = les('normal');
  const antall = d.steder.length;
  const ut: Datasett = { ...d, steder: [], prognose: { ...d.prognose, steder: {} } };
  for (let i = 0; i < STEDER; i++) {
    const fra = d.steder[i % antall]!;
    const id = i < antall ? fra.id : `${fra.id}-${i}`;
    ut.steder.push({ ...fra, id, navn: i < antall ? fra.navn : `${fra.navn} ${i}` });
    ut.prognose.steder[id] = d.prognose.steder[fra.id]!;
  }
  return ut;
}

test('@liste readable within 2 s on slow 4G, at most 250 kB', async ({ page, browserName }, info) => {
  test.skip(!info.project.name.endsWith('-390x844'), 'a phone budget');
  const d = stort();
  const t = await tjener(DIST, Object.fromEntries(Object.entries(d).map(([k, v]) => [`${k}.json`, v])));
  try {
    // Only Chromium can slow the network down. WebKit still counts the bytes.
    if (browserName === 'chromium') {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Network.enable');
      // Slow 4G: 1.6 Mbit/s down, 750 kbit/s up, 150 ms round trip.
      await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 200_000, uploadThroughput: 93_750 });
    }
    await page.clock.install({ time: new Date('2026-12-31T16:00:00Z') });
    const start = Date.now();
    await page.goto(t.url);
    await expect(page.locator('#lista article.kort').first()).toBeVisible({ timeout: 15_000 });
    const sekunder = (Date.now() - start) / 1000;
    await page.waitForLoadState('networkidle');
    const byte = t.sendt.reduce((sum, x) => sum + x.byte, 0);
    console.log(`${info.project.name}: list after ${sekunder.toFixed(2)} s, ${(byte / 1000).toFixed(0)} kB in ${t.sendt.length} requests`);
    for (const navn of ['meta', 'steder', 'prognose', 'varsom', 'treff']) expect(t.sendt.map((x) => x.sti)).toContain(`/snoboms/data/${navn}.json`);
    expect(byte, 'first load, bytes over the wire').toBeLessThanOrEqual(250_000);
    if (browserName === 'chromium') expect(sekunder, 'seconds until the list can be read').toBeLessThanOrEqual(2);
  } finally {
    await t.lukk();
  }
});
