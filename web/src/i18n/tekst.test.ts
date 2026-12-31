import { expect, test } from 'vitest';
import { forbudteOrd } from '../../../scripts/lib/ord.ts';
import type { Grunn, GrunnKode } from '../contracts.ts';
import { grunnTekst, sterkeste } from './grunn.ts';
import { dagNavn, kjoretid, osloDato, t, tall } from './index.ts';
import nb from './nb.json';

const KODER: GrunnKode[] = [
  'NYSNO', 'KALDT_TORT', 'GOD_SALE', 'SOL', 'LITE_VIND', 'I_SKOGEN', 'TINE_FRYSE', 'VINDSKADE', 'SKARE', 'REGN', 'MILDVAER',
  'TYNT_DEKKE', 'LITE_LOSSNO', 'DARLIG_SIKT', 'STERK_KULDE', 'SPRIK',
];
const DAG = '2027-01-02';

test('no forbidden words, except the two lines the advisor allowed', () => {
  const tillatt = ['sikkerhet.fast', 'nav.omSikkerhet'];
  const funn = Object.entries(nb).filter(([k, v]) => !tillatt.includes(k) && forbudteOrd(v).length > 0);
  expect(funn).toEqual([]);
});

test('the SAFETY sentences are word for word', () => {
  expect(t('sikkerhet.fast')).toBe(
    'Snøboms viser hvor snøen kan være god, ikke om det er trygt. Les varselet på varsom.no og vurder selv.',
  );
  expect(t('vent.mye-nysno')).toBe('Mye nysnø: vent på skredvarselet.');
  expect(t('vent.nysno-og-vind')).toBe('Mye nysnø og vind: vent på skredvarselet.');
  expect(t('vent.regn-pa-sno')).toBe('Regn på snø: vent på skredvarselet.');
  expect(t('sikkerhet.nodnummer')).toBe('Nødnummer: 112');
});

test('every reason code is a sentence with any mix of numbers', () => {
  for (const kode of KODER) {
    for (let m = 0; m < 8; m++) {
      const g: Grunn = {
        kode, retning: 'mot',
        ...(m & 1 ? { tall: 12 } : {}), ...(m & 2 ? { siden: '2026-12-30' } : {}), ...(m & 4 ? { vindFra: 'V' as const } : {}),
      };
      const s = grunnTekst(g, DAG);
      expect(s.length).toBeGreaterThan(2);
      expect(s).not.toMatch(/[{}]|undefined/);
    }
  }
});

test('reasons claim only what they carry', () => {
  expect(grunnTekst({ kode: 'NYSNO', retning: 'for', tall: 28, siden: '2026-12-30' }, DAG)).toBe('28 cm nysnø siden onsdag');
  expect(grunnTekst({ kode: 'VINDSKADE', retning: 'mot', tall: 9.4, vindFra: 'V', siden: '2026-12-30' }, DAG))
    .toBe('Vindpakket: 9 m/s i snitt fra vest onsdag');
  // More than six days back a weekday would point at the wrong day, so the date is written.
  expect(grunnTekst({ kode: 'REGN', retning: 'mot', tall: 5, siden: '2026-12-24' }, DAG)).toBe('5 mm regn på snøen 24. desember');
  expect(grunnTekst({ kode: 'TYNT_DEKKE', retning: 'mot', tall: 0 }, DAG)).toBe('Ingen snø på bakken');
  expect(grunnTekst({ kode: 'STERK_KULDE', retning: 'mot', tall: -18.4 }, DAG)).toBe('Bitende kaldt: −18 °C');
});

test('strongest reason for and against', () => {
  const g: Grunn[] = [{ kode: 'REGN', retning: 'mot' }, { kode: 'NYSNO', retning: 'for' }, { kode: 'SKARE', retning: 'mot' }];
  expect(sterkeste(g).map((x) => x.kode)).toEqual(['NYSNO', 'REGN']);
  expect(sterkeste([])).toEqual([]);
});

test('days, numbers and times', () => {
  expect(dagNavn('2026-12-31', '2026-12-31')).toBe('i dag');
  expect(dagNavn('2027-01-01', '2026-12-31')).toBe('i morgen');
  expect(dagNavn('2027-01-02', '2026-12-31')).toBe('lørdag');
  expect(dagNavn('2027-01-07', '2026-12-31')).toBe('torsdag 7. januar');
  expect(osloDato(new Date('2026-12-31T23:30:00Z'))).toBe('2027-01-01');
  expect(tall(-0.4)).toBe('0');
  expect(tall(-7.25, 1)).toBe('−7,3');
  expect(kjoretid(2.4)).toBe('2 t 25 min');
  expect(kjoretid(0.75)).toBe('45 min');
  expect(kjoretid(1.99)).toBe('2 t');
});
