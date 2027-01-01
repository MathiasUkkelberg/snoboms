// Gate check:kildebrudd, the drill. Each source dies in four ways, with and without a cache, offline through the real
// pipeline. Every output is also judged by the contract, the safety rules and the privacy rules. Spec phase-1 WP7.
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { alleFiler } from './lib/filer.ts';
import { sjekkSikkerhet } from './lib/sikkerhet.mjs';

const rot = fileURLToPath(new URL('..', import.meta.url));
const arbeid = join(rot, '.check/kildebrudd');
const py = existsSync(join(rot, '.venv/bin/python')) ? join(rot, '.venv/bin/python') : 'python';
const OPPTAK = 'tests/fixtures/pipeline';
// Two clocks on one day: the cache is filled at T1 and the source dies at T2, so an old `hentet` can't pass for a new one.
const T1 = '2026-12-31T15:45:00Z';
const T2 = '2026-12-31T20:45:00Z';
const KILDER = ['nve-gts', 'ecmwf', 'varsom'];
const ARTER = ['500', 'tidsavbrudd', 'soppel', 'tom'];

const feil = [];
let testet = 0;
const krev = (ok, tekst) => {
  testet++;
  if (!ok) feil.push(tekst);
};

const miljo = { ...process.env };
delete miljo.SNOBOMS_BRUDD;
delete miljo.SNOBOMS_LES_ARKIV;

const prosess = (kommando, args) =>
  new Promise((ferdig) => {
    const p = spawn(kommando, args, { cwd: rot, env: miljo, timeout: 120_000 });
    let logg = '';
    for (const s of [p.stdout, p.stderr]) s.on('data', (d) => (logg += d));
    p.on('error', (e) => ferdig({ kode: null, logg: e.message }));
    p.on('close', (kode) => ferdig({ kode, logg }));
  });

const les = (mappe, navn) => JSON.parse(readFileSync(join(mappe, `${navn}.json`), 'utf8'));
const innhold = (mappe) => Object.fromEntries(alleFiler(mappe).map((f) => [f, readFileSync(join(mappe, f), 'utf8')]));
const status = (mappe) => Object.fromEntries(les(mappe, 'meta').kilder.map((k) => [k.id, k]));
/** One value per place-day, keyed "id date". */
const perDag = (mappe, hent) =>
  new Map(Object.entries(les(mappe, 'prognose').steder).flatMap(([id, s]) => s.dager.map((d, q) => [`${id} ${d.dato}`, hent(d, q, id)])));

async function kjor(navn, { na, cache, brudd, forrige }) {
  const mappe = join(arbeid, navn);
  const ut = join(mappe, 'data');
  const arkiv = join(mappe, 'arkiv');
  mkdirSync(mappe, { recursive: true });
  if (cache) cpSync(cache, join(mappe, 'cache'), { recursive: true });
  if (forrige) cpSync(forrige, ut, { recursive: true });
  const args = ['-m', 'pipeline.kjor', '--ut', ut, '--opptak', OPPTAK, '--na', na, '--cache', join(mappe, 'cache'), '--arkiv', arkiv];
  if (brudd) args.push('--brudd', brudd);
  const r = await prosess(py, args);
  return { ...r, ut, arkiv, cache: join(mappe, 'cache') };
}

// The recorded answers themselves, read here without the pipeline: a level must be the one issued FOR THAT DATE. Comparing
// prognose.json with varsom.json can't show that, since one lookup fills both.
const opptak = JSON.parse(gunzipSync(readFileSync(join(rot, OPPTAK, 'varsom.json.gz'))).toString('utf8'));
const iOslo = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Oslo', dateStyle: 'short', timeStyle: 'medium' });

function motOpptaket(ut) {
  const avvik = [];
  const friskt = status(ut).varsom.ok;
  const omrade = Object.fromEntries(les(ut, 'steder').map((s) => [s.id, s.varsomRegion]));
  for (const [id, s] of Object.entries(les(ut, 'prognose').steder)) {
    for (const { dato, fare } of s.dager) {
      if (omrade[id] === null) continue;
      const post = opptak[`${omrade[id]}_1`]?.find((v) => v.ValidFrom.slice(0, 10) === dato && v.DangerLevel !== '0');
      if (fare.niva !== null) {
        const riktig = post && Number(post.DangerLevel) === fare.niva && post.IsTendency === (fare.status === 'tendens') &&
          iOslo.format(new Date(fare.publisert)) === post.PublishTime.slice(0, 19).replace('T', ' ');
        if (!riktig) avvik.push(`${id} ${dato}: level ${fare.niva} (${fare.publisert}) is not what was issued for that date`);
      } else if (post && friskt) avvik.push(`${id} ${dato}: level ${post.DangerLevel} was issued and is not shown`);
    }
  }
  return avvik;
}

