// Gate check:bestedag (spec phase-2 §6, "the pull towards normal"). On the offline run's real output: the best day of every
// published place and every area, and the areas' direction, worked out again from the scores and params.json with no code from
// pipeline/. The shown chance drifts towards normal with lead time, so a rule read from it would point at day 8 for every bad
// place. The season term (spec phase-3 §3) is worked out here too, per place and per ski day, before any area median, and
// normal is the same term on `normal`. An area's best day is one of today and the six after it, and its rule 5 sentence is counted from its own places'
// `vent` (contracts.ts, OmradeDag): those of the places not published come from the run where all are (lag-utdata.mjs).
// `--data <dir>`, `--arkiv <file>`, `--alle <dir>` and `--params <file>` check other output; `--vist` judges by the shown chance
// instead (proves it fails).
// Phase 4: the margin is measured from no more than what is normal on the day, or in the middle of the winter, and no day
// shown more than 8 points under the best shown day is named, for places and areas alike. Nor is a day the site says to wait
// for the warning on: a place day with `vent` or `ventSkog`, an area day where a quarter or more of the places have either
// (the area's shown `vent` still counts `vent` only).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const rot = fileURLToPath(new URL('..', import.meta.url));
const valg = (navn, ellers) => resolve(rot, process.argv.includes(navn) ? process.argv[process.argv.indexOf(navn) + 1] : ellers);
const data = valg('--data', '.check/data');
const les = (fil) => JSON.parse(readFileSync(join(data, fil), 'utf8'));
const prognose = les('prognose.json');
const alle = JSON.parse(readFileSync(join(valg('--alle', '.check/alle'), 'prognose.json'), 'utf8')).steder;
const omrader = les('omrader.json').omrader;
const varsom = les('varsom.json').regioner;
const arkiv = JSON.parse(readFileSync(valg('--arkiv', `.check/arkiv/${prognose.dager[0].slice(0, 4)}/${prognose.dager[0]}.json`), 'utf8'));
const modell = JSON.parse(readFileSync(valg('--params', 'pipeline/modell/params.json'), 'utf8'));
const steder = new Map(les('steder.json').map((s) => [s.id, s]));
const terreng = new Map(JSON.parse(readFileSync(join(rot, 'tests/fixtures/pipeline/steder-terreng.json'), 'utf8')).map((s) => [s.id, s]));

const SKILLER = 8;                 // points above the median
const ENDRING = 8;                 // points for "bedre" and "verre"
const VIST = 7;                    // days the area section shows weather for: today and the six after it
const VENT = ['regn-pa-sno', 'nysno-og-vind', 'mye-nysno'];        // on a tie, the first
const { x, y } = modell.kal;
const { m: sM, k: sK, d: sD } = modell.sesong;
const { w_dag, w_sprik } = modell.antatt;

/** Days since 1 November, kept within 30–212. September and October belong to the winter that is coming. */
function sesongdag(dato) {
  const aar = Number(dato.slice(0, 4)), maned = Number(dato.slice(5, 7));
  const dag = (Date.parse(`${dato}T00:00:00Z`) - Date.UTC(maned < 9 ? aar - 1 : aar, 10, 1)) / 86_400_000;
  return Math.min(212, Math.max(30, dag));
}
/** A chance 0–1 → the chance at that time of the winter, never above 0.95. */
function sesong(p, dato) {
  const q = Math.min(0.98, Math.max(0.02, p));
  return Math.min(0.95, 1 / (1 + Math.exp(-(sM + sK * Math.log(q / (1 - q)) + (sD * (sesongdag(dato) - 100)) / 50))));
}
/** What is normal on a date, in points. */
const normal = (dato) => 100 * sesong(modell.normal, dato);

/** Score → chance 0–0.95 before the season term: straight lines between the calibration's points. */
function kalibrert(score) {
  if (score <= x[0]) return y[0];
  let i = 1;
  while (i < x.length - 1 && x[i] < score) i++;
  const del = x[i] === x[i - 1] ? 1 : Math.min(1, (score - x[i - 1]) / (x[i] - x[i - 1]));
  return Math.min(0.95, y[i - 1] + del * (y[i] - y[i - 1]));
}
/** Score → raw chance in points on a ski day. */
const raa = (score, dato) => (score === null ? null : 100 * sesong(kalibrert(score), dato));
const median = (liste) => {
  const s = [...liste].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};
const vekt = (dag, sprik) => (dag === 0 ? 1 : w_dag[dag] * w_sprik[sprik ?? 'mye']);

/** The best day's index or null. `verdier`: raw points per day, null = no data. */
function beste(verdier, vist, kan, sprik, margin) {
  const med = verdier.map((v, i) => (v !== null && kan[i] ? v : null));
  const kjente = med.filter((v) => v !== null);
  if (!kjente.length) return null;
  const m = median(kjente);
  let best = null;
  med.forEach((v, i) => {
    if (v === null || v - m < margin) return;
    const verdi = vekt(i, sprik[i]) * (v - Math.min(m, normal(prognose.dager[i]), 100 * modell.normal));
    if (best === null || verdi > best.verdi + 1e-6) best = { i, verdi };
  });
  if (best === null) return null;
  const topp = Math.max(...vist.filter((_, i) => med[i] !== null));
  return topp - vist[best.i] > SKILLER ? null : best.i;
}
/** The archive holds scores with one decimal, so a day within a hair of the 8-point limit may fall either way. */
const godtatt = (verdier, vist, kan, sprik) => [SKILLER - 0.06, SKILLER + 0.06].map((margin) => {
  const i = beste(verdier, vist, kan, sprik, margin);
  return i === null ? null : prognose.dager[i];
});

