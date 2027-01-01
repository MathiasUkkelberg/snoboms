// Gate check:sikkerhet:kart. Spec phase-2 §4 on the pixels of the terrain scan: flis() is drawn for every state a cell can
// be in, and judged against this file's own copy of the table. It never asks celleVisning() what is allowed.
// `--kilde <dir>` judges another copy of web/src/ (used to prove that the gate fails).
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const rot = fileURLToPath(new URL('..', import.meta.url));
const k = process.argv.indexOf('--kilde');
const kilde = k > -1 ? resolve(process.argv[k + 1] ?? '') : join(rot, 'web/src');
const hent = (fil) => import(pathToFileURL(join(kilde, fil)).href);
const { ferskhetCeller } = await hent('contracts.ts');
const { celleDag, fareFor, flis, lesIndeks } = await hent('kart/flis.ts');
const { hullfarge, snofarge } = await hent('stil/skala.ts');
const { iNett, nett, tilPiksel } = await hent('kart/utm33.ts');

const feil = [];
let testet = 0;
const krev = (ok, tekst) => {
  testet++;
  if (!ok) feil.push(tekst);
};

// ── §4, copied by hand ──
/** Age of the data in hours: over 12 = old but shown, over 30 = no colour on the whole map. */
const SKJULT = (timer) => timer > 30;
/** 'farge', 'monster' (snow colour broken by the pattern) or 'ingen'. vent = SAFETY rule 5 in the cell. */
function krav(fare, vent, sjanse, timer) {
  if (SKJULT(timer) || fare === null || fare.status === 'mangler' || sjanse === null) return 'ingen';
  if (fare.niva === 4 || fare.niva === 5) return 'ingen';
  return fare.niva === 3 || vent ? 'monster' : 'farge';
}

const DATO = '2026-12-31';
const REGION = 3022;                              // Trollheimen: any id that varsom.json holds
const VILLREIN = 0x8000, SVERIGE = 9001;
const fare = (status, niva) => ({ status, niva, region: REGION, publisert: '2026-12-30T15:00:00Z', lenke: 'https://www.varsom.no/' });
/** [name, region in the cell index, that region's warning, or null = varsom.json has nothing for it] */
const TILSTANDER = [
  ...['varslet', 'tendens'].flatMap((s) => [1, 2, 3, 4, 5].map((n) => [`${s} ${n}`, REGION, fare(s, n)])),
  ['B region, not assessed', REGION, fare('ikke-vurdert', null)],
  ['warning not fetched', REGION, fare('mangler', null)],
  ['unknown region', 1234, null],
  ['Sweden', SVERIGE, null],
];
const varsomFil = (f) => ({ kjort: `${DATO}T15:00:00Z`, regioner: f ? [{ id: REGION, dager: [{ dato: DATO, fare: f }] }] : [] });
const ventetFare = (region, f) => (region === SVERIGE ? { status: 'utenfor-norge', niva: null } : f);

const NA = new Date(`${DATO}T15:00:00Z`);
const siden = (timer) => new Date(NA.getTime() - timer * 3_600_000).toISOString();
/** meta.json and celler.json with their own ages, through the rule kart calls. */
const alder = (kilder, celler) =>
  ferskhetCeller({ kilder: ['nve-gts', 'ecmwf', 'varsom'].map((id) => ({ id, hentet: siden(kilder) })) }, { hentet: siden(celler) }, NA);
const ALDRE = [[1, 1], [13, 1], [1, 13], [31, 1], [1, 31]];      // [ranking sources, cells], hours

// ── One test tile per zoom, around a point between Oppdal and Trollheimen ──
const gtsVed = (x, y) => Math.floor((8_000_000 - y) / 1000) * 1195 + Math.floor((x + 75_000) / 1000);
function flisVed(z, lon = 9.4, lat = 62.65) {
  const [px, py] = tilPiksel(lon, lat, z).map(Math.floor);
  const x = Math.floor(px / 256), y = Math.floor(py / 256);
  return { z, x, y, g: nett(z, x, y) };
}
const gtsIPiksel = ({ g }, px, py) => gtsVed(...iNett(g, px + 0.5, py + 0.5));
function lagIndeks(celler) {
  const s = [...celler].sort((a, b) => a.gts - b.gts);
  const N = s.length, buf = new ArrayBuffer(9 * N), d = new DataView(buf);
  s.forEach((c, i) => {
    d.setUint32(4 * i, c.gts, true);
    d.setUint16(4 * N + 2 * i, 900, true);
    d.setUint16(6 * N + 2 * i, c.region, true);
    d.setUint8(8 * N + i, 0xff);
  });
  return { ix: lesIndeks(buf, N), rekkefolge: s };
}

const HEL = new Uint8Array(256 * 256).fill(1), TOM = new Uint8Array(256 * 256);
/** What the painted pixels of a tile are. */
function mal(bilde, sjanse, tema) {
  const snø = snofarge(sjanse ?? 0, tema), hull = hullfarge(tema), d = bilde.data;
  let farge = 0, hulrom = 0, annet = 0;
  for (let o = 0; o < d.length; o += 4) {
    if (d[o + 3] === 0) continue;
    if (d[o + 3] === 255 && d[o] === hull[0] && d[o + 1] === hull[1] && d[o + 2] === hull[2]) hulrom++;
    else if (d[o + 3] < 255 && d[o] === snø[0] && d[o + 1] === snø[1] && d[o + 2] === snø[2]) farge++;
    else annet++;
  }
  return { farge, hulrom, annet };
}
const passer = (m, ventet) =>
  m.annet === 0 && (ventet === 'ingen' ? m.farge + m.hulrom === 0 : ventet === 'farge' ? m.farge > 0 && m.hulrom === 0 : m.farge > 0 && m.hulrom > 0);

