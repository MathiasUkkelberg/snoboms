// @vitest-environment happy-dom
import { h, render, type VNode } from 'preact';
import { expect, test } from 'vitest';
import { Stedmerke } from './Stedmerke.tsx';

const tegn = <P>(v: VNode<P>): HTMLElement => {
  const e = document.createElement('div');
  render(v, e);
  return e;
};
const felles = { navn: 'A', type: 'tur' as const, sjanse: 70, valgt: false, visTall: true, velg: () => {} };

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
    expect(e.querySelector('button')!.getAttribute('aria-label')).toBe('A, Topptur, ikke rangert');
  }
});
