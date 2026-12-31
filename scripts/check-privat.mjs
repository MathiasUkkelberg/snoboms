// Gate check:privat. No e-mail address, no observer names, no secrets, no unknown domains in what we publish, and no link
// that names a person. `--rot <dir>` scans another copy of site/ (used to prove that the gate fails). `--data <dir>` scans
// only fresh pipeline output, which is how the workflows run it before anything is published or committed.
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { alleFiler } from './lib/filer.ts';
import { personlenke, sjekkDataLenker, strenger } from './lib/lenker.mjs';

const i = process.argv.indexOf('--rot');
const d = process.argv.indexOf('--data');
const bareData = d > -1;
const rot = bareData ? resolve(process.argv[d + 1] ?? '') : i > -1 ? resolve(process.argv[i + 1]) : fileURLToPath(new URL('..', import.meta.url));
const HOPP = ['node_modules', '.venv', '.git', '.check', '.cache', '.arkiv', 'test-results', 'playwright-report', '__pycache__', '.ruff_cache', '.pytest_cache'];

/** Hosts the published page may mention. Data files (dist/data/) hold source links and are not checked for this. */
const DOMENER = [
  'www.varsom.no', 'varsom.no', 'www.regobs.no', 'regobs.no', 'cache.kartverket.no', 'gis3.nve.no', 'www.yr.no', 'www.norgeskart.no',
  'lavinprognoser.se', 'www.lavinprognoser.se', 'www.openstreetmap.org', 'github.com', 'mathiasukkelberg.github.io', 'www.w3.org',
];
const EPOST = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const EPOST_BINAER = /[A-Za-z0-9._%+-]{3,}@[A-Za-z0-9-]{3,}(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const EPOST_GREI = /@users\.noreply\.github\.com$|\.(?:png|jpe?g|svg|webp|woff2?)$/i;
const NAVNEFELT = /"(author|nickname|observernickname|observerguid|observerid|observername|observer)"\s*:/i;
const HEMMELIG = [
  /gh[pousr]_[A-Za-z0-9]{30,}/, /github_pat_[A-Za-z0-9_]{40,}/, /AKIA[0-9A-Z]{16}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsk-[A-Za-z0-9_-]{24,}/, /AIza[0-9A-Za-z_-]{35}/, /xox[baprs]-[A-Za-z0-9-]{10,}/,
];

const feil = [];
const filer = existsSync(rot) ? alleFiler(rot, bareData ? [] : HOPP) : [];
for (const fil of filer) {
  let bytes = readFileSync(join(rot, fil));
  let navn = fil;
  if (/\.(zip|npz|tar|tgz|bz2|xz|7z)$/i.test(fil)) { feil.push(`${fil}: archive, its content can't be checked`); continue; }
  if (fil.endsWith('.gz')) {
    try {
      bytes = gunzipSync(bytes);
      navn = fil.slice(0, -3);
    } catch {
      feil.push(`${fil}: can't unpack`);
      continue;
    }
  }
  if (/(^|\/)\.env(\.|$)/.test(fil)) feil.push(`${fil}: environment file`);
  const binaer = bytes.subarray(0, 8000).includes(0);
  const tekst = bytes.toString(binaer ? 'latin1' : 'utf8');

  for (const [epost] of tekst.matchAll(binaer ? EPOST_BINAER : EPOST)) {
    if (!EPOST_GREI.test(epost)) { feil.push(`${fil}: e-mail address (${epost.replace(/^.*@/, '…@')})`); break; }
  }
  if (/\.(json|ndjson|geojson|txt|csv)$/i.test(navn)) {
    const m = NAVNEFELT.exec(tekst);
    if (m) feil.push(`${fil}: field "${m[1]}" names a person`);
  }
  if (HEMMELIG.some((r) => r.test(tekst))) feil.push(`${fil}: looks like a secret`);

  // Published data: an address only under url, lenke or anlegg. Everywhere else in the repo: no link to a person.
  const publisert = bareData || fil.startsWith('dist/data/');
  if (/\.json$/i.test(navn)) {
    let innhold;
    try {
      innhold = JSON.parse(tekst);
    } catch {
      if (publisert) feil.push(`${fil}: not readable as JSON`);
    }
    if (innhold !== undefined) {
      if (publisert) feil.push(...sjekkDataLenker(innhold).map((f) => `${fil}: ${f}`));
      else {
        for (const [nokkel, verdi] of strenger(innhold)) {
          const grunn = (nokkel === 'url' || nokkel === 'lenke' || nokkel === 'anlegg') && /^https?:/.test(verdi) && personlenke(verdi);
          if (grunn) feil.push(`${fil}: ${grunn}: ${verdi}`);
        }
      }
    }
  }

  if (!bareData && fil.startsWith('dist/') && !fil.startsWith('dist/data/') && !binaer) {
    const verter = [
      ...tekst.matchAll(/(?:https?|wss?):\/\/([A-Za-z0-9.-]+)/g),
      ...tekst.matchAll(/(?:src|href)\s*=\s*["']\/\/([A-Za-z0-9.-]+)/g),
      ...tekst.matchAll(/url\(\s*["']?\/\/([A-Za-z0-9.-]+)/g),
    ].map((m) => m[1].toLowerCase());
    for (const vert of new Set(verter)) if (!DOMENER.includes(vert)) feil.push(`${fil}: unknown domain ${vert}`);
  }
}
if (bareData && !filer.length) feil.push(`${rot}: no data to check`);
if (!bareData && !existsSync(join(rot, 'dist/index.html'))) feil.push('dist/index.html is missing: build first');

console.log(`TESTET: ${filer.length}`);
if (feil.length) {
  console.error(feil.join('\n'));
  process.exit(1);
}
