// Gate check:kontrakt. Schema up to date, fixtures valid, illegal cases rejected. `--data <dir>` checks pipeline output instead,
// `--arkiv <file>` an archive file before it is committed. Both may be given.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
import { CELLE_FOR, CELLE_MANGLER, CELLE_MOT, celleRegion, SVERIGE } from '../web/src/contracts.ts';
import { alleFiler } from './lib/filer.ts';
import { lagSchema, SCHEMAFIL } from './schema.mjs';

const rot = fileURLToPath(new URL('..', import.meta.url));
const feil = [];
let testet = 0;

const schema = JSON.parse(readFileSync(SCHEMAFIL, 'utf8'));
testet++;
if (readFileSync(SCHEMAFIL, 'utf8') !== lagSchema()) feil.push('schema/kontrakt.schema.json is out of date: run npm run schema');

const ajv = new Ajv({ allErrors: true, strict: false });
ajv.addSchema(schema, 'k');
const TYPER = { meta: 'Meta', prognose: 'Prognose', varsom: 'VarsomFil', obs: 'ObsFil', treff: 'Treff', celler: 'CellerMeta', omrader: 'OmraderFil', profil: 'Profil', steder: 'Sted' };
/** What a pipeline run must write. A missing treff.json would otherwise pass unnoticed. */
const UTDATA = ['meta.json', 'steder.json', 'prognose.json', 'varsom.json', 'treff.json', 'obs.json', 'omrader.json'];
// A file of places is a list. contracts.ts has no root type for it, so it is read as Sted[].
ajv.addSchema({ type: 'array', items: { $ref: 'k#/definitions/Sted' } }, 'stedliste');
const validator = (type) => (type === 'Sted' ? ajv.getSchema('stedliste') : ajv.getSchema(`k#/definitions/${type}`));

/** The contract type of a file, from its path. null = can't tell, which is a failure. */
function typeFor(sti) {
  const deler = sti.split('/');
  const fil = deler.pop().replace(/\.json$/, '').toLowerCase();
  if (deler.includes('profil')) return TYPER.profil;
  const ord = fil.split(/[-._]/);
  if (TYPER[ord[0]]) return TYPER[ord[0]];
  const treff = [...new Set(ord.filter((o) => TYPER[o]))];
  if (treff.length === 1) return TYPER[treff[0]];
  if (treff.length === 0) {
    const mappe = deler.reverse().find((d) => TYPER[d.toLowerCase()]);
    if (mappe) return TYPER[mappe.toLowerCase()];
  }
  return null;
}

const kort = (errors) => (errors ?? []).slice(0, 3).map((e) => `${e.instancePath || '/'} ${e.message}`).join('; ');

// ── Illegal cases built here, so this gate proves something without any fixture (spec §3) ──
const dag = () => ({
  dato: '2026-12-31',
  fare: { status: 'varslet', niva: 2, region: 3022, publisert: '2026-12-30T14:37:05Z', lenke: 'https://www.varsom.no/' },
  vent: null, losSno: 20, sale: 100, nysno24: null, nysno72: null, nysnoDag: null, temp: -5, vind: 3, vindFra: null, sky: null,
  sprik: null, grunner: [], sjanse: 50, modus: { pudder: 50, blatur: null, stormdag: null, varfore: null },
  rangering: { rangert: true, faktor: 1 },
});
const prognose = (d) => ({ kjort: '2026-12-31T14:00:00Z', modell: 'x', dager: ['2026-12-31'], steder: { a: { hoyde: 1000, dager: [d] } } });
const P = '/steder/a/dager/0';
const tilfeller = [
  ['chance 97 %', (d) => { d.sjanse = 97; }, `${P}/sjanse`],
  ['"ikke-vurdert" with a level', (d) => { d.fare = { ...d.fare, status: 'ikke-vurdert', publisert: null }; }, `${P}/fare/niva`],
  ['ranked place without a chance', (d) => { d.sjanse = null; d.modus.pudder = null; }, `${P}/rangering/rangert`],
  ['local time without zone', (d) => { d.fare.publisert = '2026-12-30T15:37:05'; }, `${P}/fare/publisert`],
];
const sjekkPrognose = validator('Prognose');
testet++;
if (!sjekkPrognose(prognose(dag()))) feil.push(`the valid example was rejected: ${kort(sjekkPrognose.errors)}`);
for (const [navn, odelegg, sti] of tilfeller) {
  testet++;
  const d = dag();
  odelegg(d);
  if (sjekkPrognose(prognose(d))) feil.push(`illegal case accepted: ${navn}`);
  else if (!sjekkPrognose.errors.some((e) => e.instancePath === sti)) feil.push(`${navn}: rejected, but not at ${sti}: ${kort(sjekkPrognose.errors)}`);
}

