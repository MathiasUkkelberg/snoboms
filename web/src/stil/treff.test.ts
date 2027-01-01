// @vitest-environment happy-dom
// "Treffer vi?": what it says with full, thin and empty data. The numbers here are test inputs.
import { h, render, type VNode } from 'preact';
import { afterEach, expect, test } from 'vitest';
import type { Treff } from '../contracts.ts';
import { settSprak, t } from '../i18n/index.ts';
import { periode, svarTall, TrefferVi, TreffBom, TreffDagerFrem, TreffDommer, TreffRegioner } from './komponenter/Treff.tsx';

afterEach(() => settSprak('nb'));

function tegn<P>(v: VNode<P>): HTMLElement {
  const e = document.createElement('div');
  render(v, e);
  return e;
}
const fold = (tilpasset: string, testet: string, lav: number | null, hoy: number | null) => ({
  tilpasset, testet, n: 100, rangkorrelasjon: 0.5, rangkorrelasjonNysno72: 0.4, brier: 0.2, brierKlima: 0.25,
  kalibrering: [{ fra: 25, til: 50, n: 60, sagt: 35, faktisk: lav }, { fra: 75, til: 95, n: 40, sagt: 82, faktisk: hoy }],
});
const treff = (over: Partial<Treff> = {}): Treff => ({
  oppdatert: '2027-01-01T15:00:00Z', modell: 'x',
  bakprove: [fold('2024/25', '2025/26', 36, 86), fold('2025/26', '2024/25', 31, 82)],
  regioner: [{ navn: 'A', n: 500, rangkorrelasjon: 0.3 }, { navn: 'B', n: 200, rangkorrelasjon: 0.57 }, { navn: 'C', n: 12, rangkorrelasjon: null }],
  varsler: [], bom: [], pastander: [{ id: 'forer-tall', dom: 'bevist', tekst: { nb: 'Tekst', en: null } }], ...over,
});
const rad = (dagerFrem: number, n: number, andelRett: number | null, losSnoDager = 0, losSnoAvvikCm: number | null = null) =>
  ({ dagerFrem, n, andelRett, losSnoAvvikCm, losSnoDager });

test('the sentence that says what is not measured, word for word in both languages, whatever the data holds', () => {
  const tom = treff({ bakprove: [], regioner: [], pastander: [] });
  expect(tegn(h(TrefferVi, { treff: tom })).textContent).toContain('Dette måler om snøen var god. Det sier ingenting om skredfare.');
  settSprak('en');
  expect(tegn(h(TrefferVi, { treff: tom })).textContent).toContain('This measures whether the snow was good. It says nothing about avalanche danger.');
});

test('the answer only says yes when the claim is proven, and its numbers come from the back-test', () => {
  expect(svarTall(treff().bakprove)).toEqual({ lav: { fra: 25, til: 50, min: 31, maks: 36 }, hoy: { fra: 75, til: 95, min: 82, maks: 86 } });
  expect(tegn(h(TrefferVi, { treff: treff() })).querySelector('.tv-svar')!.textContent).toContain('82–86 av 100');
  // A high band that did no better than a low one, or a winter without the number: no such sentence.
  expect(svarTall([fold('a', '2025/26', 60, 55), fold('b', '2024/25', 30, 80)])).toBeNull();
  expect(svarTall([fold('a', '2025/26', null, 86), fold('b', '2024/25', 31, 82)])).toBeNull();
  const ikke = treff({ pastander: [{ id: 'forer-tall', dom: 'ikke-stottet', tekst: { nb: 'Nei', en: null } }] });
  const svar = tegn(h(TrefferVi, { treff: ikke })).querySelector('.tv-svar')!.textContent!;
  expect(svar).toContain(t('treff.svar.vetIkke'));
  expect(svar).not.toContain('av 100');
});

test('a same-day hit rate never stands in for the days ahead', () => {
  const svar = (varsler: Treff['varsler']) => tegn(h(TrefferVi, { treff: treff({ varsler }) })).querySelector('.tv-svar')!.textContent!;
  const tidlig = svar([rad(0, 50, 64), rad(1, 49, null)]);
  expect(tidlig).toContain('traff 64 av 100');
  expect(tidlig).toContain(t('treff.svar.varselUkjent'));
  const senere = svar([rad(0, 90, 64), rad(1, 60, 61)]);
  expect(senere).toContain('dagen før, traff 61 av 100');
  expect(senere).not.toContain(t('treff.svar.varselUkjent'));
});

