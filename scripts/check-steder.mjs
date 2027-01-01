// Gate check:steder. The evidence rules of spec phase-1 §5, as far as a script can judge them. It can't open a source:
// whether a page says what we use it for is the reviewer's job. `--mappe <dir>` checks other place files.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { personlenke, strenger } from './lib/lenker.mjs';
import { SCHEMAFIL } from './schema.mjs';

const rot = fileURLToPath(new URL('..', import.meta.url));
const i = process.argv.indexOf('--mappe');
const mappe = i > -1 ? resolve(process.argv[i + 1]) : join(rot, 'data-static');
// Phase 1: 12 tours and lifts in 4 regions. From phase 2.5 (2b, spec phase-2 §7): at least 80 approved places and 3 in each of
// the areas below. Of tours and lift-served the spec asks 45; review 2b-1 accepted 38, so the bar is 36, which leaves room to
// withdraw a place whose evidence fails. 45 and PHASES' 100 are printed as not met.
const fase = Number(process.env.SNOBOMS_FASE ?? JSON.parse(readFileSync(join(rot, 'scripts/porter.json'), 'utf8')).fase);
const BAR = fase >= 2.5 ? { turOgHeis: 36, malTurOgHeis: 45, regioner: 4, godkjent: 80, iHvertOmrade: 3, mal: 100 } : { turOgHeis: 12, regioner: 4 };
/** Varsom's regions by number; Sweden is its own area. */
const OMRADER = {
  Trollheimen: 3022, Romsdal: 3023, Sunnmøre: 3024, Jotunheimen: 3028, Helgeland: 3018, 'Nord-Trøndelag': 3019,
  'Sør-Trøndelag': 3020, 'Nord-Gudbrandsdalen': 3025, Sverige: null,
};
/** The hashes that are pages of their own (web/src/app/url.ts): "Treffer vi?", and "Om" to come. */
const SIDER = ['treffer-vi', 'om'];
const UTEN_BROYTING = 'Vi har ikke funnet bekreftet brøyting.';

const feil = [];
let testet = 0;
const les = (fil) => JSON.parse(readFileSync(join(mappe, fil), 'utf8'));
const fakta = les('steder.json');
const terreng = les('steder-terreng.json');

const ajv = new Ajv({ allErrors: true, strict: false });
ajv.addSchema(JSON.parse(readFileSync(SCHEMAFIL, 'utf8')), 'k');
for (const [navn, type, liste] of [['steder.json', 'StedFakta', fakta], ['steder-terreng.json', 'StedTerreng', terreng]]) {
  testet++;
  const sjekk = ajv.compile({ type: 'array', minItems: 1, items: { $ref: `k#/definitions/${type}` } });
  if (!sjekk(liste)) {
    for (const e of sjekk.errors.slice(0, 8)) feil.push(`${navn}: ${liste[Number(e.instancePath.split('/')[1])]?.id ?? ''} ${e.instancePath} ${e.message}`);
  }
}

const dobbelt = (liste) => liste.map((x) => x.id).filter((id, n, alle) => alle.indexOf(id) !== n);
for (const id of dobbelt(fakta)) feil.push(`${id}: twice in steder.json`);
for (const id of dobbelt(terreng)) feil.push(`${id}: twice in steder-terreng.json`);
const rader = new Map(terreng.map((t) => [t.id, t]));
for (const id of rader.keys()) if (!fakta.some((f) => f.id === id)) feil.push(`${id}: terrain row without a place`);

/** ut.no and dnt.no are one site. */
const sted_ = (url) => {
  const vert = new URL(url).hostname.replace(/^www\./, '');
  return vert === 'dnt.no' ? 'ut.no' : vert;
};

