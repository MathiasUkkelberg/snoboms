// Gate check:ord (SAFETY rules 1 and 10). Interface text, place texts and the built HTML.
// `--rot <dir>` checks another copy of site/ (used to prove that the gate fails).
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Window } from 'happy-dom';
import { alleFiler } from './lib/filer.ts';
import { navneunntak, ren, samleTekst, sjekkTekster } from './lib/ord.ts';

const i = process.argv.indexOf('--rot');
const rot = i > -1 ? resolve(process.argv[i + 1]) : fileURLToPath(new URL('..', import.meta.url));
/** SAFETY rule 10, kept here on its own: editing nb.json must make this gate fail. */
const FAST = 'Snøboms viser hvor snøen kan være god, ikke om det er trygt. Les varselet på varsom.no og vurder selv.';
const NODNUMMER = 'Nødnummer: 112';

const tillatt = JSON.parse(readFileSync(new URL('./ord-tillatt.json', import.meta.url), 'utf8'));
const les = (fil) => JSON.parse(readFileSync(join(rot, fil), 'utf8'));
const finn = (mappe) => (existsSync(join(rot, mappe)) ? alleFiler(join(rot, mappe)).map((f) => `${mappe}/${f}`) : []);
const feil = [];
const biter = [];

/** Every string in a JSON value. Links are addresses, not text. */
function strenger(verdi, hvor, nokkel = null, felt) {
  if (typeof verdi === 'string') biter.push({ tekst: verdi, nokkel, sitat: false, hvor, felt });
  else if (verdi && typeof verdi === 'object') {
    for (const [k, v] of Object.entries(verdi)) if (k !== 'url' && k !== 'lenke') strenger(v, `${hvor} ${k}`, nokkel, k);
  }
}

const nb = les('web/src/i18n/nb.json');
if (nb['sikkerhet.fast'] !== FAST) feil.push('nb.json: sikkerhet.fast is not the SAFETY rule 10 line');
if (nb['sikkerhet.nodnummer'] !== NODNUMMER) feil.push('nb.json: sikkerhet.nodnummer is not the line with 112');
// Spec phase-2 §4: the site shows snow, it doesn't suggest where to go. Interface texts only: a source may use these words.
const RAAD = ['anbefal', 'gå hit', 'recommend', 'go here'];
for (const fil of finn('web/src/i18n').filter((f) => f.endsWith('.json'))) {
  for (const [nokkel, verdi] of Object.entries(les(fil))) {
    strenger(verdi, `${fil} ${nokkel}`, nokkel);
    const funn = RAAD.filter((ord) => String(verdi).toLowerCase().includes(ord));
    if (funn.length) feil.push(`${fil} ${nokkel}: ${funn.join(', ')} in "${String(verdi).slice(0, 80)}"`);
  }
}
// Place texts and published data. varsom.json is the official text itself and is only quoted.
const data = [...finn('data-static'), ...finn('dist/data')].filter((f) => f.endsWith('.json') && !f.endsWith('/varsom.json'));
for (const fil of data) strenger(les(fil), fil);

const sitater = new Set();
if (existsSync(join(rot, 'dist/data/varsom.json'))) {
  const samle = (v) => {
    if (typeof v === 'string') sitater.add(ren(v));
    else if (v && typeof v === 'object') Object.values(v).forEach(samle);
  };
  samle(les('dist/data/varsom.json'));
}

const sider = finn('dist').filter((f) => f.endsWith('.html'));
if (!sider.length) feil.push('no built HTML in dist/: build first');
for (const fil of sider) {
  const vindu = new Window();
  const dok = new vindu.DOMParser().parseFromString(readFileSync(join(rot, fil), 'utf8'), 'text/html');
  biter.push(...samleTekst(dok).map((b) => ({ ...b, hvor: `${fil} ${b.hvor}` })));
  const linje = dok.querySelector('[data-tekst="sikkerhet.fast"]');
  if (ren(linje?.textContent ?? '') !== FAST) feil.push(`${fil}: the SAFETY rule 10 line is missing or changed`);
  if (!linje?.querySelector('a[href^="https://www.varsom.no"]')) feil.push(`${fil}: no link to varsom.no in the rule 10 line`);
  const nod = linje?.nextElementSibling;
  if (nod?.getAttribute('data-tekst') !== 'sikkerhet.nodnummer' || ren(nod.textContent ?? '') !== NODNUMMER) feil.push(`${fil}: no line with 112 right under the rule 10 line`);
  await vindu.happyDOM.close();
}
const navn = navneunntak(['data-static/steder.json', 'dist/data/steder.json'].filter((f) => existsSync(join(rot, f))).flatMap(les));
feil.push(...sjekkTekster(biter, tillatt, sitater, navn));

console.log(`TESTET: ${biter.length}`);
if (feil.length) {
  console.error(feil.join('\n'));
  process.exit(1);
}