// ── Files ──
function les(full) {
  return JSON.parse(readFileSync(full, 'utf8'));
}

// ── Terrain cells: celler.json, celler/<dato>.bin and celler-index.<versjon>.bin (contracts.ts) ──
const VERSJON = /^[0-9a-f]{8}$/;
/** Where the static index of a version may lie: beside the data (fixtures, offline runs), else with the web's files. */
const INDEKSMAPPER = ['web/public/terreng', 'tests/fixtures/pipeline', 'tests/fixtures/web/normal'];
const finnIndeks = (versjon, ved = []) =>
  [...ved, ...INDEKSMAPPER.map((m) => join(rot, m))].map((m) => join(m, `celler-index.${versjon}.bin`)).find((f) => existsSync(f));

/** The first byte that isn't a chance: 0-95, or 127 = missing, with bit 7 (rule 5) free. */
const ulovligSjanse = (bytes) => bytes.findIndex((b) => (b & 127) > 95 && (b & 127) !== CELLE_MANGLER);

/** Cells are optional in live data: a failed scan leaves out celler.json. The offline run and the fixtures demand it elsewhere. */
function sjekkCeller(mappe, navn) {
  const dagmappe = join(mappe, 'celler');
  const filer = existsSync(dagmappe) ? alleFiler(dagmappe).sort() : [];
  if (!existsSync(join(mappe, 'celler.json'))) {
    if (filer.length) feil.push(`${navn}/celler/: day files without celler.json`);
    return;
  }
  testet++;
  try {
    const m = les(join(mappe, 'celler.json'));
    const meta = les(join(mappe, 'meta.json'));
    const prognose = les(join(mappe, 'prognose.json'));
    if (m.kjort !== meta.kjort) feil.push(`${navn}/celler.json: kjort ${m.kjort}, but meta.json says ${meta.kjort}`);
    if (String(m.dager) !== String(prognose.dager)) feil.push(`${navn}/celler.json: dager differ from prognose.json`);
    const ventet = m.dager.map((d) => `${d}.bin`).sort();
    if (String(filer) !== String(ventet)) feil.push(`${navn}/celler/: holds ${filer.join(', ') || 'nothing'}, expected one file per day in dager`);
    for (const fil of filer.filter((f) => ventet.includes(f))) {
      testet++;
      const bytes = readFileSync(join(dagmappe, fil));
      if (bytes.length !== 2 * m.antall) {
        feil.push(`${navn}/celler/${fil}: ${bytes.length} bytes, expected ${2 * m.antall}`);
        continue;
      }
      const i = ulovligSjanse(bytes.subarray(0, m.antall));
      if (i > -1) feil.push(`${navn}/celler/${fil}: cell ${i} has chance byte ${bytes[i]}`);
      const g = bytes.subarray(m.antall).findIndex((b) => (b & 15) >= CELLE_FOR.length || b >> 4 >= CELLE_MOT.length);
      if (g > -1) feil.push(`${navn}/celler/${fil}: cell ${g} has reason byte ${bytes[m.antall + g]}, a number outside CELLE_FOR or CELLE_MOT`);
    }
    if (!VERSJON.test(m.versjon)) {
      feil.push(`${navn}/celler.json: versjon "${m.versjon}" is not 8 hex characters`);
      return;
    }
    const indeks = finnIndeks(m.versjon, [mappe]);
    if (!indeks) {
      feil.push(`${navn}: no celler-index.${m.versjon}.bin for celler.json`);
      return;
    }
    testet++;
    const ix = readFileSync(indeks);
    if (ix.length !== 9 * m.antall) {
      feil.push(`${navn}: celler-index.${m.versjon}.bin is ${ix.length} bytes, expected ${9 * m.antall}`);
      return;
    }
    const regioner = new Set([SVERIGE, ...les(join(mappe, 'varsom.json')).regioner.map((r) => r.id)]);
    const ukjent = new Set();
    for (let i = 0; i < m.antall; i++) {
      if (i > 0 && ix.readUInt32LE(4 * i) <= ix.readUInt32LE(4 * i - 4)) { feil.push(`${navn}: the cell index is not ascending at cell ${i}`); break; }
      const region = celleRegion(ix.readUInt16LE(6 * m.antall + 2 * i));
      if (!regioner.has(region)) ukjent.add(region);
    }
    if (ukjent.size) feil.push(`${navn}: cells in regions that varsom.json doesn't have: ${[...ukjent].join(', ')}`);
  } catch (e) {
    feil.push(`${navn}/celler: ${e.message}`);
  }
}