for (const f of fakta) {
  testet++;
  const krev = (ok, tekst) => {
    if (!ok) feil.push(`${f.id}: ${tekst}`);
  };
  krev(/^[a-z0-9-]+$/.test(f.id), 'the id must be a-z, 0-9 and hyphens (it goes into links and the archive)');
  krev(!SIDER.includes(f.id), 'this id is the address of a page, so a link to it would not open the place');
  // All statuses: the file is in a public repository.
  const lenker = [...(f.kilder ?? []).map((k) => k.url), ...(f.hensyn ?? []).map((h) => h.url), ...(f.stengt ?? []).map((s) => s.url), ...(f.anlegg ? [f.anlegg] : [])];
  for (const url of lenker) {
    krev(/^https?:\/\/\S+$/.test(url), `not an http(s) address: ${url}`);
    const grunn = personlenke(url);
    krev(!grunn, `${grunn}: ${url}`);
  }
  for (const [, tekst] of strenger(f)) krev(/^https?:/.test(tekst) || !/[\w.+-]+@[\w-]+\.[a-z]{2,}/i.test(tekst), 'an e-mail address');

  if (f.status === 'avvist') continue;
  const t = rader.get(f.id);
  krev(!!t, 'not rejected, but has no terrain row');
  if (t) {
    krev((t.varsomRegion === null) === (f.land === 'SE'), `Varsom region ${t.varsomRegion} with country ${f.land}`);
    krev(t.kjoretid === null || (t.kjoretid > 0 && t.kjoretid < 12), `driving time ${t.kjoretid} hours`);
    krev(t.skiHoyde?.[0] <= t.skiHoyde?.[1], 'skiHoyde is upside down');
  }
  if (f.status !== 'godkjent') continue;

  const kilder = (hva) => f.kilder.filter((k) => k.hva === hva).map((k) => k.url).filter((u) => /^https?:\/\/\S+$/.test(u));
  for (const hva of ['navn', 'vinterski', 'type', 'parkering', 'restriksjon']) krev(kilder(hva).length > 0, `approved without a "${hva}" source`);
  const ski = [...new Set(kilder('vinterski'))];
  const nettsteder = new Set(ski.map(sted_));
  krev(nettsteder.size >= 2, `approved with ski sources from ${nettsteder.size} site(s): ${[...nettsteder].join(', ')}`);
  if (nettsteder.has('regobs.no')) krev(ski.filter((u) => sted_(u) === 'regobs.no').length >= 2, 'Regobs counts only with two or more registrations');
  for (const hva of ['type', 'parkering']) krev(!kilder(hva).some((u) => sted_(u) === 'regobs.no'), `Regobs is never evidence for ${hva}`);
  krev(!!f.parkering, 'approved without parking');
  if (f.parkering) {
    const { lat, lon, tekst } = f.parkering;
    krev(lat > 55 && lat < 72 && lon > 4 && lon < 32, `parking at ${lat}, ${lon} is not in Norway or Sweden`);
    krev(!!tekst?.nb?.trim() && !!tekst?.en?.trim(), 'parking needs a text in both languages');
    if (/Parkeringsbevis: C/.test(f.merknad ?? '')) krev(tekst?.nb?.includes(UTEN_BROYTING), `parking evidence C, but the text doesn't say "${UTEN_BROYTING}"`);
  }
  krev(/^\d{4}-\d{2}-\d{2}$/.test(f.kontrollert ?? ''), 'approved without the date it was checked');
}

const vist = fakta.filter((f) => f.status === 'godkjent' && (f.type === 'tur' || f.type === 'heis'));
const omrader = new Set(vist.map((f) => f.omrade));
testet++;
if (vist.length < BAR.turOgHeis || omrader.size < BAR.regioner) {
  feil.push(`the bar is ${BAR.turOgHeis} approved tur and heis places in ${BAR.regioner} regions, here ${vist.length} in ${omrader.size}`);
}
const godkjente = fakta.filter((f) => f.status === 'godkjent');
if (BAR.godkjent) {
  testet++;
  if (godkjente.length < BAR.godkjent) feil.push(`the bar is ${BAR.godkjent} approved places, here ${godkjente.length}`);
  for (const [navn, region] of Object.entries(OMRADER)) {
    testet++;
    const n = godkjente.filter((f) => (region === null ? f.land === 'SE' : rader.get(f.id)?.varsomRegion === region)).length;
    if (n < BAR.iHvertOmrade) feil.push(`${navn}: ${n} approved places, the spread asks for ${BAR.iHvertOmrade}`);
  }
}

console.log(`TESTET: ${testet}`);
if (feil.length) {
  console.error(feil.slice(0, 60).join('\n'));
  process.exit(1);
}
console.log(`${fakta.length} places, ${godkjente.length} approved, ${vist.length} tur/heis in ${omrader.size} regions`);
if (BAR.malTurOgHeis && vist.length < BAR.malTurOgHeis) console.log(`${BAR.malTurOgHeis} not met: ${vist.length}`);
if (BAR.mal && godkjente.length < BAR.mal) console.log(`${BAR.mal} not met: ${godkjente.length}`);
