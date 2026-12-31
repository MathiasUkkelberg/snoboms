// Screenshots of the built page for the review: `node scripts/skjermbilder.mjs <out dir>`. Three sizes, light and dark,
// with saved and made-up data. `--live` shows dist/data/ as it was built, with the real clock. Not a gate.
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { tjener } from './lib/tjener.ts';

const rot = fileURLToPath(new URL('..', import.meta.url));
const ut = resolve(process.argv[2] ?? 'skjermbilder');
const live = process.argv.includes('--live');
mkdirSync(ut, { recursive: true });

const json = (sti) => JSON.parse(readFileSync(join(rot, 'tests/fixtures/web', sti), 'utf8'));
const les = (sett) => Object.fromEntries(['meta', 'steder', 'prognose', 'varsom', 'treff'].map((n) => [`${n}.json`, json(`${sett}/${n}.json`)]));
/** Only these places. */
const bare = (d, ...ider) => {
  d['steder.json'] = d['steder.json'].filter((s) => ider.includes(s.id));
  d['prognose.json'].steder = Object.fromEntries(ider.map((id) => [id, d['prognose.json'].steder[id]]));
  return d;
};
/** The synthetic set has no "what is not proven" texts, and the picture should look like the page. */
const syntetisk = (...ider) => {
  const d = bare(les('sikkerhet'), ...ider);
  d['treff.json'] = json('normal/treff.json');
  return d;
};

const NORMAL = '2026-12-31T16:00:00Z';
const SYNT = '2026-12-31T12:00:00Z';
const bratte = async (side) => {
  await side.getByRole('switch').click();
  await side.locator('section[aria-labelledby="bratte"]').evaluate((e) => e.scrollIntoView());
};
const STORRELSER = [[375, 667], [390, 844], [1440, 900]];
const ALLE = { storrelser: STORRELSER, temaer: ['light', 'dark'] };
const TELEFON = { storrelser: [[390, 844]], temaer: ['light', 'dark'] };

const BILDER = live
  ? [
      { navn: 'live-forside', ...ALLE },
      { navn: 'live-hele', ...TELEFON, hele: true },
      { navn: 'live-bratte', ...TELEFON, gjor: bratte },
    ]
  : [
      { navn: 'forside', data: () => les('normal'), na: NORMAL, ...ALLE },
      { navn: 'forside-hele', data: () => les('normal'), na: NORMAL, ...TELEFON, hele: true },
      { navn: 'faregrad-3', data: () => syntetisk('varslet-3-tur'), na: SYNT, ...ALLE },
      { navn: 'vent-nysno-og-vind', data: () => syntetisk('vent-nysno-og-vind-tur', 'b-region-tur', 'sverige-tur'), na: SYNT, ...TELEFON, hele: true },
      { navn: 'faregrad-4-og-mangler', data: () => syntetisk('ikke-vurdert-tur', 'varslet-4-tur', 'mangler-tur'), na: SYNT, ...TELEFON, hele: true },
      { navn: 'bratte', data: () => les('normal'), na: NORMAL, ...ALLE, gjor: bratte },
      { navn: 'gamle-data-13t', data: () => les('normal'), na: '2027-01-01T04:45:00Z', ...ALLE },
      { navn: 'skjult-31t', data: () => les('normal'), na: '2027-01-01T22:45:00Z', ...TELEFON },
      {
        navn: 'kort-apnet', data: () => les('normal'), na: NORMAL, ...TELEFON, hele: true,
        gjor: async (side) => {
          await side.locator('#lista article summary').first().click();
          await side.locator('#lista article .kort-inne h3').first().waitFor();
        },
      },
      { navn: 'ingen-data', data: () => ({}), na: NORMAL, ...TELEFON },
    ];

const nettleser = await chromium.launch();
let antall = 0;
try {
  for (const b of BILDER) {
    const t = await tjener(join(rot, 'dist'), live ? null : b.data());
    for (const [bredde, hoyde] of b.storrelser) {
      for (const tema of b.temaer) {
        const kontekst = await nettleser.newContext({
          locale: 'nb-NO', timezoneId: 'Europe/Oslo', viewport: { width: bredde, height: hoyde }, colorScheme: tema,
        });
        const side = await kontekst.newPage();
        if (!live) await side.clock.install({ time: new Date(b.na) });
        await side.goto(t.url, { waitUntil: 'networkidle' });
        await side.locator(b.navn === 'ingen-data' ? '.feil' : '.forside').waitFor();
        await b.gjor?.(side);
        await side.screenshot({ path: join(ut, `${b.navn}-${bredde}-${tema === 'light' ? 'lys' : 'mork'}.png`), fullPage: b.hele ?? false });
        antall++;
        await kontekst.close();
      }
    }
    await t.lukk();
  }
} finally {
  await nettleser.close();
}
console.log(`${antall} screenshots in ${ut}`);
