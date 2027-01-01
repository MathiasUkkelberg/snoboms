// The offline run the data gates judge: recorded sources and a fixed clock, into .check/data and .check/arkiv. Never live.
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { alleFiler } from './lib/filer.ts';

const rot = fileURLToPath(new URL('..', import.meta.url));
const py = existsSync(join(rot, '.venv/bin/python')) ? join(rot, '.venv/bin/python') : 'python';
const [data, arkiv] = [join(rot, '.check/data'), join(rot, '.check/arkiv')];
rmSync(data, { recursive: true, force: true });
rmSync(arkiv, { recursive: true, force: true });

const miljo = { ...process.env };
delete miljo.SNOBOMS_BRUDD;
const r = spawnSync(py, ['-m', 'pipeline.kjor', '--ut', data, '--arkiv', arkiv, '--opptak', 'tests/fixtures/pipeline', '--na', '2026-12-31T15:45:00Z'],
  { cwd: rot, env: miljo, encoding: 'utf8', timeout: 120_000 });

const filer = [data, arkiv].filter((m) => existsSync(m)).flatMap((m) => alleFiler(m));
// The pipeline leaves out the cells, the areas or the profiles, with one line, when anything about them fails. Offline that
// must not pass.
const mangler = [
  ['celler.json', filer.includes('celler.json')],
  ['obs.json', filer.includes('obs.json')],
  ['omrader.json', filer.includes('omrader.json')],
  ['profil/', filer.some((f) => f.startsWith('profil/'))],
  ['the archived cells', filer.some((f) => /\.celler\.[0-9a-f]{8}\.bin$/.test(f))],
].filter(([, finnes]) => !finnes).map(([navn]) => navn);

console.log(`TESTET: ${filer.length}`);
if (r.status !== 0 || filer.length < 6 || mangler.length) {
  console.error(`${r.stdout}${r.stderr}${r.error?.message ?? ''}`.slice(-2000));
  if (mangler.length) console.error(`not written: ${mangler.join(', ')}`);
  process.exit(1);
}