/** The cells of an archived day: <YYYY-MM-DD>.celler.<versjon>.bin beside the day's file, nine chance blocks. */
function sjekkArkivCeller(full, dager) {
  testet++;
  const navn = full.replace(rot, '');
  const m = /^(\d{4}-\d{2}-\d{2})\.celler\.([0-9a-f]{8})\.bin$/.exec(basename(full));
  if (!m || basename(dirname(full)) !== m[1].slice(0, 4)) return void feil.push(`${navn}: should be <year>/<date>.celler.<versjon>.bin`);
  const indeks = finnIndeks(m[2]);
  if (!indeks) return void feil.push(`${navn}: no celler-index.${m[2]}.bin to count its cells by`);
  const antall = statSync(indeks).size / 9;
  const bytes = readFileSync(full);
  if (bytes.length !== dager * antall) return void feil.push(`${navn}: ${bytes.length} bytes, expected ${dager} x ${antall}`);
  const i = ulovligSjanse(bytes);
  if (i > -1) feil.push(`${navn}: byte ${i} is ${bytes[i]}, not a chance`);
}

/** omrader.json and profil/: the same run as the rest, and each profile is the place its file name says. */
function sjekkTilleggene(mappe, navn) {
  const finnes = (f) => existsSync(join(mappe, f));
  if (!finnes('meta.json')) return;
  const filer = [...(finnes('omrader.json') ? ['omrader.json'] : []), ...(finnes('profil') ? alleFiler(join(mappe, 'profil')).map((f) => `profil/${f}`) : [])];
  for (const fil of filer) {
    testet++;
    try {
      const innhold = les(join(mappe, fil));
      const { kjort } = les(join(mappe, 'meta.json'));
      if (innhold.kjort !== kjort) feil.push(`${navn}/${fil}: kjort ${innhold.kjort}, but meta.json says ${kjort}`);
      if (fil.startsWith('profil/') && `profil/${innhold.id}.json` !== fil) feil.push(`${navn}/${fil}: holds the profile of "${innhold.id}"`);
      if (fil.startsWith('profil/') && innhold.dager?.length !== 15) feil.push(`${navn}/${fil}: ${innhold.dager?.length} days, not 6 back, today and 8 ahead`);
    } catch (e) {
      feil.push(`${navn}/${fil}: ${e.message}`);
    }
  }
}

/** Validates every contract file under `mappe`. Returns the number of JSON files. */
function sjekkMappe(mappe, navn) {
  if (!existsSync(mappe) || !statSync(mappe).isDirectory()) {
    feil.push(`${navn}: folder is missing`);
    return 0;
  }
  let antall = 0;
  for (const fil of alleFiler(mappe)) {
    const full = join(mappe, fil);
    if (fil.endsWith('.json')) {
      antall++;
      testet++;
      const type = typeFor(fil);
      if (!type) { feil.push(`${navn}/${fil}: can't tell which contract type this is from the name`); continue; }
      try {
        const sjekk = validator(type);
        if (!sjekk(les(full))) feil.push(`${navn}/${fil} is not a valid ${type}: ${kort(sjekk.errors)}`);
      } catch (e) {
        feil.push(`${navn}/${fil}: ${e.message}`);
      }
    } else if (fil.endsWith('.bin') && !/^(celler\/\d{4}-\d{2}-\d{2}|celler-index\.[0-9a-f]{8})\.bin$/.test(fil)) {
      testet++;
      feil.push(`${navn}/${fil}: a binary file the contract doesn't know`);
    }
  }
  sjekkCeller(mappe, navn);
  sjekkTilleggene(mappe, navn);
  if (antall === 0) feil.push(`${navn}: no JSON files`);
  return antall;
}

