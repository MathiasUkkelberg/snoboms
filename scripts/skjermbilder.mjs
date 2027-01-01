// Screenshots of the built page for the review: `node scripts/skjermbilder.mjs <out dir>`. Three sizes, light and dark,
// with saved and made-up data. `--live` shows dist/data/ as it was built, with the real clock. `--kun a,b` takes only the
// pictures with these names. Not a gate.
// Pictures named `syntetisk` draw invented chances over the real cells: they show the map, not any snow.
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { fulltSett } from './lib/fullsett.ts';
import { fulltSkann, medRegioner } from './lib/skann.ts';
import { tjener } from './lib/tjener.ts';

const rot = fileURLToPath(new URL('..', import.meta.url));
const ut = resolve(process.argv[2] ?? 'skjermbilder');
const live = process.argv.includes('--live');
mkdirSync(ut, { recursive: true });

const json = (sti) => JSON.parse(readFileSync(join(rot, 'tests/fixtures/web', sti), 'utf8'));
const les = (sett) => Object.fromEntries(['meta', 'steder', 'prognose', 'varsom', 'treff'].map((n) => [`${n}.json`, json(`${sett}/${n}.json`)]));
/** The normal set with the areas, the observations and every place's snow profile, as a pipeline run writes them. */
const normal2b = () => {
  const d = les('normal');
  return {
    ...d, 'omrader.json': json('normal/omrader.json'), 'obs.json': json('normal/obs.json'),
    ...Object.fromEntries(d['steder.json'].map((s) => [`profil/${s.id}.json`, json(`normal/profil/${s.id}.json`)])),
  };
};
const modus = (navn) => async (side) => {
  await side.locator('.forside .modus button', { hasText: navn }).click();
  await side.locator('.forside .modus').evaluate((e) => e.scrollIntoView());
};
const sideKlar = async (side) => {
  await side.locator('.stedet .profil-full').waitFor();
  await side.waitForTimeout(500);
};
const varselet = async (side) => {
  await sideKlar(side);
  await side.locator('.side-fare summary').click();
};
const neste = async (side) => {
  await side.locator('.neste .omrade').first().waitFor();
  await side.locator('.neste').evaluate((e) => e.scrollIntoView());
};
const helga = async (side) => {
  await side.locator('.forside .dagvelger .dv-helg').click();
};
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

/** Made up: rain on snow in the forest only, on a place that Stormdag puts first, and on one in Sweden. */
const skogregn = () => {
  const d = syntetisk('varslet-1-tur', 'sverige-tur');
  for (const [id, p] of Object.entries(d['prognose.json'].steder)) {
    for (const dag of p.dager) {
      Object.assign(dag, { vent: null, ventSkog: 'regn-pa-sno' });
      dag.modus.stormdag = id === 'varslet-1-tur' ? 90 : 60;
    }
  }
  return d;
};
/** Made up: every area says rule 5 tomorrow. */
const omradeVent = () => {
  const d = normal2b();
  const o = structuredClone(d['omrader.json']);
  for (const omrade of o.omrader) omrade.dager[1].vent = 'nysno-og-vind';
  return { ...d, 'omrader.json': o };
};

/** "Treffer vi?" as it will look with ratings to count: the forecast hits and the misses are made up. */
const treffFull = () => {
  const d = les('normal');
  const rad = (dagerFrem, n, andelRett, losSnoAvvikCm, losSnoDager) => ({ dagerFrem, n, andelRett, losSnoAvvikCm, losSnoDager });
  const bom = (dato, sted, sagt, fore) => ({ dato, varsletDato: dato, sted, sagt, fore, forklaring: null, lenke: 'https://www.regobs.no/' });
  d['treff.json'] = {
    ...d['treff.json'], varsler: [rad(0, 212, 68, null, 40), rad(1, 190, 66, 2.1, 39), rad(3, 141, 61, 4.7, 37), rad(8, 49, null, null, 6)],
    bom: [bom('2026-12-30', 'Eksempeltinden', 82, 1), bom('2026-12-29', 'Østre Blåbærhøa med et svært langt navn', 28, 5)],
  };
  return d;
};

