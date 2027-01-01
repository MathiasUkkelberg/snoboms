// @vitest-environment happy-dom
import { h, render, type VNode } from 'preact';
import { expect, test } from 'vitest';
import type { Fare } from '../contracts.ts';
import { Stedmerke } from './Stedmerke.tsx';

const tegn = <P>(v: VNode<P>): HTMLElement => {
  const e = document.createElement('div');
  render(v, e);
  return e;
};
const fareMed = (status: string, niva: number | null) => ({ status, niva }) as unknown as Fare;
const felles = { navn: 'A', type: 'tur' as const, sjanse: 70, valgt: false, visTall: true, velg: () => {}, fare: fareMed('varslet', 2) };

test('Pudder shows the chance', () => {
  const e = tegn(h(Stedmerke, { ...felles, modus: 'pudder', rangert: true }));
  expect(e.textContent).toContain('70');
  expect(e.querySelector('button')!.getAttribute('aria-label')).toContain('70 %');
});

test('outside Pudder a ranked place has no number, no chance read aloud, and does not look unranked', () => {
  for (const modus of ['blatur', 'stormdag', 'varfore'] as const) {
    const e = tegn(h(Stedmerke, { ...felles, modus, rangert: true, valgt: true }));
    const knapp = e.querySelector('button')!;
    expect(e.querySelectorAll('button')).toHaveLength(1);
    expect(e.textContent).toBe('');
    expect(knapp.getAttribute('aria-label')).not.toMatch(/%|sjanse|70/);
    expect(knapp.getAttribute('aria-label')).toContain('under utprøving');
    expect(knapp.getAttribute('aria-pressed')).toBe('true');
    expect(knapp.dataset.type).toBe('tur');
    expect(e.innerHTML).not.toContain('sym-urangert');
    expect(e.querySelector('.sym-modus .sym-valgt')).not.toBeNull();
  }
});

test('an unranked place looks unranked in every mode', () => {
  for (const modus of ['pudder', 'blatur'] as const) {
    const e = tegn(h(Stedmerke, { ...felles, modus, rangert: false }));
    expect(e.innerHTML).toContain('sym-urangert');
    expect(e.innerHTML).not.toContain('sym-modus');
    expect(e.querySelector('button')!.getAttribute('aria-label')).toBe('A, Topptur, ikke rangert, Snøskredfare: Faregrad 2 Moderat');
  }
});

test('level 3 and up, not assessed and not fetched carry a mark; every name says the status', () => {
  for (const niva of [1, 2]) {
    const e = tegn(h(Stedmerke, { ...felles, modus: 'pudder', rangert: true, fare: fareMed('varslet', niva) }));
    expect(e.querySelector('.sym-fare')).toBeNull();
    expect(e.querySelector('button')!.getAttribute('aria-label')).toContain(`Snøskredfare: Faregrad ${niva}`);
  }
  for (const [status, niva, ord, klasse] of [
    ['varslet', 3, 'Faregrad 3 Betydelig', '.fm-niva-3'], ['varslet', 4, 'Faregrad 4 Stor', '.fm-niva-4'],
    ['tendens', 3, 'Tendens 3', '.fm-tendens'], ['ikke-vurdert', null, 'Ikke vurdert', '.fm-skravert'],
    ['utenfor-norge', null, 'lavinprognoser.se', '.fm-skravert'], ['mangler', null, 'kunne ikke hentes', '.fm-mangler'],
  ] as const) {
    for (const [modus, rangert] of [['pudder', true], ['pudder', false], ['blatur', true]] as const) {
      const e = tegn(h(Stedmerke, { ...felles, modus, rangert, fare: fareMed(status, niva) }));
      expect(e.querySelectorAll('button[data-type]')).toHaveLength(1);
      expect(e.querySelector('button')!.getAttribute('aria-label')).toContain(ord);
      expect(e.querySelector(`.sym-fare.faremerke ${klasse}`)).not.toBeNull();
    }
  }
});

test('a mark from an old warning says that it is old', () => {
  const e = tegn(h(Stedmerke, { ...felles, modus: 'pudder', rangert: true, fare: fareMed('varslet', 3), gammel: true }));
  expect(e.querySelector('button')!.getAttribute('aria-label')).toBe('A, Topptur, 70 % sjanse for bra føre, Snøskredfare: Faregrad 3 Betydelig, Gammelt varsel');
});

test('over 30 h old: no level on any symbol, and a low level is not told apart from a high one', () => {
  for (const [status, niva] of [['varslet', 1], ['varslet', 3], ['varslet', 5], ['tendens', 2]] as const) {
    const e = tegn(h(Stedmerke, { ...felles, modus: 'pudder', rangert: false, fare: fareMed(status, niva), gammel: true, foreldet: true }));
    expect(e.innerHTML).not.toMatch(/fm-niva-/);
    expect(e.querySelector('.sym-fare .fm-foreldet')).not.toBeNull();
    expect(e.querySelector('button')!.getAttribute('aria-label')).toBe('A, Topptur, ikke rangert, Snøskredfare: Gammelt varsel, les ferskt på varsom.no');
  }
});
