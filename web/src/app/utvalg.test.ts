import { expect, test } from 'vitest';
import type { Meta, Prognose, Sprik, StedDag, StedPrognose } from '../contracts.ts';
import { dag, DAGER, prognose, sted, uten, varslet } from '../stil/eksempler.ts';
import {
  dagValg, filtrer, grunnerVedTall, helgeDager, helgTall, hentetTid, kartRader, prognoseVedTall, sideValg, svarValg, utenforModus, utvalg,
} from './utvalg.ts';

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

/** Places with their own numbers per day: pudder and blatur, null = level 4. */
function helg(rader: { navn: string; dager: ([number, number | null] | null)[]; kjoretid?: number | null; type?: 'tur' | 'heis' | 'bratt'; sprik?: [Sprik | null, Sprik | null] }[]) {
  const steder = rader.map((r) => sted(r.navn, r.navn, r.type ?? 'tur', r.kjoretid === undefined ? {} : { kjoretid: r.kjoretid }));
  const p: Prognose = {
    kjort: '2026-12-31T11:00:00Z', modell: 'x', dager: DAGER,
    steder: Object.fromEntries(rader.map((r) => [r.navn, prognose(DAGER.map(() => [90, 20, 5] as [number, number, number]), (i) => {
      const d = r.dager[i - 2];                                   // Saturday 2 and Sunday 3 January
      if (d === undefined) return {};
      const sprik = r.sprik === undefined ? 'enig' : r.sprik[i - 2]!;
      if (d === null) return { sprik, fare: varslet(4), rangering: { rangert: false, hvorforIkke: 'faregrad' } };
      return { sprik, ...tall(d[0]), modus: { pudder: d[0], blatur: d[1], stormdag: null, varfore: null } };
    })])),
  };
  return { steder, p };
}
const LØRDAG = ['2027-01-02', '2027-01-03'];

test('the weekend is the coming Saturday and Sunday', () => {
  expect(helgeDager(DAGER, '2026-12-31')).toEqual(LØRDAG);
  expect(helgeDager(DAGER, '2027-01-02')).toEqual(LØRDAG);
  // On a Sunday it is next weekend, as far as the data reaches.
  expect(helgeDager(DAGER, '2027-01-03')).toEqual([]);
  expect(helgeDager([...DAGER, '2027-01-09', '2027-01-10'], '2027-01-03')).toEqual(['2027-01-09', '2027-01-10']);
});

test('in Helga each place stands once, with its better day, and says so only when two days were compared', () => {
  const { steder, p } = helg([
    { navn: 'sondag', dager: [[40, 0], [80, 0]] },
    { navn: 'likt', dager: [[60, 0], [62, 0]] },
    { navn: 'en-dag', dager: [null, [50, 0]] },
    { navn: 'ingen', dager: [null, null] },
  ]);
  const { turer } = utvalg(steder, p, LØRDAG, 'fersk', false);
  expect(turer.rangert.map((r) => [r.sted.navn, r.dag.dato, r.helg])).toEqual([
    ['sondag', LØRDAG[1], true], ['likt', LØRDAG[1], false], ['en-dag', LØRDAG[1], false],
  ]);
  expect(turer.urangert.map((r) => [r.sted.navn, r.dag.dato])).toEqual([['ingen', LØRDAG[0]]]);
  // Too old to rank: no day is called better.
  const gamle = utvalg(steder, p, LØRDAG, 'skjul', true).turer.rangert;
  expect(gamle.map((r) => [r.dag.dato, r.helg])).toEqual(Array.from({ length: 4 }, () => [LØRDAG[0], undefined]));
});

test('the danger factor chooses the weekend day, but does not call its snow better', () => {
  const { steder, p } = helg([{ navn: 'faktor', dager: [[60, 0], [60, 0]] }]);
  p.steder['faktor']!.dager[2]!.rangering = { rangert: true, faktor: 0.9 };
  const [rad] = utvalg(steder, p, LØRDAG, 'fersk', false).turer.rangert;
  expect([rad!.dag.dato, rad!.helg]).toEqual([LØRDAG[1], false]);
});

