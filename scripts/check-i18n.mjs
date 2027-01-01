// Gate i18n:nokler: every text key the interface can ask for exists in nb.json. Keys built at run time (`grunn.${kode}`)
// pass tsc because of casts, so each such pattern is declared here with every value it can take, from contracts.ts.
// A pattern that isn't declared fails. `--alle-sprak` (phase 2) also demands the same keys in every other language.
// `--rot <dir>` checks another copy of site/ (used to prove that the gate fails).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { alleFiler } from './lib/filer.ts';

const i = process.argv.indexOf('--rot');
const rot = i > -1 ? resolve(process.argv[i + 1] ?? '') : fileURLToPath(new URL('..', import.meta.url));
const les = (fil) => readFileSync(join(rot, fil), 'utf8');
const nb = JSON.parse(les('web/src/i18n/nb.json'));
const kontrakt = ts.createSourceFile('contracts.ts', les('web/src/contracts.ts'), ts.ScriptTarget.Latest, true);
const feil = [];
const brukt = new Set();

/** The string values of a type in contracts.ts, so a new code there demands a new text here. */
function verdier(navn) {
  const erklaring = kontrakt.statements.find((s) => ts.isTypeAliasDeclaration(s) && s.name.text === navn);
  const ut = [];
  const gaa = (n) => {
    if (ts.isLiteralTypeNode(n) && (ts.isStringLiteral(n.literal) || ts.isNumericLiteral(n.literal))) ut.push(n.literal.text);
    else ts.forEachChild(n, gaa);
  };
  if (erklaring) gaa(erklaring.type);
  if (!ut.length) feil.push(`contracts.ts: found no values for the type ${navn}`);
  return ut;
}

const GRUNN = verdier('GrunnKode');
const HVORFOR = verdier('HvorforIkke');
const RETNING = verdier('Himmelretning');
const tall = (fra, til) => Array.from({ length: til - fra + 1 }, (_, n) => String(fra + n));
const med = (forstavelse, liste) => liste.map((v) => `${forstavelse}${v}`);

/** Source text of a dynamic key → every key it can become. */
const MONSTRE = {
  '`dag.maned.${}`': med('dag.maned.', tall(1, 12)),
  '`dag.lang.${}`': med('dag.lang.', tall(0, 6)),
  '`dag.kort.${}`': med('dag.kort.', tall(0, 6)),
  '`retning.${}`': med('retning.', RETNING),
  '`fare.niva.${}`': med('fare.niva.', verdier('Faregrad')),
  '`ikke.${}${}`': ['ikke.faregrad', 'ikke.faregradBratt', 'ikke.tendens', 'ikke.tendensBratt'],
  '`ikke.${}`': med('ikke.', HVORFOR.filter((h) => h !== 'faregrad')),
  '`sprik.${}`': med('sprik.', verdier('Sprik')),
  '`kilde.${}`': med('kilde.', ['navn', 'vinterski', 'type', 'parkering', 'restriksjon', 'hoyde', 'kjoretid']),
  '`type.${}`': med('type.', verdier('StedType')),
  '`grunn.${}`': [...med('grunn.', ['for', 'mot']), ...med('grunn.', GRUNN)],
  '`vent.${}`': med('vent.', verdier('Vent')),
  '`svar.ingen.${}`': med('svar.ingen.', [...HVORFOR, 'blandet', 'gammel']),
  '`varsel.${}`': med('varsel.', ['arsak', 'sannsynlighet', 'utloser', 'storrelse', 'utbredelse']),
  '`stripe.${}`': med('stripe.', verdier('Lag')),
  // Sources the interface names. Kilder.tsx skips a source it has no text for, so these three must be here in phase 1.
  '`kilder.${}`': med('kilder.', ['nve-gts', 'ecmwf', 'varsom', 'regobs']),
  // The map: notices (Kartmelding handles gammel and skjul before this key), ratings from Regobs, and "Liste | Kart".
  '`kart.${}`': med('kart.', ['laster', 'ikkeKlar', 'utenWebgl', 'blandet', 'feil']),
  '`fore.${}`': med('fore.', tall(1, 5)),
  '`vis.${}`': med('vis.', ['liste', 'kart']),
};
/** A variable as the key: allowed only where the values it can hold are collected some other way. */
const VARIABLER = new Set([
  'navn',     // Verdi: the literal navn="…" attributes, collected below
  'nokkel',   // grunn.ts builds it from grunn.<kode>.<parts>; Kilder.tsx guards it with finnes()
  'linje',    // Faremerke.forklaring returns literals, collected below
  'svarNokkel(d.sjanse)', // returns literals, collected below
  '`${base}.null`',       // guarded by finnes()
]);

