// check:live, separate from `npm run check`: the published page. Optional argument: another base URL (for testing this script).
import { readFileSync } from 'node:fs';
import { Window } from 'happy-dom';
import { ren } from './lib/ord.ts';

const url = process.argv[2] ?? 'https://mathiasukkelberg.github.io/snoboms/';
const { fase } = JSON.parse(readFileSync(new URL('./porter.json', import.meta.url), 'utf8'));
const FAST = 'Snøboms viser hvor snøen kan være god, ikke om det er trygt. Les varselet på varsom.no og vurder selv.';
const feil = [];
let testet = 0;

async function hent(sti) {
  const svar = await fetch(new URL(sti, url), { signal: AbortSignal.timeout(20_000), headers: { 'Cache-Control': 'no-cache' } });
  testet++;
  if (svar.status !== 200) throw new Error(`${new URL(sti, url)} answered ${svar.status}`);
  return svar.text();
}

try {
  const vindu = new Window();
  const dok = new vindu.DOMParser().parseFromString(await hent(''), 'text/html');
  testet++;
  if (ren(dok.querySelector('[data-tekst="sikkerhet.fast"]')?.textContent ?? '') !== FAST) feil.push('the SAFETY rule 10 line is missing or changed');
  if (fase === 0 && !dok.querySelector('meta[name="robots"][content*="noindex"]')) feil.push('the placeholder has no noindex');
  await vindu.happyDOM.close();

  if (fase >= 1) {
    const meta = JSON.parse(await hent('data/meta.json'));
    const timer = (Date.now() - Date.parse(meta.kjort)) / 3_600_000;
    testet++;
    if (!(timer >= -1 && timer < 14)) feil.push(`data is not newer than 14 h (run ${meta.kjort})`);
    for (const id of ['nve-gts', 'ecmwf', 'met', 'varsom', 'regobs']) {
      testet++;
      if (typeof meta.kilder?.find((k) => k.id === id)?.ok !== 'boolean') feil.push(`source ${id} has no status`);
    }
    feil.push('not built yet: compare the front page with prognose.json (spec §4)');
  }
} catch (e) {
  feil.push(e.cause ? `${e.message}: ${e.cause.message}` : e.message);
}

console.log(`TESTET: ${testet}`);
if (feil.length) {
  console.error(feil.join('\n'));
  process.exit(1);
}
console.log(`check:live OK: ${url}`);