/** As pipeline/modell/tilpasning.py normal_for() with params.json: the season term on `normal`, for a winter's date. */
function normal(dato: string): number {
  const vinter = Number(dato.slice(0, 4)) - (Number(dato.slice(5, 7)) < 9 ? 1 : 0);
  const dag = Math.min(212, Math.max(30, (Date.parse(dato) - Date.parse(`${vinter}-11-01`)) / 86_400_000));
  const logit = -0.1388 + 1.1442 * Math.log(0.5382 / (1 - 0.5382)) + (0.5475 * (dag - 100)) / 50;
  return Math.min(0.95, 1 / (1 + Math.exp(-logit)));
}

/** As usikkerhet.py trekk() with params.json (ANTATT): the shown number of a raw chance for `dato`, on lead day `lead`. */
function vist(raa: number, lead: number, sprik: Sprik, dato: string): number {
  const vekt = lead === 0 ? 1 : [1, 0.95, 0.9, 0.85][lead]! * { enig: 1, litt: 0.85, mye: 0.65 }[sprik];
  return Math.min(95, Math.max(0, Math.round(100 * (normal(dato) + vekt * (raa - normal(dato))))));
}

/** One place in Helga when the run's first day is `lead` days before Saturday. */
function lordagOm(lead: number, lordag: number, sondag: number, sprik: [Sprik | null, Sprik | null]) {
  const { steder, p } = helg([{ navn: 'a', dager: [[lordag, 0], [sondag, 0]], sprik }]);
  p.dager = DAGER.slice(2 - lead);
  p.steder['a']!.dager = p.steder['a']!.dager.slice(2 - lead);
  return utvalg(steder, p, LØRDAG, 'fersk', false).turer.rangert[0]!;
}

test('equal snow on both weekend days is never called better, however the forecasts differ', () => {
  const alle = ['enig', 'litt', 'mye'] as const;
  const sagt: string[] = [];
  for (const lead of [0, 1, 2]) {
    for (let raa = 0; raa <= 95; raa++) {
      for (const a of alle) {
        for (const b of alle) {
          const rad = lordagOm(lead, vist(raa / 100, lead, a, LØRDAG[0]!), vist(raa / 100, lead + 1, b, LØRDAG[1]!), [a, b]);
          if (rad.helg) sagt.push(`lead ${lead}, ${raa} %, ${a}/${b}`);
        }
      }
    }
  }
  expect(sagt).toEqual([]);
  // The review's case, and today against tomorrow with the same spread: both beat the margin on the shown numbers.
  expect([vist(0.82, 1, 'enig', LØRDAG[0]!), vist(0.82, 2, 'mye', LØRDAG[1]!)]).toEqual([80, 65]);
  expect([vist(0.82, 0, 'mye', LØRDAG[0]!), vist(0.82, 1, 'mye', LØRDAG[1]!)]).toEqual([82, 66]);
  // The day shown is still the one with the higher number.
  const rad = lordagOm(1, 80, 65, ['enig', 'mye']);
  expect([rad.dag.dato, rad.helg]).toEqual([LØRDAG[0], false]);
});

test('a real difference is still said when the two numbers can be compared', () => {
  for (const [lead, sprik] of [[0, 'enig'], [1, 'mye'], [2, 'litt']] as const) {
    expect(lordagOm(lead, 70, 40, [sprik, sprik]).helg).toBe(true);
    expect(lordagOm(lead, 40, 70, [sprik, sprik]).helg).toBe(true);
  }
  // Against today only 'enig' will do, also when Sunday is the better of the two. Unknown spread never does.
  expect(lordagOm(0, 40, 70, ['litt', 'litt']).helg).toBe(false);
  expect(lordagOm(1, 70, 40, [null, null]).helg).toBe(false);
});

test('outside Pudder a day that meets no condition is not in the list, and the sentence says none passes', () => {
  const { steder, p } = helg([{ navn: 'null', dager: [[80, 0]] }, { navn: 'firer', dager: [null] }]);
  const u = utvalg(steder, p, LØRDAG[0]!, 'fersk', false, 'blatur');
  expect(navn(u.turer.rangert)).toEqual([]);
  expect(navn(u.turer.urangert)).toEqual(['firer']);
  expect(u.utenfor).toEqual({ ikkePasser: 1, mangler: 0 });
  expect(svarValg(u.turer, 'fersk', false, u.utenfor)).toEqual({ topp: null, grunn: 'ingen-passer' });
  // Missing numbers are not "doesn't pass".
  const m = utvalg(helg([{ navn: 'uten', dager: [[80, null]] }]).steder, helg([{ navn: 'uten', dager: [[80, null]] }]).p, LØRDAG[0]!, 'fersk', false, 'blatur');
  expect(svarValg(m.turer, 'fersk', false, m.utenfor)).toEqual({ topp: null, grunn: 'mangler-data' });
});

