import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import type { VarsomFil } from '../contracts.ts';
import { SKRAVUR, ikkeVurderte, regionVed, skravur, type Regionfil } from './region.ts';

const fil = JSON.parse(readFileSync(new URL('../../public/terreng/regioner.json', import.meta.url), 'utf8')) as Regionfil;

test('every outline holds its own label point, and the sea holds none', () => {
  for (const f of fil.features) expect(regionVed(fil, ...f.properties.punkt)?.id).toBe(f.properties.id);
  expect(regionVed(fil, 2, 64)).toBeNull();
});

test('a hole is outside', () => {
  const ring = (a: number, b: number): [number, number][] => [[a, a], [b, a], [b, b], [a, b], [a, a]];
  const hull: Regionfil = { features: [{ properties: { id: 1, navn: 'A', punkt: [1, 1] }, geometry: { type: 'Polygon', coordinates: [ring(0, 10), ring(4, 6)] } }] };
  expect(regionVed(hull, 1, 1)?.id).toBe(1);
  expect(regionVed(hull, 5, 5)).toBeNull();
});

test('hatched: not assessed and Sweden, never a level, a tendency or a warning that was not fetched', () => {
  const fare = ['varslet', 'tendens', 'ikke-vurdert', 'mangler'];
  const varsom = {
    regioner: fil.features.slice(0, 4).map((f, i) => ({ id: f.properties.id, dager: [{ dato: '2027-01-01', fare: { status: fare[i] } }] })),
  } as unknown as VarsomFil;
  expect(ikkeVurderte(fil, varsom, '2027-01-01')).toEqual([fil.features[2]!.properties.id, 9001]);
  expect(ikkeVurderte(fil, varsom, '2027-01-02')).toEqual([9001]);          // unknown day: no claim either way
});

test('the hatching leaves most of the snow colour open', () => {
  for (const tema of ['lys', 'mork'] as const) {
    const { data } = skravur(tema);
    const dekket = data.filter((v, i) => i % 4 === 3 && v > 0).length;
    expect(dekket / (SKRAVUR * SKRAVUR)).toBe(0.25);
  }
});
