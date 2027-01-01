// check:live, separate from `npm run check`: the published page, in a real browser, against the data files that very page
// load fetched. Optional argument: another base URL. `--na <time>` sets the browser's clock and the age reference, to try
// this script against a local build.
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { dagValg, FAST, lister, merkeTittel, NODLINJE, NODNUMMER, OSM_LENKE, svar, VENT_TEKST } from './lib/forventet.ts';
import { navneunntak, ren, samleTekst, sjekkTekster } from './lib/ord.ts';

const i = process.argv.indexOf('--na');
const na = i > -1 ? new Date(process.argv[i + 1] ?? '') : new Date();
const url = process.argv.slice(2).find((a, n, alle) => /^https?:/.test(a) && alle[n - 1] !== '--na') ?? 'https://mathiasukkelberg.github.io/snoboms/';
const { fase } = JSON.parse(readFileSync(new URL('./porter.json', import.meta.url), 'utf8'));
const tillatt = JSON.parse(readFileSync(new URL('./ord-tillatt.json', import.meta.url), 'utf8'));
const feil = [];
const merk = [];
let testet = 0;
/** One thing compared. */
const krev = (ok, tekst) => {
  testet++;
  if (!ok) feil.push(tekst);
  return ok;
};
const lik = (a, b, tekst) => krev(JSON.stringify(a) === JSON.stringify(b), `${tekst}: the page has ${JSON.stringify(a)}, the data give ${JSON.stringify(b)}`);

