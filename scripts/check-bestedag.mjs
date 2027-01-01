// Gate check:bestedag (spec phase-2 §6, "the pull towards normal"). On the offline run's real output: the best day of every
// published place and every area, and the areas' direction, worked out again from the scores and params.json with no code from
// pipeline/. The shown chance drifts towards normal with lead time, so a rule read from it would point at day 8 for every bad
// place. `--data <dir>` and `--arkiv <file>` check other output; `--vist` judges by the shown chance instead (proves it fails).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rot = fileURLToPath(new URL('..', import.meta.url));
const valg = (navn, ellers) => resolve(rot, process.argv.includes(navn) ? process.argv[process.argv.indexOf(navn) + 1] : ellers);
const data = valg('--data', '.check/data');
const les = (fil) => JSON.parse(readFileSync(join(data, fil), 'utf8'));
const prognose = les('prognose.json');
const omrader = les('omrader.json').omrader;
const varsom = les('varsom.json').regioner;
const arkiv = JSON.parse(readFileSync(valg('--arkiv', `.check/arkiv/${prognose.dager[0].slice(0, 4)}/${prognose.dager[0]}.json`), 'utf8'));
const modell = JSON.parse(readFileSync(join(rot, 'pipeline/modell/params.json'), 'utf8'));
const steder = new Map(les('steder.json').map((s) => [s.id, s]));
const terreng = new Map(JSON.parse(readFileSync(join(rot, 'tests/fixtures/pipeline/steder-terreng.json'), 'utf8')).map((s) => [s.id, s]));

const SKILLER = 8;                 // points above the median
const ENDRING = 8;                 // points for "bedre" and "verre"
const { x, y } = modell.kal;
const { w_dag, w_sprik } = modell.antatt;