test('no number from a small group: 49 is words, 50 is a number, and the two counts are separate', () => {
  const e = tegn(h(TreffDagerFrem, { varsler: [rad(1, 49, null, 7, 3.2), rad(2, 50, 58, 6)] }));
  expect(e.textContent).toContain('49 av 50 vurderinger');
  expect(e.textContent).toContain('3,2 cm');
  expect(e.textContent).toContain('Traff 58 av 100');
  expect(e.textContent).toContain('6 av 7 dager');
  const tom = tegn(h(TreffDagerFrem, { varsler: [rad(0, 12, null), rad(1, 9, null)] }));
  expect(tom.querySelector('.tv-tom')!.textContent).toContain('12 av 50');
  expect(tegn(h(TreffDagerFrem, { varsler: [] })).querySelector('details')).toBeNull();
});

test('"no misses" and "nothing checked" are two different things', () => {
  expect(tegn(h(TreffBom, { bom: [], varsler: [] })).textContent).toContain(t('treff.bom.ikkeSjekket'));
  expect(tegn(h(TreffBom, { bom: [], varsler: [rad(0, 3, null)] })).textContent).toContain(t('treff.bom.ingen'));
});

test('a miss links to Regobs as given, and a text without English is marked', () => {
  settSprak('en');
  const e = tegn(h(TreffBom, {
    bom: [{ dato: '2027-01-02', varsletDato: '2027-01-01', sted: 'X', sagt: 82, fore: 1, forklaring: { nb: 'Bare norsk', en: null }, lenke: 'https://example.org/1' }],
    varsler: [],
  }));
  expect(e.querySelector('a')!.getAttribute('href')).toBe('https://example.org/1');
  expect(e.querySelector('[lang="nb"]')!.textContent).toBe('Bare norsk');
  expect(e.textContent).toContain('The skier said “Poor”');
});

test('the weakest region is named from the numbers, and rank correlation is never a percentage', () => {
  const e = tegn(h(TreffRegioner, { regioner: treff().regioner }));
  expect(e.textContent).toContain('A er svakest.');
  expect(e.textContent).toContain('For lite data: C (12).');
  expect(e.textContent).not.toContain('%');
});

test('the four verdicts differ in words, and an unknown claim still shows', () => {
  const dommer = ['bevist', 'lovende', 'ikke-stottet', 'ikke-testet'] as const;
  const e = tegn(h(TreffDommer, { pastander: dommer.map((dom, i) => ({ id: `ny-${i}`, dom, tekst: { nb: `T${i}`, en: null } })) }));
  expect(new Set([...e.querySelectorAll('.tv-dom')].map((x) => x.textContent)).size).toBe(4);
  expect(e.querySelectorAll('h3')).toHaveLength(0);
});

test('periods from the pipeline get English words', () => {
  settSprak('en');
  expect(periode('2024/25 og 2025/26')).toBe('2024/25 and 2025/26');
  expect(periode('desember 2026')).toBe('December 2026');
});

test('a claim reads "Ikke avgjort" only once a hit rate that speaks to it is on the page', () => {
  const pastander = (['varsler-fram', 'denne-vinteren', 'blatur'] as const).map((id) => ({ id, dom: 'ikke-testet' as const, tekst: { nb: id, en: null } }));
  const rad = (dagerFrem: number, andelRett: number | null) => ({ dagerFrem, n: 60, andelRett, losSnoAvvikCm: null, losSnoDager: 0 });
  const ord = (varsler: Parameters<typeof TreffDommer>[0]['varsler']) =>
    [...tegn(h(TreffDommer, { pastander, varsler })).querySelectorAll('.tv-dom')].map((x) => x.textContent);
  expect(ord([rad(0, null), rad(1, null)])).toEqual(['Ikke testet', 'Ikke testet', 'Ikke testet']);
  expect(ord([rad(0, 64), rad(1, null)])).toEqual(['Ikke testet', 'Ikke avgjort', 'Ikke testet']);
  expect(ord([rad(1, 58)])).toEqual(['Ikke avgjort', 'Ikke testet', 'Ikke testet']);
});