/** The publish build knows test data only by meta.fixture, so every fixture set must carry it. */
function sjekkMerket(mappe, navn) {
  const metaer = alleFiler(mappe).filter((f) => f.endsWith('.json') && typeFor(f) === 'Meta');
  if (!metaer.some((f) => basename(f) === 'meta.json')) feil.push(`${navn}: no meta.json, so nothing marks this as test data`);
  for (const fil of metaer) {
    testet++;
    let merket = false;
    try {
      merket = les(join(mappe, fil)).fixture === true;
    } catch {
      // unreadable: already reported by sjekkMappe
    }
    if (!merket) feil.push(`${navn}/${fil}: "fixture": true is missing, so this could be published`);
  }
}

/** An ArkivDag file: the schema, the name and folder it has, one value per day in every list, and its cells if any. */
function sjekkArkiv(full) {
  const navn = full.replace(rot, '');
  testet++;
  try {
    const dag = les(full);
    const sjekk = validator('ArkivDag');
    if (!sjekk(dag)) {
      feil.push(`${navn} is not a valid ArkivDag: ${kort(sjekk.errors)}`);
      return;
    }
    const dato = dag.dager[0];
    if (basename(full) !== `${dato}.json` || basename(dirname(full)) !== dato.slice(0, 4)) feil.push(`${navn}: should be ${dato.slice(0, 4)}/${dato}.json`);
    if (dag.dager.length !== 9) feil.push(`${navn}: ${dag.dager.length} days, not 9`);
    if (!Object.keys(dag.steder).length) feil.push(`${navn}: no places`);
    for (const fil of alleFiler(dirname(full))) {
      if (fil.startsWith(`${dato}.celler.`) && fil.endsWith('.bin')) sjekkArkivCeller(join(dirname(full), fil), dag.dager.length);
    }
    for (const [id, rad] of Object.entries(dag.steder)) {
      testet++;
      const skjev = Object.entries(rad).filter(([, v]) => Array.isArray(v) && v.length !== dag.dager.length).map(([k]) => k);
      if (skjev.length) feil.push(`${navn}: ${id} has another number of days in ${skjev.join(', ')}`);
      // The archive's lists are plain numbers to the schema. A chance is still never above 95.
      if (rad.sjanse.some((s) => s !== null && !(Number.isInteger(s) && s >= 0 && s <= 95))) feil.push(`${navn}: ${id} has a chance outside 0-95`);
    }
  } catch (e) {
    feil.push(`${navn}: ${e.message}`);
  }
}

const valg = (navn) => (process.argv.includes(navn) ? resolve(rot, process.argv[process.argv.indexOf(navn) + 1] ?? '') : null);
const data = valg('--data');
const arkiv = valg('--arkiv');
if (data || arkiv) {
  if (data) {
    sjekkMappe(data, 'data');
    for (const fil of UTDATA) if (!existsSync(join(data, fil))) feil.push(`data/${fil} is missing`);
    // A pipeline run writes one snow profile per published place.
    try {
      for (const { id } of les(join(data, 'steder.json'))) {
        testet++;
        if (!existsSync(join(data, 'profil', `${id}.json`))) feil.push(`data/profil/${id}.json is missing`);
      }
    } catch (e) {
      feil.push(`data/steder.json: ${e.message}`);
    }
  }
  if (arkiv) sjekkArkiv(arkiv);
} else {
  const fix = join(rot, 'tests/fixtures');
  for (const fil of ['celler.json', 'obs.json', 'omrader.json']) {
    if (!existsSync(join(fix, 'web/normal', fil))) feil.push(`web/normal/${fil} is missing, so nothing tests that format`);
  }
  for (const m of ['web/normal', 'web/sikkerhet', 'web/rart']) {
    if (sjekkMappe(join(fix, m), m)) sjekkMerket(join(fix, m), m);
  }
  const ulovlig = join(fix, 'ulovlig');
  const filer = existsSync(ulovlig) ? alleFiler(ulovlig).filter((f) => f.endsWith('.json')) : [];
  if (!filer.length) feil.push('ulovlig/: no files that must be rejected');
  for (const fil of filer) {
    testet++;
    const type = typeFor(fil);
    if (!type) { feil.push(`ulovlig/${fil}: can't tell which contract type this is from the name`); continue; }
    try {
      if (validator(type)(les(join(ulovlig, fil)))) feil.push(`ulovlig/${fil} was ACCEPTED as ${type}`);
    } catch (e) {
      feil.push(`ulovlig/${fil}: ${e.message} (an illegal file must still be JSON)`);
    }
  }
}

console.log(`TESTET: ${testet}`);
if (feil.length) {
  console.error(feil.join('\n'));
  process.exit(1);
}