const NORMAL = '2026-12-31T16:00:00Z';
/** Today's button: after 17:00 the page starts on tomorrow. */
const iDag = (del) => async (side) => {
  await side.locator(`${del} .dagvelger button`, { hasText: 'I dag' }).click();
};
/** The normal set over the full-size scan. `farer` gives the regions these warnings in turn. */
const medKart = (farer, skann = true) => () => {
  const d = les('normal');
  const s = fulltSkann(join(rot, 'dist'), d['meta.json'].kjort, d['prognose.json'].dager);
  d['varsom.json'] = medRegioner(d['varsom.json'], s.regioner);
  if (farer) {
    d['varsom.json'] = structuredClone(d['varsom.json']);
    d['varsom.json'].regioner.forEach((r, i) => r.dager.forEach((dag) => Object.assign(dag.fare, farer[i % farer.length])));
  }
  return { ...d, 'obs.json': { ...json('normal/obs.json'), kjort: d['meta.json'].kjort }, ...(skann ? s.filer : {}) };
};
const utstedt = (niva) => ({ status: 'varslet', niva, publisert: '2026-12-31T14:36:39Z' });
const FARER = [utstedt(2), utstedt(3), utstedt(4), { status: 'ikke-vurdert', niva: null, publisert: null }];
/** Every approved place and all regions, with invented warnings: A regions level 2 (Trollheimen 1), or five statuses. */
const fullt = (fem = false) => () => {
  const d = Object.fromEntries(['meta', 'steder', 'prognose', 'varsom', 'treff'].map((n) => [n, json(`normal/${n}.json`)]));
  const ikke = { status: 'ikke-vurdert', niva: null, publisert: null };
  const tre = (r) => (r.id === 3023 || r.id === 3024 ? utstedt(2) : r.id === 3022 ? utstedt(1) : ikke);
  const farer = (r) => (r.id === 3023 ? utstedt(4) : r.id === 3024 ? utstedt(3) : r.id === 3018 ? utstedt(2)
    : r.id === 3022 ? { ...utstedt(2), status: 'tendens' } : ikke);
  const f = fulltSett(join(rot, 'dist'), d, fem ? farer : tre);
  return {
    ...Object.fromEntries(Object.entries(f.data).map(([k, v]) => [`${k}.json`, v])),
    'obs.json': { ...json('normal/obs.json'), kjort: d.meta.kjort }, ...f.skann.filer,
  };
};
const paaKart = async (side) => {
  await side.getByRole('button', { name: 'Kart', exact: true }).click();
  await side.locator('.kart[data-snolag] .maplibregl-canvas').waitFor();
  await side.waitForTimeout(2500);
};
/** A tap on the wild reindeer cell in Romsdal that the review used, from a map opened on Storhesten (zoom 9). */
const reinsdyr = async (side) => {
  await side.locator('.side-tilbake').click();
  await paaKart(side);
  const symbol = side.locator('.kart .maplibregl-marker button[aria-pressed="true"]');
  const piksel = (lon, lat) => [(lon + 180) / 360 * 512 * 2 ** 9, (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 512 * 2 ** 9];
  const sted = json('../../../data-static/steder.json').find((s) => s.id === 'storhesten');
  const [x, y] = piksel(7.7505, 62.4518), [sx, sy] = piksel(sted.lon, sted.lat);
  const mal = async () => {
    const r = await symbol.boundingBox();
    return { x: r.x + r.width / 2 + x - sx, y: r.y + r.height / 2 + y - sy };
  };
  const under = (await mal()).y - (side.viewportSize().height - 10);
  if (under > 0) await side.evaluate((dy) => scrollBy(0, dy), under + 40);
  const punkt = await mal();
  await side.mouse.click(punkt.x, punkt.y);
  await side.locator('.rutepanel .rp-villrein').waitFor();
  await side.waitForTimeout(800);
};
const kartet = async (side) => {
  await side.locator('.kart[data-snolag] .maplibregl-canvas').waitFor();
  await side.waitForTimeout(2500);
  await side.locator('.kart-ramme').evaluate((e) => e.scrollIntoView());
};
const innZoomet = async (side) => {
  await kartet(side);
  for (let i = 0; i < 4; i++) {
    await side.getByRole('button', { name: 'Zoom inn' }).click();
    await side.waitForTimeout(600);
  }
  await side.waitForTimeout(1500);
};
const trykket = async (side) => {
  await kartet(side);
  // A spot where the map itself is on top: not a place, a badge or a button.
  await side.locator('.kart-flate').scrollIntoViewIfNeeded();
  const punkter = await side.$eval('.kart-flate', (f) => {
    const r = f.getBoundingClientRect(), ut = [];
    for (const dy of [0.5, 0.6, 0.4, 0.7, 0.3]) {
      for (const dx of [0.5, 0.4, 0.6, 0.3, 0.7]) {
        if (document.elementFromPoint(r.x + r.width * dx, r.y + r.height * dy)?.matches('canvas')) ut.push({ x: r.width * dx, y: r.height * dy });
      }
    }
    return ut;
  });
  for (const position of punkter) {
    await side.locator('.kart-flate').click({ position, force: true });
    await side.waitForTimeout(200);
    if (await side.locator('.rutepanel .sjanse-tall').count()) break;
  }
  await side.locator('.rutepanel').first().evaluate((e) => e.scrollIntoView());
};
const SYNT = '2026-12-31T12:00:00Z';
const bratte = async (side) => {
  await side.getByRole('switch', { name: /^Vis bratte turer/ }).click();
  await side.locator('section[aria-labelledby="bratte"]').evaluate((e) => e.scrollIntoView());
};
const STORRELSER = [[375, 667], [390, 844], [1440, 900]];
const ALLE = { storrelser: STORRELSER, temaer: ['light', 'dark'] };
const TELEFON = { storrelser: [[390, 844]], temaer: ['light', 'dark'] };
const SMAL = { storrelser: [[320, 640]], temaer: ['light', 'dark'] };
const TELEFONER = { storrelser: [[375, 667], [390, 844]], temaer: ['light', 'dark'] };

const BILDER = live
  ? [
      { navn: 'live-forside', ...ALLE },
      { navn: 'live-hele', ...TELEFON, hele: true },
      { navn: 'live-bratte', ...TELEFON, gjor: bratte },
    ]
  : [
      { navn: 'forside', data: () => les('normal'), na: NORMAL, ...ALLE },
      { navn: 'forside-hele', data: normal2b, na: NORMAL, ...TELEFON, hele: true },
      { navn: 'neste-dager', data: normal2b, na: NORMAL, gjor: neste, ...ALLE },
      { navn: 'stedsside', data: normal2b, na: NORMAL, sti: '#kyrkjetaket', gjor: sideKlar, ...ALLE },
      { navn: 'stedsside-hele', data: normal2b, na: NORMAL, sti: '#kyrkjetaket', gjor: sideKlar, ...TELEFONER, hele: true },
      { navn: 'stedsside-varsel', data: normal2b, na: NORMAL, sti: '#kyrkjetaket', gjor: varselet, ...TELEFON, hele: true },
      { navn: 'modus-blatur', data: normal2b, na: NORMAL, gjor: modus('Blåtur'), ...TELEFON },
      { navn: 'modus-stormdag', data: normal2b, na: NORMAL, gjor: modus('Stormdag'), ...TELEFON },
      { navn: 'stormdag-skogregn-syntetisk', data: skogregn, na: SYNT, gjor: modus('Stormdag'), ...TELEFON },
      { navn: 'stormdag-skogregn-stedsside-syntetisk', data: skogregn, na: SYNT, sti: '?modus=stormdag#varslet-1-tur', gjor: async (side) => { await side.locator('.stedet .side-fare').waitFor(); }, ...TELEFON },
      { navn: 'omrade-vent-syntetisk', data: omradeVent, na: NORMAL, gjor: neste, ...TELEFON },
      { navn: 'treffer-nesten-tom', data: () => les('normal'), na: NORMAL, sti: '#treffer-vi', ...TELEFON, hele: true },
      { navn: 'treffer-full-oppdiktet', data: treffFull, na: NORMAL, sti: '#treffer-vi', ...ALLE },
      { navn: 'treffer-full-oppdiktet-hele', data: treffFull, na: NORMAL, sti: '#treffer-vi', ...TELEFON, hele: true },
      { navn: 'treffer-engelsk-oppdiktet', data: treffFull, na: NORMAL, sti: '?lang=en#treffer-vi', ...TELEFON, hele: true },
      { navn: 'helga', data: normal2b, na: NORMAL, gjor: helga, ...TELEFON, hele: true },
      { navn: 'filter-tomt', data: normal2b, na: NORMAL, sti: '?kjoretid=1&type=heis', ...TELEFON },
      { navn: 'engelsk', data: normal2b, na: NORMAL, sti: '?lang=en', ...TELEFON, hele: true },
      { navn: 'engelsk-stedsside', data: normal2b, na: NORMAL, sti: '?lang=en#kyrkjetaket', gjor: sideKlar, ...TELEFON, hele: true },
      { navn: 'stedsside-31t', data: normal2b, na: '2027-01-01T22:45:00Z', sti: '#kyrkjetaket', gjor: sideKlar, ...TELEFON, hele: true },
      { navn: 'faregrad-3', data: () => syntetisk('varslet-3-tur'), na: SYNT, ...ALLE },
      { navn: 'vent-nysno-og-vind', data: () => syntetisk('vent-nysno-og-vind-tur', 'b-region-tur', 'sverige-tur'), na: SYNT, ...TELEFON, hele: true },
      { navn: 'faregrad-4-og-mangler', data: () => syntetisk('ikke-vurdert-tur', 'varslet-4-tur', 'mangler-tur'), na: SYNT, ...TELEFON, hele: true },
      { navn: 'bratte', data: () => les('normal'), na: NORMAL, ...ALLE, gjor: bratte },
      { navn: 'gamle-data-13t', data: () => les('normal'), na: '2027-01-01T04:45:00Z', ...ALLE },
      { navn: 'skjult-31t', data: () => les('normal'), na: '2027-01-01T22:45:00Z', ...TELEFON },
      { navn: 'ingen-data', data: () => ({}), na: NORMAL, ...TELEFON },
      { navn: 'kart-syntetisk', data: medKart(), na: NORMAL, sti: '?vis=kart', gjor: kartet, ...ALLE },
      { navn: 'kart-faregrader-syntetisk', data: medKart(FARER), na: NORMAL, sti: '?vis=kart', gjor: kartet, ...TELEFON },
      { navn: 'kart-zoomet-syntetisk', data: medKart(), na: NORMAL, sti: '?vis=kart', gjor: innZoomet, ...TELEFON },
      { navn: 'kart-trykk-syntetisk', data: medKart([utstedt(2)]), na: NORMAL, sti: '?vis=kart', gjor: trykket, ...TELEFON, hele: true },
      { navn: 'kart-13t-syntetisk', data: medKart(), na: '2027-01-01T04:45:00Z', sti: '?vis=kart', gjor: kartet, ...TELEFON },
      { navn: 'kart-31t-syntetisk', data: medKart(), na: '2027-01-01T22:45:00Z', sti: '?vis=kart', gjor: kartet, ...TELEFON },
      { navn: 'alle-kart', data: fullt(), na: NORMAL, gjor: paaKart, ...TELEFONER },
      { navn: 'alle-kart-fem-statuser', data: fullt(true), na: NORMAL, gjor: paaKart, ...TELEFONER },
      { navn: 'alle-kart-13t', data: fullt(), na: '2027-01-01T04:45:00Z', gjor: paaKart, ...TELEFONER },
      { navn: 'alle-trykk-reinsdyr', data: fullt(), na: NORMAL, sti: '#storhesten', gjor: reinsdyr, ...TELEFONER },
      { navn: 'alle-trykk-reinsdyr-13t', data: fullt(), na: '2027-01-01T04:45:00Z', sti: '#storhesten', gjor: reinsdyr, ...TELEFONER },
      { navn: 'om', data: () => les('normal'), na: NORMAL, sti: '#om', ...TELEFON, hele: true },
      { navn: 'om-engelsk', data: () => les('normal'), na: NORMAL, sti: '?lang=en#om', ...TELEFON, hele: true },
      { navn: 'gammelt-varsel-31t-syntetisk', data: () => syntetisk('tendens-1-tur', 'varslet-3-tur'), na: '2027-01-01T22:45:00Z', gjor: iDag('.forside'), ...TELEFON, hele: true },
      { navn: 'gammelt-varsel-31t-stedsside-syntetisk', data: () => syntetisk('tendens-1-tur'), na: '2027-01-01T22:45:00Z', sti: '#tendens-1-tur', gjor: iDag('.stedet'), ...TELEFON },
      { navn: 'alle-kart-31t', data: fullt(), na: '2027-01-01T22:45:00Z', gjor: paaKart, ...TELEFONER },
      { navn: 'alle-kart-320', data: fullt(), na: NORMAL, gjor: paaKart, ...SMAL },
      { navn: 'alle-kart-320-13t', data: fullt(), na: '2027-01-01T04:45:00Z', gjor: paaKart, ...SMAL },
      { navn: 'alle-kart-320-31t', data: fullt(), na: '2027-01-01T22:45:00Z', gjor: paaKart, ...SMAL },
      { navn: 'forside-320', data: () => les('normal'), na: NORMAL, ...SMAL },
      { navn: 'helga-320', data: normal2b, na: NORMAL, gjor: helga, ...SMAL },
      { navn: 'kart-ikke-klar', data: medKart(null, false), na: NORMAL, sti: '?vis=kart', gjor: kartet, ...TELEFON },
    ];

const kun = process.argv.includes('--kun') ? process.argv[process.argv.indexOf('--kun') + 1].split(',') : null;
const valgt = kun ? BILDER.filter((b) => kun.includes(b.navn)) : BILDER;
if (!valgt.length) throw new Error(`no picture called ${kun}`);
const nettleser = await chromium.launch();
let antall = 0;
try {
  for (const b of valgt) {
    const t = await tjener(join(rot, 'dist'), live ? null : b.data());
    for (const [bredde, hoyde] of b.storrelser) {
      for (const tema of b.temaer) {
        const kontekst = await nettleser.newContext({
          locale: 'nb-NO', timezoneId: 'Europe/Oslo', viewport: { width: bredde, height: hoyde }, colorScheme: tema, serviceWorkers: 'block',
        });
        const side = await kontekst.newPage();
        if (!live) await side.clock.install({ time: new Date(b.na) });
        await side.goto(`${t.url}${b.sti ?? ''}`, { waitUntil: 'networkidle' });
        const klar = b.navn === 'ingen-data' ? '.feil' : b.sti?.endsWith('#om') ? '.tekstside .om' : b.sti?.includes('#treffer-vi') ? '.tekstside .tv' : b.sti?.includes('#') ? '.stedet' : '.forside';
        await side.locator(klar).waitFor();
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
