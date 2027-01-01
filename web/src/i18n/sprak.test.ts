import { afterEach, expect, test } from 'vitest';
import { forbudteOrd } from '../../../scripts/lib/ord.ts';
import tillatt from '../../../scripts/ord-tillatt.json';
import type { GrunnKode } from '../contracts.ts';
import en from './en.json';
import { grunnTekst } from './grunn.ts';
import { datoNavn, dagNavn, medSprak, settSprak, sprakFra, t, tall, tidspunkt, velgTekst } from './index.ts';
import nb from './nb.json';

afterEach(() => settSprak('nb'));

const felter = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).sort();

test('English has the same keys, and asks for no value Norwegian does not give', () => {
  expect(Object.keys(en).sort()).toEqual(Object.keys(nb).sort());
  for (const [k, v] of Object.entries(en)) {
    expect(v.trim(), k).not.toBe('');
    expect(felter(nb[k as keyof typeof nb]), k).toEqual(expect.arrayContaining(felter(v)));
  }
});

test('no forbidden words in English either, except the two lines the advisor allowed', () => {
  const lov = tillatt as unknown as Record<string, string[]>;
  expect(Object.entries(en).filter(([k, v]) => forbudteOrd(v).length > 0 && !lov[k]?.includes(v))).toEqual([]);
});

test('English dates and numbers', () => {
  settSprak('en');
  expect(datoNavn('2026-12-24')).toBe('24 December');
  expect(dagNavn('2027-01-07', '2026-12-31')).toBe('Thursday 7 January');
  expect(tidspunkt('2026-12-31T15:00:00Z')).toBe('Thursday 31 December at 16:00');
  expect(tall(-7.25, 1)).toBe('−7.3');
  expect(t('vent.nysno-og-vind')).toBe('Lots of new snow and wind: wait for the avalanche warning.');
});

test('?lang=en, and the way back keeps the rest of the address', () => {
  expect(sprakFra('?dag=helg&lang=en')).toBe('en');
  expect(sprakFra('?lang=de')).toBe('nb');
  expect(medSprak('https://x.no/snoboms/?dag=helg#oppdal', 'en')).toBe('/snoboms/?dag=helg&lang=en#oppdal');
  expect(medSprak('https://x.no/snoboms/?lang=en', 'nb')).toBe('/snoboms/');
});

test('a data text without English stays Norwegian and says so', () => {
  expect(velgTekst({ nb: 'Ved skolen', en: null })).toEqual({ tekst: 'Ved skolen', norsk: false });
  settSprak('en');
  expect(velgTekst({ nb: 'Ved skolen', en: null })).toEqual({ tekst: 'Ved skolen', norsk: true });
  expect(velgTekst({ nb: 'Ved skolen', en: 'By the school' })).toEqual({ tekst: 'By the school', norsk: false });
});

test('a Stormdag reason against says it is about the forest, in both languages', () => {
  const g = { kode: 'TYNT_DEKKE' as GrunnKode, retning: 'mot' as const, modus: 'stormdag' as const };
  expect(grunnTekst(g, '2027-01-02')).toBe('I skogen: tynt med snø, se opp for stein');
  expect(grunnTekst({ kode: 'I_SKOGEN', retning: 'for', modus: 'stormdag' }, '2027-01-02')).not.toContain('I skogen:');
  settSprak('en');
  expect(grunnTekst(g, '2027-01-02')).toBe('In the forest: thin cover, watch for rocks');
});

test('every reason is an English sentence with any mix of numbers', () => {
  settSprak('en');
  for (const kode of Object.keys(nb).flatMap((k) => /^grunn\.([A-Z_]+)$/.exec(k)?.[1] ?? []) as GrunnKode[]) {
    for (let m = 0; m < 8; m++) {
      const s = grunnTekst({
        kode, retning: 'mot',
        ...(m & 1 ? { tall: 12 } : {}), ...(m & 2 ? { siden: '2026-12-30' } : {}), ...(m & 4 ? { vindFra: 'V' as const } : {}),
      }, '2027-01-02');
      expect(s).not.toMatch(/[{}æåÆØÅ]|undefined/);
    }
  }
});
