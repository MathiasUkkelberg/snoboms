// SAFETY rule 6 as code: alder, trinn, ferskhet, rangeringNa and rangverdi. Fixed clock, inline data.
import { describe, expect, test } from 'vitest';
import { alder, ferskhet, rangeringNa, rangverdi, trinn, BAERENDE } from '../../web/src/contracts.ts';
import type { KildeId, Meta, StedDag, StedType } from '../../web/src/contracts.ts';

const NA = new Date('2026-12-31T14:00:00Z');
const for_ = (timer: number, fra = NA): string => new Date(fra.getTime() - timer * 3_600_000).toISOString();

function meta(hentet: Partial<Record<KildeId, string | null>> = {}, fra = NA): Meta {
  const alle: KildeId[] = ['nve-gts', 'ecmwf', 'met', 'varsom', 'regobs'];
  return {
    kontrakt: 1, kjort: for_(0, fra), modell: 'x',
    kilder: alle.map((id) => ({ id, ok: true, hentet: id in hentet ? (hentet[id] ?? null) : for_(1, fra), utgitt: null, feil: null })),
  };
}

function dag(rangering: StedDag['rangering'] = { rangert: true, faktor: 1 }, pudder = 50): StedDag {
  return {
    dato: '2026-12-31',
    fare: { status: 'varslet', niva: 2, region: 3022, publisert: '2026-12-30T14:37:05Z', lenke: 'x' },
    vent: null, losSno: 20, sale: 100, nysno24: null, nysno72: null, nysnoDag: null, temp: -5, vind: 3, vindFra: null, sky: null,
    sprik: null, grunner: [], sjanse: pudder, modus: { pudder, blatur: null, stormdag: null, varfore: null },
    rangering,
  } as StedDag;
}

describe('alder and trinn', () => {
  test.each([
    [0, 'fersk'], [12, 'fersk'], [12.01, 'gammel'], [13, 'gammel'], [30, 'gammel'], [30.01, 'skjul'], [31, 'skjul'], [24 * 400, 'skjul'],
  ])('%d hours old is %s', (timer, ventet) => {
    expect(alder(meta({ varsom: for_(timer) }), 'varsom', NA)).toBeCloseTo(timer, 6);
    expect(trinn(alder(meta({ varsom: for_(timer) }), 'varsom', NA))).toBe(ventet);
  });

  test('never fetched or unreadable is unknown, and unknown is too old', () => {
    for (const hentet of [null, 'i går', '']) {
      expect(alder(meta({ ecmwf: hentet }), 'ecmwf', NA)).toBeNull();
    }
    expect(alder({ ...meta(), kilder: [] }, 'ecmwf', NA)).toBeNull();
    expect(trinn(null)).toBe('skjul');
    expect(alder(meta(), 'ecmwf', new Date('tull'))).toBeNull();
  });

  test('a time slightly in the future counts as now, far in the future as unknown', () => {
    expect(alder(meta({ varsom: for_(-1) }), 'varsom', NA)).toBe(0);
    expect(alder(meta({ varsom: for_(-1.01) }), 'varsom', NA)).toBeNull();
    expect(alder(meta({ varsom: for_(-48) }), 'varsom', NA)).toBeNull();
  });

  test.each([
    ['New Year', '2027-01-01T03:00:00Z'],
    ['29 February', '2028-02-29T05:00:00Z'],
    ['clocks forward', '2027-03-28T05:00:00Z'],
    ['clocks back', '2027-10-31T05:00:00Z'],
  ])('age is real hours across %s', (_, iso) => {
    const na = new Date(iso);
    expect(alder(meta({ varsom: for_(13, na) }, na), 'varsom', na)).toBeCloseTo(13, 6);
  });
});

describe('ferskhet', () => {
  test('the three sources the ranking stands on', () => expect([...BAERENDE]).toEqual(['nve-gts', 'ecmwf', 'varsom']));

  test.each(['nve-gts', 'ecmwf', 'varsom'] as const)('%s drives the whole ranking', (id) => {
    expect(ferskhet(meta(), NA)).toBe('fersk');
    expect(ferskhet(meta({ [id]: for_(13) }), NA)).toBe('gammel');
    expect(ferskhet(meta({ [id]: for_(31) }), NA)).toBe('skjul');
    expect(ferskhet(meta({ [id]: null }), NA)).toBe('skjul');
  });

  test('the worst one wins', () => expect(ferskhet(meta({ 'nve-gts': for_(13), varsom: for_(31) }), NA)).toBe('skjul'));

  test.each(['met', 'regobs'] as const)('an outage in %s never hides the ranking', (id) => {
    expect(ferskhet(meta({ [id]: for_(99) }), NA)).toBe('fersk');
    expect(ferskhet(meta({ [id]: null }), NA)).toBe('fersk');
  });
});

describe('rangeringNa and rangverdi with an old warning', () => {
  const typer: StedType[] = ['tur', 'heis', 'bratt'];

  test.each(typer)('fresh warning leaves %s as it is', (type) => {
    expect(rangeringNa(type, dag(), 'fersk')).toEqual({ rangert: true, faktor: 1 });
    expect(rangverdi(type, dag(), 'pudder', 'fersk')).toBe(50);
  });

  test.each(['gammel', 'skjul'] as const)('%s warning: tours pushed down, steep lines out', (varsom) => {
    for (const type of ['tur', 'heis'] as const) {
      expect(rangverdi(type, dag(), 'pudder', varsom)).toBe(45);
      expect(rangverdi(type, dag({ rangert: true, faktor: 0.7 }), 'pudder', varsom)).toBe(35);
      expect(rangeringNa(type, dag({ rangert: true, faktor: 0.9 }), varsom)).toEqual({ rangert: true, faktor: 0.9 });
    }
    expect(rangeringNa('bratt', dag(), varsom)).toEqual({ rangert: false, hvorforIkke: 'bratt-uten-varsel' });
    expect(rangverdi('bratt', dag(), 'pudder', varsom)).toBeNull();
  });

  test.each(typer)('an old warning never lifts an unranked %s', (type) => {
    const ute = dag({ rangert: false, hvorforIkke: 'faregrad' });
    for (const v of ['fersk', 'gammel', 'skjul'] as const) {
      expect(rangeringNa(type, ute, v)).toEqual({ rangert: false, hvorforIkke: 'faregrad' });
      expect(rangverdi(type, ute, 'pudder', v)).toBeNull();
    }
  });

  test('0 is a value, missing is not in the list', () => {
    expect(rangverdi('tur', dag(undefined, 0), 'pudder', 'fersk')).toBe(0);
    expect(rangverdi('tur', dag(), 'blatur', 'fersk')).toBeNull();
  });
});