const rommet = new Set(Object.keys(nb).map((k) => k.split('.')[0]));
const erNokkel = (s) => /^[a-z][A-Za-z0-9]*(\.[A-Za-z0-9ÆØÅæøå_-]+)+$/.test(s) && rommet.has(s.split('.')[0]) && !/\.(json|ts|tsx|css|bin|png|svg)$/.test(s);
const monster = (n) => `\`${n.head.text}${n.templateSpans.map((s) => `\${}${s.literal.text}`).join('')}\``;

const filer = alleFiler(join(rot, 'web/src')).filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && f !== 'contracts.ts');
for (const fil of filer) {
  const kilde = ts.createSourceFile(fil, les(`web/src/${fil}`), ts.ScriptTarget.Latest, true, fil.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const hvor = (n) => `web/src/${fil}:${kilde.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
  const nokkel = (a) => {
    if (ts.isAsExpression(a) || ts.isParenthesizedExpression(a) || ts.isNonNullExpression(a)) return nokkel(a.expression);
    if (ts.isStringLiteralLike(a)) {
      brukt.add(a.text);
      if (!(a.text in nb)) feil.push(`${hvor(a)}: no text "${a.text}"`);
    } else if (ts.isConditionalExpression(a)) {
      nokkel(a.whenTrue);
      nokkel(a.whenFalse);
    } else if (ts.isTemplateExpression(a) && !VARIABLER.has(a.getText())) {
      const m = monster(a);
      if (!MONSTRE[m]) feil.push(`${hvor(a)}: undeclared key pattern ${m}: add it to check-i18n.mjs`);
      else MONSTRE[m].forEach((k) => { brukt.add(k); if (!(k in nb)) feil.push(`${hvor(a)}: no text "${k}" (from ${m})`); });
    } else if (!VARIABLER.has(a.getText())) feil.push(`${hvor(a)}: key from "${a.getText()}": declare it in check-i18n.mjs`);
  };
  const gaa = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 't' && n.arguments[0]) nokkel(n.arguments[0]);
    // A literal that looks like a key, wherever it stands: returned, passed as an attribute, put in a list.
    else if (ts.isStringLiteralLike(n) && erNokkel(n.text) && !ts.isImportDeclaration(n.parent)) {
      brukt.add(n.text);
      if (!(n.text in nb)) feil.push(`${hvor(n)}: no text "${n.text}"`);
    }
    ts.forEachChild(n, gaa);
  };
  gaa(kilde);
}

for (const fil of readdirSync(join(rot, 'web')).filter((f) => f.endsWith('.html'))) {
  for (const [, k] of les(`web/${fil}`).matchAll(/%t:([\w.]+)%/g)) {
    brukt.add(k);
    if (!(k in nb)) feil.push(`web/${fil}: no text "${k}"`);
  }
}
for (const [k, v] of Object.entries(nb)) if (typeof v !== 'string' || !v.trim()) feil.push(`nb.json: "${k}" is empty`);

if (process.argv.includes('--alle-sprak')) {
  const sprak = readdirSync(join(rot, 'web/src/i18n')).filter((f) => f.endsWith('.json') && f !== 'nb.json');
  if (!sprak.length || !existsSync(join(rot, 'web/src/i18n/en.json'))) feil.push('web/src/i18n/en.json is missing');
  for (const fil of sprak) {
    const annet = JSON.parse(les(`web/src/i18n/${fil}`));
    for (const k of Object.keys(nb)) if (!annet[k]?.trim()) feil.push(`${fil}: no text "${k}"`);
    for (const k of Object.keys(annet)) if (!(k in nb)) feil.push(`${fil}: "${k}" is not in nb.json`);
  }
}

console.log(`TESTET: ${brukt.size}`);
if (feil.length) {
  console.error([...new Set(feil)].join('\n'));
  process.exit(1);
}
