// Gate check:kontrakt. Schema up to date, fixtures valid, illegal cases rejected. `--data <dir>` checks pipeline output instead,
// `--arkiv <file>` an archive file before it is committed. Both may be given.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv from 'ajv';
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
const TYPER = { meta: 'Meta', prognose: 'Prognose', varsom: 'VarsomFil', obs: 'ObsFil', treff: 'Treff', celler: 'CellerMeta', profil: 'Profil', steder: 'Sted' };
/** What a pipeline run must write. A missing treff.json would otherwise pass unnoticed. */
const UTDATA = ['meta.json', 'steder.json', 'prognose.json', 'varsom.json', 'treff.json'];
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
    } else if (basename(fil) === 'celler.bin') {
      testet++;
      const meta = join(full, '..', 'celler.json');
      if (!existsSync(meta)) { feil.push(`${navn}/${fil}: no celler.json beside it`); continue; }
      const m = les(meta);
      const ventet = m.antall * m.dager.length;
      const bytes = readFileSync(full);
      if (bytes.length !== ventet) feil.push(`${navn}/${fil}: ${bytes.length} bytes, expected ${ventet}`);
      // contracts.ts: a chance is 0-95, 255 is missing data, everything between is an error
      const ulovlig = bytes.findIndex((b) => b > 95 && b !== 255);
      if (ulovlig > -1) feil.push(`${navn}/${fil}: byte ${ulovlig} is ${bytes[ulovlig]}, allowed are 0-95 and 255`);
      const indeks = alleFiler(join(full, '..')).filter((f) => /^celler-index\..*\.bin$/.test(f));
      for (const i of indeks) {
        testet++;
        const stoerrelse = statSync(join(full, '..', i)).size;
        if (stoerrelse !== 16 * m.antall) feil.push(`${navn}/${i} beside ${fil}: ${stoerrelse} bytes, expected ${16 * m.antall}`);
      }
    }
  }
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

/** An ArkivDag file: the schema, the name and folder it has, and one value per day in every list. */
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
  }
  if (arkiv) sjekkArkiv(arkiv);
} else {
  const fix = join(rot, 'tests/fixtures');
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
