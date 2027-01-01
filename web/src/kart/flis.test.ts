// SAFETY rule 4 on the pixels, with the real cell index and made-up day bytes.
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CELLE_MANGLER, CELLE_VENT, SVERIGE, VILLREIN, celleRegion, ferskhetCeller,
  type CellerMeta, type Faregrad, type Fare, type Meta, type VarsomFil,
} from '../contracts.ts';
import { SNO_DEKK, hullfarge, snofarge } from '../stil/skala.ts';
import { celleDag, celleIPiksel, celleITrykk, celleSenter, celleVed, fareFor, flis, harCeller, lesIndeks } from './flis.ts';
import { fraPiksel, fraUtm33, tilPiksel } from './utm33.ts';

const mappe = new URL('../../public/terreng/', import.meta.url);
const fil = readFileSync(new URL(readdirSync(mappe).find((f) => f.startsWith('celler-index.'))!, mappe));
const buf = fil.buffer.slice(fil.byteOffset, fil.byteOffset + fil.byteLength) as ArrayBuffer;
const indeks = lesIndeks(buf, buf.byteLength / 9);
const N = indeks.antall;

/** Every cell with the same chance byte. */
const bytes = (sjanse: number): Uint8Array => new Uint8Array(2 * N).fill(sjanse, 0, N);
const varslet = (niva: Faregrad, status: 'varslet' | 'tendens' = 'varslet'): Fare =>
  ({ status, niva, region: 3022, publisert: '2026-12-31T15:00:00Z', lenke: 'https://www.varsom.no/' });
const uten = (status: 'ikke-vurdert' | 'mangler'): Fare => ({ status, niva: null, region: 3022, publisert: null, lenke: '' });

// A tile at zoom 9 and one at zoom 11 around the same cell.
const midtcelle = Math.floor(N / 2);
const [lon, lat] = fraUtm33(...celleSenter(indeks.gts[midtcelle]!));
const flisVed = (z: number) => tilPiksel(lon, lat, z).map((v) => Math.floor(v / 256)) as [number, number];
const alleMaske = new Uint8Array(256 * 256).fill(1);

function tell(z: number, dag: ReturnType<typeof celleDag>, maske: Uint8Array | null = z >= 11 ? alleMaske : null) {
  const d = flis(z, ...flisVed(z), dag, maske, 'lys').data;
  const ut = { sno: 0, hull: 0, tom: 0 };
  for (let i = 0; i < d.length; i += 4) {
    if (d[i + 3] === 0) ut.tom++; else if (d[i + 3] === 255) ut.hull++; else ut.sno++;
  }
  return ut;
}

describe('the index', () => {
  it('finds every cell from its own centre and refuses a wrong length', () => {
    for (let i = 0; i < N; i += 997) expect(celleVed(indeks, ...celleSenter(indeks.gts[i]!))).toBe(i);
    expect(() => lesIndeks(buf, N - 1)).toThrow();
    expect(() => celleDag(indeks, new Uint8Array(2 * N - 2), () => null, 'fersk')).toThrow();
  });
});

