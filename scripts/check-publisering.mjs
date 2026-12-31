// Gate check:publisering. Runs the real publish build on made-up data folders: the bad ones must be refused.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { alleFiler } from './lib/filer.ts';
import { sjekkPublisering } from './lib/publisering.ts';

const rot = fileURLToPath(new URL('..', import.meta.url));
const arbeid = join(rot, '.check/publisering');
const meta = { kontrakt: 1, kjort: '2026-12-31T14:00:00Z', modell: 'x', kilder: [] };
const sted = { id: 'a', status: 'godkjent' };

/** [name, files in the data folder or null for no folder, text the refusal must contain or null if it must build] */
const tilfeller = [
  ['no data folder', null, null],
  ['approved data', { 'meta.json': meta, 'steder.json': [sted] }, null],
  ['fixture data', { 'meta.json': { ...meta, fixture: true }, 'steder.json': [sted] }, 'has "fixture"'],
  ['place not approved', { 'meta.json': meta, 'steder.json': [sted, { id: 'b', status: 'sjekkes' }] }, 'not "godkjent"'],
  ['forecast for unknown place', { 'meta.json': meta, 'steder.json': [sted], 'prognose.json': { steder: { b: {} } } }, 'not an approved place'],
  ['no meta.json', { 'steder.json': [sted] }, 'meta.json is missing'],
  ['unreadable meta.json', { 'meta.json': '{ not json' }, 'unreadable'],
];

const feil = [];
rmSync(arbeid, { recursive: true, force: true });
for (const [n, [navn, filer, nektes]] of tilfeller.entries()) {
  const datamappe = join(arbeid, String(n), 'data');
  const ut = join(arbeid, String(n), 'dist');
  mkdirSync(join(arbeid, String(n)), { recursive: true });
  if (filer) {
    mkdirSync(datamappe);
    for (const [fil, innhold] of Object.entries(filer)) writeFileSync(join(datamappe, fil), typeof innhold === 'string' ? innhold : JSON.stringify(innhold));
  }
  const miljo = { ...process.env, SNOBOMS_DATA: datamappe, SNOBOMS_UT: ut };
  delete miljo.SNOBOMS_TEST;
  const r = spawnSync(join(rot, 'node_modules/.bin/vite'), ['build'], { cwd: rot, env: miljo, encoding: 'utf8', timeout: 120_000 });
  const logg = `${r.stdout}${r.stderr}`;
  if (nektes === null) {
    if (r.status !== 0 || !existsSync(join(ut, 'index.html'))) feil.push(`${navn}: should build, but did not\n${logg.slice(-600)}`);
    else if (filer && !existsSync(join(ut, 'data/meta.json'))) feil.push(`${navn}: data was not copied to dist/data/`);
  } else if (r.status === 0) feil.push(`${navn}: was PUBLISHED, should have been refused`);
  else if (!logg.includes('PUBLISH BLOCKED') || !logg.includes(nektes)) feil.push(`${navn}: build failed for another reason\n${logg.slice(-600)}`);
}
rmSync(arbeid, { recursive: true, force: true });

// Every web fixture set in the repo must be refused because it is test data.
const fixturer = join(rot, 'tests/fixtures/web');
const sett = existsSync(fixturer) ? alleFiler(fixturer).filter((f) => f.endsWith('meta.json')).map((f) => dirname(join(fixturer, f))) : [];
if (!sett.length) feil.push('tests/fixtures/web: no fixture sets to try');
for (const mappe of sett) {
  if (!sjekkPublisering(mappe).some((g) => g.includes('has "fixture"'))) feil.push(`${mappe.slice(rot.length)} would be PUBLISHED as real data`);
}

console.log(`TESTET: ${tilfeller.length + sett.length}`);
if (feil.length) {
  console.error(feil.join('\n'));
  process.exit(1);
}
