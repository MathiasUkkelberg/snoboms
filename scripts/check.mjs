// npm run check. Runs every gate in porter.json that is active in the current phase, and says which are not.
// An active gate fails if a needed file is missing, if it fails, or if it tested nothing.
// Options: --porter <file> (another list), --fase N (instead of the file's phase), --kun id,id (only these, plus whatever
// they need: `trenger` names the gate that makes it, which must stand earlier in the list).
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rot = fileURLToPath(new URL('..', import.meta.url));
const valg = (navn) => (process.argv.includes(navn) ? process.argv[process.argv.indexOf(navn) + 1] : undefined);
const liste = JSON.parse(readFileSync(valg('--porter') ? resolve(valg('--porter')) : join(rot, 'scripts/porter.json'), 'utf8'));
const { porter } = liste;
const fase = process.argv.includes('--fase') ? Number(valg('--fase')) : liste.fase;
// 2.5 is the second half of Phase 2 (2b).
if (!Number.isInteger(fase * 2) || fase < 0 || (process.argv.includes('--fase') && !/^\d+(\.5)?$/.test(valg('--fase') ?? ''))) {
  console.error('the phase must be 0 or more, a whole or a half number');
  process.exit(2);
}
const kun = valg('--kun')?.split(',');
if (kun) for (const id of kun) if (!porter.some((p) => p.id === id)) { console.error(`no gate called ${id}`); process.exit(2); }
// What a chosen gate needs runs too.
if (kun) for (const id of kun) { const t = porter.find((p) => p.id === id)?.trenger; if (t && !kun.includes(t)) kun.push(t); }

const py = existsSync(join(rot, '.venv/bin/python')) ? join(rot, '.venv/bin/python') : 'python';
const rapporter = join(rot, '.check/rapport');
rmSync(rapporter, { recursive: true, force: true });
mkdirSync(rapporter, { recursive: true });

const miljo = { ...process.env, NO_COLOR: '1', SNOBOMS_FASE: String(fase) };
for (const k of ['FORCE_COLOR', 'SNOBOMS_TEST', 'SNOBOMS_UT', 'SNOBOMS_DATA', 'SNOBOMS_BRUDD', 'SNOBOMS_LES_ARKIV']) delete miljo[k];

const kjor = (kommando, ekstra = {}) =>
  spawnSync(kommando[0], kommando.slice(1), { cwd: rot, env: { ...miljo, ...ekstra }, encoding: 'utf8', timeout: 900_000, maxBuffer: 64 * 1024 * 1024 });

/** How many things the gate really tested, plus any text to show when it fails. */
const TELLERE = {
  antall: (r) => ({ n: Number(/^TESTET: (\d+)/m.exec(r.stdout)?.[1] ?? 0) }),
  tsc: (r) => {
    const linjer = r.stdout.split('\n');
    const egne = linjer.filter((l) => l.startsWith(rot) && !l.includes('/node_modules/'));
    r.stdout = linjer.filter((l) => /error TS|^\s/.test(l)).join('\n');
    return { n: egne.length };
  },
  eslint: (r, rapport) => {
    const filer = JSON.parse(readFileSync(rapport, 'utf8'));
    const meldinger = filer.flatMap((f) => f.messages.map((m) => `${f.filePath.replace(rot, '')}:${m.line} ${m.message} (${m.ruleId})`));
    return { n: filer.length, tekst: meldinger.join('\n') };
  },
  vitest: (_, rapport) => ({ n: JSON.parse(readFileSync(rapport, 'utf8')).numPassedTests }),
  pytest: (_, rapport) => {
    const hode = /<testsuite [^>]*>/.exec(readFileSync(rapport, 'utf8'))?.[0] ?? '';
    const tall = (navn) => Number(new RegExp(` ${navn}="(\\d+)"`).exec(hode)?.[1] ?? 0);
    return { n: tall('tests') - tall('skipped') - tall('failures') - tall('errors') };
  },
  playwright: (_, rapport) => ({ n: JSON.parse(readFileSync(rapport, 'utf8')).stats.expected }),
  ruff: () => ({ n: kjor([py, '-m', 'ruff', 'check', '--show-files', '.']).stdout.split('\n').filter((l) => l.endsWith('.py')).length }),
};

let bestatt = 0;
let feilet = 0;
let inaktive = 0;
const feilede = new Set();

for (const port of porter) {
  if (kun && !kun.includes(port.id)) continue;
  if (fase < port.fra) {
    console.log(`INACTIVE  ${port.id}  not active until phase ${port.fra}`);
    inaktive++;
    continue;
  }
  const start = Date.now();
  const rapport = join(rapporter, `${port.id.replaceAll(':', '-')}.report`);
  const grunner = [];
  let ut = '';
  let antall = null;

  const mangler = (port.krever ?? []).filter((f) => !existsSync(join(rot, f)));
  if (mangler.length) grunner.push(`missing: ${mangler.join(', ')}`);
  else if (port.trenger && feilede.has(port.trenger)) grunner.push(`${port.trenger} failed, so there is nothing to test`);
  else {
    // Never test an old build.
    if (port.id === 'build') rmSync(join(rot, 'dist'), { recursive: true, force: true });
    const kommando = port.kommando.map((d) => d.replace('{py}', py).replace('{bin}', join(rot, 'node_modules/.bin')).replace('{rapport}', rapport));
    const r = kjor(kommando, { PLAYWRIGHT_JSON_OUTPUT_NAME: rapport });
    if (r.error) grunner.push(r.error.message);
    else if (r.status !== 0) grunner.push(`exit ${r.status ?? r.signal}`);
    if (port.teller) {
      try {
        const t = TELLERE[port.teller](r, rapport);
        antall = t.n;
        ut = t.tekst ?? '';
      } catch (e) {
        grunner.push(`no readable test count (${e.message})`);
      }
      if (antall !== null && !(antall > 0)) grunner.push('zero tests ran');
    }
    if (port.id === 'build' && !existsSync(join(rot, 'dist/index.html'))) grunner.push('no dist/index.html');
    ut = [ut, r.stdout, r.stderr].filter(Boolean).join('\n');
  }

  const info = [antall === null ? null : `${antall} tested`, `${((Date.now() - start) / 1000).toFixed(1)} s`].filter(Boolean).join(', ');
  if (grunner.length) {
    feilet++;
    feilede.add(port.id);
    console.log(`FAIL      ${port.id}  ${grunner.join('; ')}  (${info})`);
    // Playwright's progress lines ("[12/180] …") would push the error itself out of the last 150.
    const linjer = ut.replaceAll(rot, '').trim().split('\n').filter((l) => l.trim() && !l.startsWith('TESTET:') && !/^\[\d+\/\d+\] /.test(l));
    for (const l of linjer.slice(-150)) console.log(`            ${l}`);
  } else {
    bestatt++;
    console.log(`PASS      ${port.id}  (${info})`);
  }
}

console.log(`\nphase ${fase}: ${bestatt} passed, ${feilet} failed, ${inaktive} not active`);
process.exit(feilet > 0 || bestatt === 0 ? 1 : 0);