describe('what is painted', () => {
  const dag = (b: Uint8Array, fare: Fare | null, alt: 'fersk' | 'gammel' | 'skjul' = 'fersk') => celleDag(indeks, b, () => fare, alt);

  it.each([9, 11])('zoom %i: colour, pattern or nothing by the official state', (z) => {
    for (const f of [varslet(1), varslet(2), uten('ikke-vurdert')]) {
      const t = tell(z, dag(bytes(65), f));
      expect(t.sno).toBeGreaterThan(0);
      expect(t.hull).toBe(0);
    }
    for (const f of [varslet(3), varslet(3, 'tendens')]) {
      const t = tell(z, dag(bytes(65), f));
      expect(t.hull).toBeGreaterThan(0);
      expect(t.sno).toBeGreaterThan(0);
    }
    for (const f of [varslet(4), varslet(5), varslet(4, 'tendens'), uten('mangler'), null]) {
      expect(tell(z, dag(bytes(65), f))).toMatchObject({ sno: 0, hull: 0 });
    }
    expect(tell(z, dag(bytes(65 | CELLE_VENT), varslet(1))).hull).toBeGreaterThan(0);
    expect(tell(z, dag(bytes(CELLE_MANGLER | CELLE_VENT), varslet(1)))).toMatchObject({ sno: 0, hull: 0 });
    expect(tell(z, dag(bytes(100), varslet(1)))).toMatchObject({ sno: 0, hull: 0 });
    expect(tell(z, dag(bytes(65), varslet(1), 'skjul'))).toMatchObject({ sno: 0, hull: 0 });
  });

  it('uses the scale colour, and the page ground in the holes', () => {
    const d = flis(9, ...flisVed(9), dag(bytes(65 | CELLE_VENT), varslet(1)), null, 'mork').data;
    const sett = new Set<string>();
    for (let i = 0; i < d.length; i += 4) if (d[i + 3]) sett.add([d[i], d[i + 1], d[i + 2], d[i + 3]].join());
    expect(sett).toEqual(new Set([[...snofarge(65, 'mork'), Math.round(SNO_DEKK * 255)].join(), [...hullfarge('mork'), 255].join()]));
  });

  it('paints nothing zoomed in without a mask, or outside it', () => {
    const d = dag(bytes(65), varslet(1));
    expect(tell(11, d, null)).toMatchObject({ sno: 0, hull: 0 });
    expect(tell(11, d, new Uint8Array(256 * 256))).toMatchObject({ sno: 0, hull: 0 });
  });

  it('30 h old cells hide, 13 h old warn', () => {
    const meta = { kilder: ['nve-gts', 'ecmwf', 'varsom'].map((id) => ({ id, hentet: '2027-01-01T06:00:00Z' })) } as unknown as Meta;
    const na = new Date('2027-01-01T07:00:00Z');
    const c = (hentet: string) => ({ hentet }) as CellerMeta;
    expect(ferskhetCeller(meta, c('2026-12-31T18:00:00Z'), na)).toBe('gammel');
    expect(ferskhetCeller(meta, c('2026-12-31T00:00:00Z'), na)).toBe('skjul');
  });

  it('Sweden has no Varsom region, an unknown region has no colour, reindeer cells keep theirs', () => {
    const varsom = { regioner: [{ id: 3022, dager: [{ dato: '2027-01-01', fare: varslet(4) }] }] } as unknown as VarsomFil;
    expect(fareFor(varsom, SVERIGE, '2027-01-01')?.status).toBe('utenfor-norge');
    expect(fareFor(varsom, 3022 | VILLREIN, '2027-01-01')?.niva).toBe(4);
    expect(fareFor(varsom, 3099, '2027-01-01')).toBeNull();
    expect(fareFor(varsom, 3022, '2027-01-02')).toBeNull();
    const d = celleDag(indeks, bytes(65), (r) => fareFor(varsom, r, '2027-01-01'), 'fersk');
    for (let i = 0; i < N; i++) expect(d.maling[i] !== 0).toBe(celleRegion(indeks.region[i]!) === SVERIGE);
  });

  it('level 4 in one region leaves no colour on any of its cells', () => {
    const d = celleDag(indeks, bytes(65), (r) => varslet(r === 3022 ? 4 : 2), 'fersk');
    let i3022 = 0;
    for (let i = 0; i < N; i++) {
      if (celleRegion(indeks.region[i]!) === 3022) { i3022++; expect(d.maling[i]).toBe(0); } else expect(d.maling[i]).toBe(66);
    }
    expect(i3022).toBeGreaterThan(0);
  });
});

describe('a tap and the colour', () => {
  it('give the same cell', () => {
    for (const z of [7, 9, 11]) {
      const [x, y] = flisVed(z);
      for (let py = 3; py < 256; py += 41) {
        for (let px = 5; px < 256; px += 37) {
          const [lo, la] = fraPiksel(x * 256 + px + 0.5, y * 256 + py + 0.5, z);
          expect(celleITrykk(indeks, lo, la, z)).toBe(celleIPiksel(indeks, z, x, y, px, py));
        }
      }
    }
  });
  it('knows an empty tile over the sea', () => {
    expect(harCeller(indeks, 11, ...flisVed(11))).toBe(true);
    const [x, y] = tilPiksel(3, 65, 11).map((v) => Math.floor(v / 256)) as [number, number];
    expect(harCeller(indeks, 11, x, y)).toBe(false);
  });
});