/** Contract, safety, the warnings as issued and privacy of one output. */
async function vurder(navn, ut) {
  const avvik = motOpptaket(ut);
  krev(!avvik.length, `${navn}: ${avvik.slice(0, 3).join('; ')}`);
  const k = await prosess('node', ['scripts/check-kontrakt.mjs', '--data', ut]);
  krev(k.kode === 0, `${navn}: breaks the contract\n${k.logg.slice(-500)}`);
  const s = sjekkSikkerhet(ut);
  krev(!s.feil.length, `${navn}: ${s.feil.slice(0, 4).join('; ')}`);
  const p = await prosess('node', ['scripts/check-privat.mjs', '--data', ut]);
  krev(p.kode === 0, `${navn}: check:privat\n${p.logg.slice(-500)}`);
}

rmSync(arbeid, { recursive: true, force: true });
const prim = await kjor('prim', { na: T1 });
const kontroll = prim.kode === 0 ? await kjor('kontroll', { na: T2, cache: prim.cache }) : null;
if (prim.kode !== 0 || kontroll.kode !== 0) {
  console.log('TESTET: 0');
  console.error(`the pipeline fails with every source alive:\n${(kontroll ?? prim).logg.slice(-1500)}`);
  process.exit(1);
}
for (const [navn, r, na] of [['prim', prim, T1], ['kontroll', kontroll, T2]]) {
  krev(Object.values(status(r.ut)).every((k) => k.ok && k.hentet === na), `${navn}: not every source is ok at ${na}`);
  await vurder(navn, r.ut);
}
const primFare = perDag(prim.ut, (d) => d.fare);
const kontrollSjanse = perDag(kontroll.ut, (d) => d.sjanse);
const land = Object.fromEntries(les(prim.ut, 'steder').map((s) => [s.id, s.land]));
krev([...primFare.values()].some((f) => f.niva !== null), 'the recording holds no danger level, so the Varsom drill would prove nothing');
krev([...kontrollSjanse].some(([n, s]) => n.endsWith('2027-01-06') && s !== null), 'no number on day 6 even with ECMWF, so the drill would prove nothing');

for (const kilde of KILDER) {
  for (const art of ARTER) {
    const brudd = `${kilde}=${art}`;

    // With a cache: the last good answer, with its old time.
    let navn = `${brudd} with cache`;
    let r = await kjor(`${kilde}-${art}-cache`, { na: T2, cache: prim.cache, brudd });
    krev(r.kode === 0, `${navn}: exit ${r.kode}\n${r.logg.slice(-500)}`);
    if (r.kode === 0) {
      const st = status(r.ut);
      krev(les(r.ut, 'meta').kjort === T2, `${navn}: kjort is not the time of the run`);
      krev(!st[kilde].ok && st[kilde].hentet === T1 && !!st[kilde].feil, `${navn}: ${kilde} should be ok:false with hentet ${T1}, is ${JSON.stringify(st[kilde])}`);
      krev(KILDER.every((k) => k === kilde || (st[k].ok && st[k].hentet === T2)), `${navn}: a healthy source is not ok at ${T2}`);
      krev(isDeepStrictEqual(perDag(r.ut, (d) => d.sjanse), kontrollSjanse), `${navn}: the numbers differ from a run with every source alive`);
      if (kilde === 'varsom') krev(isDeepStrictEqual(perDag(r.ut, (d) => d.fare), primFare), `${navn}: not the last good warning for the same date`);
      krev(existsSync(r.arkiv) === (kilde !== 'nve-gts'), `${navn}: ${kilde === 'nve-gts' ? 'old NVE data was archived as today' : 'no archive file'}`);
      await vurder(navn, r.ut);
    }

    // Without a cache.
    navn = `${brudd} without cache`;
    const nveDod = kilde === 'nve-gts';
    r = await kjor(`${kilde}-${art}-tom`, { na: T2, brudd, forrige: nveDod ? prim.ut : null });
    if (nveDod) {
      krev(r.kode === 1, `${navn}: exit ${r.kode}, the run must stop so nothing is deployed`);
      krev(isDeepStrictEqual(innhold(r.ut), innhold(prim.ut)), `${navn}: the previous data was touched`);
      krev(!existsSync(r.arkiv), `${navn}: an archive file was written`);
      continue;
    }
    krev(r.kode === 0, `${navn}: exit ${r.kode}\n${r.logg.slice(-500)}`);
    if (r.kode !== 0) continue;
    const st = status(r.ut);
    krev(!st[kilde].ok && st[kilde].hentet === null, `${navn}: ${kilde} should be ok:false and never fetched, is ${JSON.stringify(st[kilde])}`);
    if (kilde === 'ecmwf') {
      const dager = [...perDag(r.ut, (d, q) => [d, q]).values()];
      krev(dager.every(([d]) => d.vind === null && d.temp === null), `${navn}: ski-hour weather without ECMWF`);
      krev(dager.every(([d, q]) => q < 5 || (d.sjanse === null && !d.rangering.rangert)), `${navn}: a number after NVE's wind ends`);
      krev(dager.some(([d]) => d.sjanse !== null), `${navn}: no numbers at all, NVE's wind should carry the first days`);
    } else {
      const dager = [...perDag(r.ut, (d, q, id) => [d, q, id]).values()];
      const norske = dager.filter(([, , id]) => land[id] === 'NO');
      krev(dager.every(([d]) => d.fare.niva === null), `${navn}: a danger level out of nowhere`);
      krev(norske.every(([d, q]) => d.fare.status === (q < 2 ? 'mangler' : 'ikke-vurdert')), `${navn}: today and tomorrow must be "mangler", later "ikke-vurdert"`);
      krev(norske.every(([d, q]) => q > 1 || !d.rangering.rangert), `${navn}: ranked without today's or tomorrow's warning`);
    }
    await vurder(navn, r.ut);
  }
}