const feil = [];
let testet = 1;
// The dates above are the forecast's, so the archive file must be about the same days.
if (String(arkiv.dager) !== String(prognose.dager)) feil.push('the archive file and prognose.json have different days');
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
  const verdier = rad.score.map((s, i) => (rad.sjanse[i] === null ? null : raa(s, prognose.dager[i])));
  // The shown chance must follow from the raw one, or this gate reads the scores wrongly.
  verdier.forEach((v, i) => {
    if (v === null) return;
    const vanlig = normal(prognose.dager[i]);
    const ventet = Math.max(0, Math.min(95, vanlig + vekt(i, rad.sprik[i]) * (v - vanlig)));
    if (Math.abs(ventet - rad.sjanse[i]) > 1) feil.push(`${id} day ${i}: shown ${rad.sjanse[i]}, but the score gives ${ventet.toFixed(1)}`);
  });
  const kan = p.dager.map((d) => KAN(d.fare.niva, d.fare.status) && !stengt(id, d.dato) && !d.vent && !d.ventSkog);
  const ventet = godtatt(vist ? rad.sjanse : verdier, rad.sjanse, kan, rad.sprik);
  if (!ventet.includes(p.besteDag)) feil.push(`${id}: besteDag ${p.besteDag}, the rule gives ${ventet[0]}`);
  telling[p.besteDag === null ? 'utenDag' : 'medDag']++;
}

// ── The places in both runs are the same places ──
testet++;
for (const [id, p] of Object.entries(prognose.steder)) {
  if (!isDeepStrictEqual(alle[id]?.dager, p.dager)) feil.push(`${id}: not the same days in the run with every place published`);
}

// ── Areas: every place that isn't rejected, by Varsom region, Sweden as one ──
const medVent = { satt: 0, tom: 0, under: 0 };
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
  const verdier = perDag((rad, i) => (rad.sjanse[i] === null ? null : raa(rad.score[i], prognose.dager[i])));
  const sprik = prognose.dager.map((_, i) => {
    const med = g.filter((rad) => rad.sjanse[i] !== null);
    const k = med.map((rad) => ['enig', 'litt', 'mye'].indexOf(rad.sprik[i])).filter((n) => n >= 0);
    return verdier[i] !== null && k.length && 2 * k.length >= med.length ? ['enig', 'litt', 'mye'][Math.ceil(median(k))] : null;
  });
  const fare = varsom.find((r) => r.id === o.region);
  // Every place of the area with data, published or not.
  const medlemmer = Object.entries(arkiv.steder).filter(([id, rad]) => regionAv(id) === o.region && rad.sjanse.some((s) => s !== null));
  const venter = prognose.dager.map((_, i) => {
    const dager = medlemmer.map(([id]) => alle[id]?.dager[i]);
    const har = dager.filter((d) => (d?.vent ?? d?.ventSkog) != null).length;
    const n = dager.filter((d) => (d?.vent ?? d?.ventSkog) != null || d?.sjanse != null).length;
    return har > 0 && 4 * har >= n;
  });
  const kan = prognose.dager.map((d, i) => {
    if (venter[i]) return false;
    if (o.region === SVERIGE) return true;
    const f = fare?.dager.find((x) => x.dato === d)?.fare;
    return !!f && KAN(f.niva, f.status);
  });
  const dag = godtatt((vist ? perDag((rad, i) => rad.sjanse[i]) : verdier).slice(0, VIST), o.dager.slice(0, VIST).map((d) => d.sjanse), kan.slice(0, VIST), sprik.slice(0, VIST));
  if (!dag.includes(o.besteDag)) feil.push(`${o.navn}: besteDag ${o.besteDag}, the rule gives ${dag[0]}`);
  testet++;
  if (o.besteDag !== null && !prognose.dager.slice(0, VIST).includes(o.besteDag)) {
    feil.push(`${o.navn}: besteDag ${o.besteDag} is beyond the days the section shows (to ${prognose.dager[VIST - 1]})`);
  }
  // Rule 5: a place with neither a chance nor a `vent` that day says nothing either way, and isn't counted.
  prognose.dager.forEach((dato, i) => {
    testet++;
    const dager = medlemmer.map(([id]) => alle[id]?.dager[i]);
    if (dager.some((d) => d?.dato !== dato)) {
      feil.push(`${o.navn} ${dato}: a place of the area is missing from the run with every place published`);
      return;
    }
    const har = dager.map((d) => d.vent).filter((v) => v !== null);
    const antall = dager.filter((d) => d.vent !== null || d.sjanse !== null).length;
    const flest = (v) => har.filter((x) => x === v).length;
    const skal = har.length && 4 * har.length >= antall ? VENT.reduce((a, b) => (flest(b) > flest(a) ? b : a)) : null;
    medVent[skal ? 'satt' : 'tom']++;
    if (har.length && !skal) medVent.under++;
    const vent = o.dager[i]?.vent ?? null;             // a missing field is check:kontrakt:utdata's to report
    if (vent !== skal) feil.push(`${o.navn} ${dato}: vent ${vent}, but ${har.length} of ${antall} places have one, so ${skal}`);
  });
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
testet++;
if (!medVent.satt || !medVent.tom) feil.push(`area days with rule 5: ${medVent.satt}, without: ${medVent.tom}. Both kinds are needed`);

console.log(`TESTET: ${testet}`);
console.log(`${telling.medDag} places with a best day, ${telling.utenDag} without, ${omrader.length} areas`);
console.log(`area days: ${medVent.satt} with rule 5, ${medVent.tom} without (${medVent.under} of them with places under a quarter)`);
if (feil.length) {
  console.error(feil.slice(0, 40).join('\n'));
  process.exit(1);
}
