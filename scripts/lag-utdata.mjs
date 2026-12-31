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
console.log(`TESTET: ${filer.length}`);
if (r.status !== 0 || filer.length < 6) {
  console.error(`${r.stdout}${r.stderr}${r.error?.message ?? ''}`.slice(-2000));
  process.exit(1);
}