// Every state on the pixels: whole cells at z8 and z10, and masked at z12.
for (const z of [8, 10, 12]) {
  const t = flisVed(z);
  const senter = gtsIPiksel(t, 128, 128);
  // A block of cells round the middle of the tile, so there is something to paint at every zoom.
  const gts = [-2, -1, 0, 1, 2].flatMap((r) => [-2, -1, 0, 1, 2].map((c) => senter + r * 1195 + c));
  for (const [navn, region, f] of TILSTANDER) {
    for (const villrein of [0, VILLREIN]) {
      const { ix } = lagIndeks(gts.map((g) => ({ gts: g, region: region | villrein })));
      for (const vent of [false, true]) {
        for (const sjanse of [70, null]) {
          for (const [kilder, celler] of ALDRE) {
            // The wild reindeer bit, the ages and missing values change the cell, not the zoom: one zoom covers them.
            if (z !== 10 && (villrein || kilder > 13 || celler > 13 || sjanse === null)) continue;
            const bytes = new Uint8Array(2 * gts.length).fill((sjanse ?? 127) | (vent ? 128 : 0), 0, gts.length);
            const varsom = varsomFil(f);
            const dag = celleDag(ix, bytes, (r) => fareFor(varsom, r, DATO), alder(kilder, celler));
            const ventet = krav(ventetFare(region, f), vent, sjanse, Math.max(kilder, celler));
            for (const tema of ['lys', 'mork']) {
              const m = mal(flis(t.z, t.x, t.y, dag, z >= 11 ? HEL : null, tema), sjanse, tema);
              krev(passer(m, ventet), `z${z} ${tema}: ${navn}${villrein ? ' (reindeer)' : ''}${vent ? ', rule 5' : ''}, chance ${sjanse}, ` +
                `${kilder}/${celler} h: should be ${ventet}, pixels ${JSON.stringify(m)}`);
              if (z >= 11) {
                for (const maske of [null, TOM]) {
                  krev(passer(mal(flis(t.z, t.x, t.y, dag, maske, tema), sjanse, tema), 'ingen'), `z${z}: ${navn} is painted without a slope mask`);
                }
              }
            }
          }
        }
      }
    }
  }
  // Two regions in one tile: a level 4 cell beside a level 1 cell stays bare.
  const midt = gtsIPiksel(t, 128, 128);
  const { ix, rekkefolge } = lagIndeks([{ gts: midt, region: REGION }, { gts: midt + 1, region: 3024 }]);
  const dag = celleDag(ix, new Uint8Array([70, 70, 0, 0]), (r) => fare('varslet', r === rekkefolge.find((c) => c.gts === midt).region ? 4 : 1), 'fersk');
  const d = flis(t.z, t.x, t.y, dag, z >= 11 ? HEL : null, 'lys').data;
  let blødd = 0, malt = 0;
  for (let py = 0; py < 256; py++) {
    for (let px = 0; px < 256; px++) {
      if (d[(py * 256 + px) * 4 + 3] === 0) continue;
      malt++;
      if (gtsIPiksel(t, px, py) !== midt + 1) blødd++;
    }
  }
  krev(blødd === 0 && (malt > 0 || z >= 11), `z${z}: ${blødd} pixels of colour outside the level 1 cell (${malt} painted)`);
}

// The recorded day files, cell by cell, as celleDag() hands them to flis().
const fix = join(rot, 'tests/fixtures/web/normal');
if (existsSync(join(fix, 'celler.json'))) {
  const les = (n) => JSON.parse(readFileSync(join(fix, n), 'utf8'));
  const meta = les('celler.json'), varsom = les('varsom.json');
  const ix = lesIndeks(new Uint8Array(readFileSync(join(fix, `celler-index.${meta.versjon}.bin`))).buffer, meta.antall);
  for (const dato of meta.dager) {
    const bytes = new Uint8Array(readFileSync(join(fix, `celler/${dato}.bin`)));
    const dag = celleDag(ix, bytes, (r) => fareFor(varsom, r, dato), 'fersk');
    let avvik = 0;
    for (let i = 0; i < meta.antall; i++) {
      const region = ix.region[i] & ~VILLREIN;
      const f = region === SVERIGE ? { status: 'utenfor-norge', niva: null } : varsom.regioner.find((r) => r.id === region)?.dager.find((x) => x.dato === dato)?.fare ?? null;
      const s = bytes[i] & 127;
      const ventet = krav(f, (bytes[i] & 128) !== 0, s <= 95 ? s : null, 0);
      const malt = dag.maling[i] === 0 ? 'ingen' : dag.maling[i] & 128 ? 'monster' : 'farge';
      if (malt !== ventet || (malt !== 'ingen' && (dag.maling[i] & 127) !== s + 1)) avvik++;
    }
    krev(avvik === 0, `web/normal ${dato}: ${avvik} cells painted against the table`);
  }
} else feil.push('tests/fixtures/web/normal/celler.json is missing');

console.log(`TESTET: ${testet}`);
if (feil.length) {
  console.error(feil.slice(0, 20).join('\n'));
  if (feil.length > 20) console.error(`... and ${feil.length - 20} more`);
  process.exit(1);
}