// The days go by and Varsom stays dead: a warning may only be shown for its own date.
for (const na of ['2027-01-01T15:45:00Z', '2027-01-02T15:45:00Z']) {
  const navn = `varsom dead since 31 December, run ${na.slice(0, 10)}`;
  const r = await kjor(`senere-${na.slice(0, 10)}`, { na, cache: prim.cache, brudd: 'varsom=500' });
  krev(r.kode === 0, `${navn}: exit ${r.kode}\n${r.logg.slice(-500)}`);
  if (r.kode !== 0) continue;
  krev(les(r.ut, 'prognose').dager[0] === na.slice(0, 10), `${navn}: day 0 is not the day of the run`);
  krev(status(r.ut).varsom.hentet === T1, `${navn}: hentet moved although Varsom is dead`);
  const fare = perDag(r.ut, (d, q) => [d.fare, q]);
  const annen = [...fare].filter(([n, [f]]) => f.niva !== null && !isDeepStrictEqual(f, primFare.get(n)));
  krev(!annen.length, `${navn}: a level that was not published for that date: ${annen.slice(0, 3).map(([n]) => n).join(', ')}`);
  const hull = [...fare].filter(([n, [f, q]]) => q < 2 && land[n.split(' ')[0]] === 'NO' && !primFare.has(n) && f.status !== 'mangler');
  krev(!hull.length, `${navn}: today or tomorrow without a cached warning is not "mangler": ${hull.slice(0, 3).map(([n]) => n).join(', ')}`);
  await vurder(navn, r.ut);
}

// Regobs and the terrain cells are extras: dead, they change nothing in the ranking. Seven hours after the cache was
// filled, so the cells are asked for again (a set younger than 5.5 h is used as it is).
const T3 = '2026-12-31T22:45:00Z';
const frisk = await kjor('ekstra-kontroll', { na: T3, cache: prim.cache });
krev(frisk.kode === 0 && existsSync(join(frisk.ut, 'celler.json')) && les(frisk.ut, 'obs').observasjoner.length > 0,
  'with every source alive there are no cells or no observations, so the drill would prove nothing');
if (frisk.kode === 0) {
  for (const kilde of ['regobs', 'nve-celler']) {
    for (const art of ARTER) {
      for (const medCache of [true, false]) {
        const navn = `${kilde}=${art} ${medCache ? 'with' : 'without'} cache`;
        const r = await kjor(`${kilde}-${art}-${medCache ? 'cache' : 'tom'}`, { na: T3, cache: medCache ? prim.cache : null, brudd: `${kilde}=${art}` });
        krev(r.kode === 0, `${navn}: exit ${r.kode}\n${r.logg.slice(-500)}`);
        if (r.kode !== 0) continue;
        const st = status(r.ut);
        krev(KILDER.every((k) => st[k].ok && st[k].hentet === T3), `${navn}: a source the ranking stands on is not ok at ${T3}`);
        krev(isDeepStrictEqual(les(r.ut, 'prognose').steder, les(frisk.ut, 'prognose').steder), `${navn}: the ranking changed`);
        krev(existsSync(r.arkiv), `${navn}: no archive file`);
        const skann = existsSync(join(r.ut, 'celler.json')) ? les(r.ut, 'celler') : null;
        if (kilde === 'regobs') {
          krev(!st.regobs.ok && st.regobs.hentet === (medCache ? T1 : null), `${navn}: regobs status is ${JSON.stringify(st.regobs)}`);
          krev((les(r.ut, 'obs').observasjoner.length > 0) === medCache, `${navn}: observations ${medCache ? 'gone, although cached' : 'out of nowhere'}`);
          krev(skann?.hentet === T3, `${navn}: the terrain scan suffered`);
        } else if (medCache) krev(skann?.hentet === T1, `${navn}: the last complete cells should be used with their old time, got ${skann?.hentet}`);
        else krev(skann === null && !existsSync(join(r.ut, 'celler')), `${navn}: cells out of nowhere`);
        await vurder(navn, r.ut);
      }
    }
  }
}

console.log(`TESTET: ${testet}`);
if (feil.length) {
  console.error(feil.slice(0, 30).join('\n'));
  if (feil.length > 30) console.error(`... and ${feil.length - 30} more`);
  process.exit(1);
}
