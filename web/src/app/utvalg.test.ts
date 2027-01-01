import { expect, test } from 'vitest';
import type { Meta, Prognose } from '../contracts.ts';
import { dag, DAGER, prognose, sted, uten, varslet } from '../stil/eksempler.ts';
import { dagValg, hentetTid, kartRader, svarValg, utvalg } from './utvalg.ts';

const kl = (tid: string) => new Date(tid);

test('default day is today until 15:00 Oslo time, then tomorrow', () => {
  expect(dagValg(DAGER, kl('2026-12-31T13:59:00Z'), null).valgt).toBe('2026-12-31');
  expect(dagValg(DAGER, kl('2026-12-31T14:00:00Z'), null).valgt).toBe('2027-01-01');
});

test('today is the Oslo date, never index 0, and past days are gone', () => {
  const v = dagValg(DAGER, kl('2026-12-31T23:35:00Z'), '2026-12-31');
  expect(v.iDag).toBe('2027-01-01');
  expect(v.dager[0]).toBe('2027-01-01');
  expect(v.valgt).toBe('2027-01-01');
});

test('a day from the URL counts only when we have it', () => {
  const na = kl('2026-12-31T12:00:00Z');
  expect(dagValg(DAGER, na, '2027-01-05').valgt).toBe('2027-01-05');
  for (const tull of ['2026-12-01', '2030-01-01', 'lørdag', '']) expect(dagValg(DAGER, na, tull).valgt).toBe('2026-12-31');
  expect(dagValg(DAGER, kl('2027-03-01T12:00:00Z'), null).dager).toEqual([]);
});

/** One place per row: the same day-0 numbers except what is given. */
function sett(rader: { navn: string; type?: 'tur' | 'heis' | 'bratt'; over?: Parameters<typeof dag>[1] }[]) {
  const steder = rader.map((r) => sted(r.navn, r.navn, r.type ?? 'tur'));
  const p: Prognose = {
    kjort: '2026-12-31T11:00:00Z', modell: 'x', dager: DAGER,
    steder: Object.fromEntries(rader.map((r) => [r.navn, prognose([[90, 20, 5]], () => r.over ?? {})])),
  };
  return { steder, p };
}
const tall = (sjanse: number, faktor: 1 | 0.9 | 0.7 = 1) => ({
  sjanse, modus: { pudder: sjanse, blatur: null, stormdag: null, varfore: null }, rangering: { rangert: true as const, faktor },
});
const navn = (r: { sted: { navn: string } }[]) => r.map((x) => x.sted.navn);

test('sorted by the ranking value, ties by loose snow and then name', () => {
  const { steder, p } = sett([
    { navn: 'Ø', over: tall(60) },
    { navn: 'B', over: { ...tall(70, 0.9), losSno: 10 } },
    { navn: 'A', over: { ...tall(90, 0.7), losSno: 10 } },
    { navn: 'C', over: { ...tall(63), losSno: 30 } },
    { navn: 'H', type: 'heis', over: tall(80) },
    { navn: 'S', type: 'bratt', over: tall(95) },
  ]);
  const u = utvalg(steder, p, DAGER[0]!, 'fersk', false);
  expect(navn(u.turer.rangert)).toEqual(['H', 'C', 'A', 'B', 'Ø']);
  expect(navn(u.bratte.rangert)).toEqual(['S']);
  expect(svarValg(u.turer, 'fersk', false)?.topp?.sted.navn).toBe('H');
});

test('an old warning takes steep lines out and pushes level 1–2 down', () => {
  const { steder, p } = sett([
    { navn: 'Tur', over: tall(80) },
    { navn: 'Annen', over: { ...tall(85, 0.9), fare: uten('ikke-vurdert') } },
    { navn: 'Bratt', type: 'bratt', over: tall(95) },
  ]);
  expect(navn(utvalg(steder, p, DAGER[0]!, 'fersk', false).turer.rangert)).toEqual(['Tur', 'Annen']);
  const u = utvalg(steder, p, DAGER[0]!, 'gammel', false);
  expect(navn(u.bratte.rangert)).toEqual([]);
  expect(navn(u.bratte.urangert)).toEqual(['Bratt']);
  expect(navn(u.turer.rangert)).toEqual(['Annen', 'Tur']);
});

test('older than 30 h: one group by name and no winner', () => {
  const { steder, p } = sett([{ navn: 'B', over: tall(95) }, { navn: 'A', over: tall(20) }]);
  const u = utvalg(steder, p, DAGER[0]!, 'skjul', true);
  expect(navn(u.turer.rangert)).toEqual(['A', 'B']);
  expect(u.turer.urangert).toEqual([]);
  expect(svarValg(u.turer, 'skjul', true)).toEqual({ topp: null, grunn: 'gammel' });
});

test('nothing ranked says why, and no steep line fills in', () => {
  const nei = (hvorforIkke: 'faregrad' | 'mangler-varsel') => ({ ...tall(80), rangering: { rangert: false as const, hvorforIkke }, fare: varslet(4) });
  const en = sett([{ navn: 'A', over: nei('faregrad') }, { navn: 'S', type: 'bratt', over: tall(95) }]);
  expect(svarValg(utvalg(en.steder, en.p, DAGER[0]!, 'fersk', false).turer, 'fersk', false)).toEqual({ topp: null, grunn: 'faregrad' });
  const to = sett([{ navn: 'A', over: nei('faregrad') }, { navn: 'B', over: nei('mangler-varsel') }]);
  expect(svarValg(utvalg(to.steder, to.p, DAGER[0]!, 'fersk', false).turer, 'fersk', false)).toEqual({ topp: null, grunn: 'blandet' });
  const ingen = sett([{ navn: 'S', type: 'bratt', over: tall(95) }]);
  expect(svarValg(utvalg(ingen.steder, ingen.p, DAGER[0]!, 'fersk', false).turer, 'fersk', false)).toBeNull();
});

test('the time of the data is the oldest of the three sources, or unknown', () => {
  const meta = (...tider: (string | null)[]): Meta => ({
    kontrakt: 1, kjort: '2026-12-31T11:00:00Z', modell: 'x',
    kilder: (['nve-gts', 'ecmwf', 'varsom'] as const).map((id, i) => ({ id, ok: true, hentet: tider[i]!, utgitt: null, feil: null })),
  });
  const na = kl('2026-12-31T12:00:00Z');
  expect(hentetTid(meta('2026-12-31T11:00:00Z', '2026-12-30T01:00:00Z', '2026-12-31T10:00:00Z'), na)).toBe('2026-12-30T01:00:00Z');
  expect(hentetTid(meta('2026-12-31T11:00:00Z', null, '2026-12-31T10:00:00Z'), na)).toBeNull();
  expect(hentetTid(meta('2027-01-02T11:00:00Z', '2026-12-31T11:00:00Z', '2026-12-31T10:00:00Z'), na)).toBeNull();
});

test('the map gets what the list shows, in the same order: steep lines only when switched on', () => {
  const { steder, p } = sett([{ navn: 'b', type: 'bratt' }, { navn: 'tur' }, { navn: 'heis', type: 'heis' }]);
  const { turer, bratte } = utvalg(steder, p, DAGER[0]!, 'fersk', false);
  const vist = [...turer.rangert, ...turer.urangert].map((r) => r.sted.id);
  expect(kartRader(turer, bratte, false).map((r) => r.sted.id)).toEqual(vist);
  expect(kartRader(turer, bratte, true).map((r) => r.sted.id)).toEqual([...vist, 'b']);
});