/** Score → raw chance in points: straight lines between the calibration's points, at most 95. */
function raa(score) {
  if (score === null) return null;
  if (score <= x[0]) return 100 * y[0];
  let i = 1;
  while (i < x.length - 1 && x[i] < score) i++;
  const del = x[i] === x[i - 1] ? 1 : Math.min(1, (score - x[i - 1]) / (x[i] - x[i - 1]));
  return 100 * Math.min(0.95, y[i - 1] + del * (y[i] - y[i - 1]));
}
const median = (liste) => {
  const s = [...liste].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const vekt = (dag, sprik) => (dag === 0 ? 1 : w_dag[dag] * w_sprik[sprik ?? 'mye']);

/** The best day's index or null. `verdier`: raw points per day, null = no data. */
function beste(verdier, kan, sprik, margin) {
  const med = verdier.map((v, i) => (v !== null && kan[i] ? v : null));
  const kjente = med.filter((v) => v !== null);
  if (!kjente.length) return null;
  const m = median(kjente);
  let best = null;
  med.forEach((v, i) => {
    if (v === null || v - m < margin) return;
    const verdi = vekt(i, sprik[i]) * (v - Math.min(m, 100 * modell.normal));
    if (best === null || verdi > best.verdi + 1e-6) best = { i, verdi };
  });
  return best?.i ?? null;
}
/** The archive holds scores with one decimal, so a day within a hair of the 8-point limit may fall either way. */
const godtatt = (verdier, kan, sprik) => [SKILLER - 0.06, SKILLER + 0.06].map((margin) => {
  const i = beste(verdier, kan, sprik, margin);
  return i === null ? null : prognose.dager[i];
});

const feil = [];
let testet = 0;
const telling = { medDag: 0, utenDag: 0 };
const KAN = (niva, status) => status !== 'mangler' && (niva ?? 0) < 4;
const fakta = JSON.parse(readFileSync(join(rot, 'tests/fixtures/pipeline/steder.json'), 'utf8'));
const stengt = (id, dato) => (fakta.find((s) => s.id === id)?.stengt ?? []).some(({ fra, til }) => {
  const md = dato.slice(5);
  return fra <= til ? md >= fra && md <= til : md >= fra || md <= til;
});
const vist = process.argv.includes('--vist');

// ── Places ──
for (const [id, p] of Object.entries(prognose.steder)) {
  testet++;
  const rad = arkiv.steder[id];
  if (!rad) { feil.push(`${id}: not in the archive`); continue; }
  const verdier = rad.score.map((s, i) => (rad.sjanse[i] === null ? null : raa(s)));
  // The shown chance must follow from the raw one, or this gate reads the scores wrongly.
  verdier.forEach((v, i) => {
    if (v === null) return;
    const ventet = Math.max(0, Math.min(95, 100 * modell.normal + vekt(i, rad.sprik[i]) * (v - 100 * modell.normal)));
    if (Math.abs(ventet - rad.sjanse[i]) > 1) feil.push(`${id} day ${i}: shown ${rad.sjanse[i]}, but the score gives ${ventet.toFixed(1)}`);
  });
  const kan = p.dager.map((d) => KAN(d.fare.niva, d.fare.status) && !stengt(id, d.dato));
  const ventet = godtatt(vist ? rad.sjanse : verdier, kan, rad.sprik);
  if (!ventet.includes(p.besteDag)) feil.push(`${id}: besteDag ${p.besteDag}, the rule gives ${ventet[0]}`);
  telling[p.besteDag === null ? 'utenDag' : 'medDag']++;
}

// ── Areas: every place that isn't rejected, by Varsom region, Sweden as one ──
const SVERIGE = 9001;
const regionAv = (id) => steder.get(id)?.varsomRegion ?? terreng.get(id)?.varsomRegion ?? SVERIGE;
const grupper = new Map();
for (const [id, rad] of Object.entries(arkiv.steder)) {
  if (!rad.sjanse.some((s) => s !== null)) continue;
  const r = regionAv(id);
  grupper.set(r, [...(grupper.get(r) ?? []), rad]);
}
const ventet = [...grupper].filter(([, g]) => g.length >= 3).map(([r]) => r).sort((a, b) => a - b);
testet++;
if (String(omrader.map((o) => o.region).sort((a, b) => a - b)) !== String(ventet)) {
  feil.push(`areas ${omrader.map((o) => o.region)}, but three or more places have data in ${ventet}`);
}
for (const o of omrader) {
  const g = grupper.get(o.region) ?? [];
  testet++;
  if (o.antall !== g.length) feil.push(`${o.navn}: antall ${o.antall}, counted ${g.length}`);
  const perDag = (f) => prognose.dager.map((_, i) => {
    const v = g.map((rad) => f(rad, i)).filter((n) => n !== null);
    return v.length >= 3 ? median(v) : null;
  });
  const verdier = perDag((rad, i) => (rad.sjanse[i] === null ? null : raa(rad.score[i])));
  const sprik = prognose.dager.map((_, i) => {
    const med = g.filter((rad) => rad.sjanse[i] !== null);
    const k = med.map((rad) => ['enig', 'litt', 'mye'].indexOf(rad.sprik[i])).filter((n) => n >= 0);
    return verdier[i] !== null && k.length && 2 * k.length >= med.length ? ['enig', 'litt', 'mye'][Math.ceil(median(k))] : null;
  });
  const fare = varsom.find((r) => r.id === o.region);
  const kan = prognose.dager.map((d) => {
    if (o.region === SVERIGE) return true;
    const f = fare?.dager.find((x) => x.dato === d)?.fare;
    return !!f && KAN(f.niva, f.status);
  });
  const dag = godtatt(vist ? perDag((rad, i) => rad.sjanse[i]) : verdier, kan, sprik);
  if (!dag.includes(o.besteDag)) feil.push(`${o.navn}: besteDag ${o.besteDag}, the rule gives ${dag[0]}`);
  const snitt = (fra, til) => (verdier.slice(fra, til).some((v) => v === null) ? null : verdier.slice(fra, til).reduce((a, b) => a + b, 0) / (til - fra));
  const [naa, senere] = [snitt(0, 2), snitt(3, 7)];
  const endring = naa === null || senere === null ? null : senere - naa;
  const retning = (e) => (e === null ? null : e >= ENDRING ? 'bedre' : e <= -ENDRING ? 'verre' : 'likt');
  testet++;
  const ok = endring === null ? o.retning === null : [endring - 0.06, endring + 0.06].map(retning).includes(o.retning);
  if (!ok) feil.push(`${o.navn}: retning ${o.retning}, but days 3–6 are ${endring?.toFixed(1)} points from days 0–1`);
}
// A run where nothing, or everything, stands out would prove nothing either way.
testet++;
if (!telling.medDag || !telling.utenDag) feil.push(`places with a best day: ${telling.medDag}, without: ${telling.utenDag}. Both kinds are needed`);

console.log(`TESTET: ${testet}`);
console.log(`${telling.medDag} places with a best day, ${telling.utenDag} without, ${omrader.length} areas`);
if (feil.length) {
  console.error(feil.slice(0, 40).join('\n'));
  process.exit(1);
}