test('a driving limit drops unknown times and applies to steep lines; the type does not', () => {
  const { steder } = helg([
    { navn: 'naer', dager: [], kjoretid: 1 }, { navn: 'fjern', dager: [], kjoretid: 2.5 }, { navn: 'ukjent', dager: [], kjoretid: null },
    { navn: 'heis', dager: [], kjoretid: 0.5, type: 'heis' }, { navn: 'bratt', dager: [], kjoretid: 2, type: 'bratt' },
  ]);
  const ider = (f: Parameters<typeof filtrer>[1]) => filtrer(steder, f).map((s) => s.navn);
  expect(ider({ kjoretid: 2, type: null })).toEqual(['naer', 'heis', 'bratt']);
  expect(ider({ kjoretid: null, type: 'heis' })).toEqual(['heis', 'bratt']);
  expect(ider({ kjoretid: null, type: null })).toHaveLength(5);
});

test('a place page opens for any place we have numbers for, steep ones too, on the asked day', () => {
  const { steder, p } = helg([{ navn: 'bratt', type: 'bratt', dager: [[40, 0], [80, 0]] }]);
  expect(sideValg(steder, p, 'bratt', LØRDAG[0]!, 'fersk', false, 'pudder')?.dato).toBe(LØRDAG[0]);
  expect(sideValg(steder, p, 'bratt', LØRDAG, 'fersk', false, 'pudder')?.dato).toBe(LØRDAG[1]);
  // A mode that leaves it out of the list still shows its page.
  expect(sideValg(steder, p, 'bratt', LØRDAG, 'fersk', false, 'blatur')?.dato).toBe(LØRDAG[0]);
  for (const id of ['lista', 'finnes-ikke', null]) expect(sideValg(steder, p, id, LØRDAG[0]!, 'fersk', false, 'pudder')).toBeNull();
  expect(sideValg(steder, p, 'bratt', '2030-01-01', 'fersk', false, 'pudder')).toBeNull();
});

test('SPRIK is not a reason where no number is shown, and only the shown day loses it', () => {
  const grunner = [{ kode: 'SPRIK' as const, retning: 'mot' as const }, { kode: 'REGN' as const, retning: 'mot' as const }];
  const p = { hoyde: 1000, dager: [{ dato: '2027-01-02', grunner }, { dato: '2027-01-03', grunner }] } as unknown as StedPrognose;
  expect(grunnerVedTall(grunner, true)).toBe(grunner);
  expect(grunnerVedTall(grunner, false).map((g) => g.kode)).toEqual(['REGN']);
  expect(prognoseVedTall(p, '2027-01-02', true)).toBe(p);
  expect(prognoseVedTall(p, '2027-01-02', false).dager.map((d) => d.grunner.length)).toEqual([1, 2]);
});

test('outside a mode is the value 0: not a missing value, and never in Pudder', () => {
  const dag = { modus: { pudder: 0, blatur: 0, stormdag: null, varfore: 40 } } as unknown as StedDag;
  expect([utenforModus(dag, 'pudder'), utenforModus(dag, 'blatur'), utenforModus(dag, 'stormdag'), utenforModus(dag, 'varfore')])
    .toEqual([false, true, false, false]);
});

test('"Helga" gives both days for a place, with no number for a day that is not ranked', () => {
  const dager = ['2027-01-02', '2027-01-03'];
  const dag1 = (dato: string, rangert: boolean) =>
    ({ dato, sjanse: 70, fare: { status: 'varslet', niva: 2 }, rangering: rangert ? { rangert: true, faktor: 1 } : { rangert: false, hvorforIkke: 'stengt' } });
  const rad = { sted: { type: 'tur' }, prognose: { dager: [dag1(dager[0]!, true), dag1(dager[1]!, false)] } } as unknown as Parameters<typeof helgTall>[0];
  expect(helgTall(rad, dager, 'fersk').map((d) => d.tall)).toEqual([70, null]);
  expect(helgTall(rad, [dager[0]!], 'fersk')).toEqual([]);
});