async function sjekk(nettleser) {
  const kontekst = await nettleser.newContext({
    locale: 'nb-NO', timezoneId: 'Europe/Oslo', viewport: { width: 390, height: 844 }, serviceWorkers: 'block',
    extraHTTPHeaders: { 'Cache-Control': 'no-cache' },
  });
  const side = await kontekst.newPage();
  if (i > -1) await side.clock.install({ time: na });
  const fremmede = [];
  const konsoll = [];
  const filer = {};
  side.on('request', (r) => { if (!r.url().startsWith(url) && !r.url().startsWith('data:')) fremmede.push(r.url()); });
  side.on('console', (m) => { if (m.type() === 'error') konsoll.push(m.text()); });
  side.on('pageerror', (e) => konsoll.push(String(e)));
  side.on('response', (r) => {
    const navn = /\/data\/(meta|steder|prognose|varsom|treff)\.json$/.exec(r.url())?.[1];
    if (navn) filer[navn] = r.json().catch((e) => ({ uleselig: e.message }));
  });

  const svaret = await side.goto(url, { waitUntil: 'networkidle', timeout: 45_000 });
  if (!krev(svaret?.status() === 200, `${url} answered ${svaret?.status()}`)) return;
  const linje = side.locator('footer [data-tekst="sikkerhet.fast"]');
  krev(ren(await linje.textContent({ timeout: 5000 }).catch(() => '')) === FAST, 'the SAFETY rule 10 line is missing or changed');
  const nod = side.locator(NODLINJE);
  krev(await nod.isVisible() && ren(await nod.textContent()) === NODNUMMER, 'the line with 112 is missing, hidden or changed');
  if (fase <= 4) {
    krev(await side.locator('meta[name="robots"][content*="noindex"]').count() === 0, 'noindex is still there after launch');
    krev(ren(await side.locator('body').innerText()).includes('Under utprøving'), 'the words "Under utprøving" are gone');
  }

  if (fase >= 1) {
    await side.locator('.forside').waitFor({ timeout: 15_000 });
    const d = {};
    for (const navn of ['meta', 'steder', 'prognose', 'varsom', 'treff']) {
      const innhold = await filer[navn];
      if (!krev(innhold !== undefined && !innhold.uleselig, `data/${navn}.json was not fetched or is not JSON`)) return;
      d[navn] = innhold;
    }
    const { meta } = d;
    krev(await side.locator(`footer a[href="${OSM_LENKE}"]`).isVisible(), 'no link to the OpenStreetMap credit page');
    krev(meta.fixture !== true, 'the published data are test data');
    const timer = (tid) => (na.getTime() - Date.parse(tid)) / 3_600_000;
    krev(timer(meta.kjort) >= -1 && timer(meta.kjort) < 14, `data are not newer than 14 h (run ${meta.kjort})`);
    for (const id of ['nve-gts', 'ecmwf', 'varsom', ...(fase >= 2 ? ['regobs'] : [])]) {
      const k = meta.kilder?.find((x) => x.id === id);
      if (!krev(typeof k?.ok === 'boolean', `source ${id} has no status`)) continue;
      // A new run with old data is old.
      krev(k.hentet !== null && timer(k.hentet) < 14, `source ${id} was last fetched ${k.hentet}`);
      if (!k.ok) merk.push(`source ${id} failed in this run: ${k.feil}`);
    }

    // The pipeline may leave out the areas or a profile rather than stop the run: then it shows here.
    if (fase >= 2.5) {
      const hent = async (fil) => {
        const r = await side.request.get(new URL(`data/${fil}`, url).href);
        return r.ok() ? r.json().catch(() => null) : null;
      };
      const omrader = await hent('omrader.json');
      krev(omrader?.kjort === meta.kjort && omrader.omrader.length > 0, 'data/omrader.json is missing, empty or from another run');
      for (const { id } of d.steder) {
        const profil = await hent(`profil/${id}.json`);
        if (!krev(profil?.kjort === meta.kjort && profil.dager.length > 0, `data/profil/${id}.json is missing, empty or from another run`)) break;
      }
    }

    const onske = new URL(side.url()).searchParams.get('dag');
    const { dager, valgt, iDag } = dagValg(d.prognose.dager, na, onske);
    lik(await side.locator('.forside .dagvelger button .dv-tall').allTextContents(), dager.map((x) => String(Number(x.slice(8)))), 'days in the picker');
    lik(await side.locator('.forside .dagvelger button[aria-pressed="true"] .dv-tall').textContent(), String(Number(valgt.slice(8))), 'chosen day');

    const l = lister(d, valgt, na);
    const s = svar(d, valgt, na);
    const h1 = ren(await side.locator('h1').textContent());
    if (s) {
      lik(h1, s.tekst, 'front page sentence');
      lik(await side.locator('section.svar .sjanse-tall').textContent(), `${s.rad.dag.sjanse}%`, 'the number beside it');
      const tittel = ren((await side.locator('section.svar .fm-tittel').textContent({ timeout: 5000 }).catch(() => '')) ?? '').replace(/^Snøskredfare: /, '');
      lik(tittel, merkeTittel(s.rad.dag.fare, s.rad.dag.vent), 'the danger beside the sentence');
      if (s.rad.dag.vent) lik(ren(await side.locator('section.svar .vent strong').textContent()), VENT_TEKST[s.rad.dag.vent], 'rule 5 beside the sentence');
    } else krev(/^(Ingen turer rangert|Dataene er for gamle|Ingen steder å vise)/.test(h1), `nothing is ranked, but the sentence is "${h1}"`);
    const ider = (velger) => side.$$eval(velger, (alle) => alle.map((k) => k.id));
    const fra = (rader) => rader.map((r) => r.sted.id);
    lik(await ider('#lista > article'), fra(l.turer.rangert), `the list for ${valgt}`);
    lik(await ider('section[aria-labelledby="urangert"] > article'), fra(l.turer.urangert), 'not ranked');
    krev(await ider('section[aria-labelledby="bratte"] > article').then((x) => x.length === 0), 'steep lines are shown without the switch');
    const bratte = [...l.bratte.rangert, ...l.bratte.urangert];
    if (bratte.length) {
      await side.getByRole('switch', { name: /^Vis bratte turer/ }).click();
      lik(await ider('section[aria-labelledby="bratte"] > article'), fra(bratte), 'the steep list');
    }
    console.log(`${iDag}: "${h1}", ${l.turer.rangert.length} ranked, ${l.turer.urangert.length} not, ${bratte.length} steep; run ${meta.kjort}`);
    const sitater = new Set();
    const samle = (v) => {
      if (typeof v === 'string') sitater.add(ren(v));
      else if (v && typeof v === 'object') Object.values(v).forEach(samle);
    };
    samle(d.varsom);
    const ord = sjekkTekster(await side.evaluate(samleTekst, undefined), tillatt, sitater, navneunntak(d.steder));
    krev(!ord.length, ord.join('\n'));
  }
  krev(!fremmede.length, `requests to other hosts: ${fremmede.join(', ')}`);
  krev(!konsoll.length, `errors in the console: ${konsoll.join(' | ')}`);
}

let nettleser;
try {
  nettleser = await chromium.launch();
  await sjekk(nettleser);
} catch (e) {
  feil.push(e.message.split('\n')[0]);
} finally {
  await nettleser?.close();
}

console.log(`TESTET: ${testet}`);
for (const m of merk) console.log(`NOTE ${m}`);
if (feil.length) {
  console.error(feil.join('\n'));
  process.exit(1);
}
console.log(`check:live OK: ${url}`);
