// Gate check:sikkerhet (SAFETY rules 1 to 5 on data). Always judges tests/fixtures/web/sikkerhet, where every cell of the
// ranking table must occur, and each `--data <dir>` of pipeline output. Rule 6 is tested on screen.
// `--fix <dir>` swaps the fixture set (used to prove that the gate fails).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CELLER, sjekkSikkerhet, VENT } from './lib/sikkerhet.mjs';

const rot = fileURLToPath(new URL('..', import.meta.url));
const verdier = (navn) => process.argv.flatMap((a, i) => (a === navn ? [resolve(rot, process.argv[i + 1] ?? '')] : []));
const fix = verdier('--fix')[0] ?? resolve(rot, 'tests/fixtures/web/sikkerhet');
const data = verdier('--data');
if (!data.length) {
  console.error('give at least one --data <dir> of pipeline output');
  process.exit(2);
}

const feil = [];
let testet = 0;
// Rule 5 in the forest: a place that Stormdag lists also says what holds down there (0 = not listed, as without forest).
// Only of pipeline output.
for (const mappe of data) {
  const navn = mappe.replace(rot, '');
  try {
    const { steder } = JSON.parse(readFileSync(join(mappe, 'prognose.json'), 'utf8'));
    let sett = 0;
    for (const [id, p] of Object.entries(steder)) {
      for (const d of p.dager) {
        if (!d.modus.stormdag && d.ventSkog === undefined) continue;
        sett++;
        testet++;
        if (d.ventSkog !== null && !VENT.includes(d.ventSkog)) feil.push(`${navn}: ${id} ${d.dato}: a Stormdag value, and ventSkog is ${d.ventSkog}`);
      }
    }
    if (!sett) feil.push(`${navn}: no place has a Stormdag value`);
  } catch (e) {
    feil.push(`${navn}: ${e.message}`);
  }
}
for (const [mappe, navn] of [[fix, 'web/sikkerhet'], ...data.map((d) => [d, d.replace(rot, '')])]) {
  try {
    const r = sjekkSikkerhet(mappe);
    testet += r.testet;
    feil.push(...r.feil.map((f) => `${navn}: ${f}`));
    if (mappe === fix) {
      const uprovd = [...CELLER.filter((c) => !r.celler.has(c)), ...VENT.filter((v) => !r.vent.has(v))];
      if (uprovd.length) feil.push(`${navn}: the fixtures never show: ${uprovd.join(', ')}`);
    }
  } catch (e) {
    feil.push(`${navn}: ${e.message}`);
  }
}

console.log(`TESTET: ${testet}`);
if (feil.length) {
  console.error(feil.slice(0, 40).join('\n'));
  if (feil.length > 40) console.error(`... and ${feil.length - 40} more`);
  process.exit(1);
}
