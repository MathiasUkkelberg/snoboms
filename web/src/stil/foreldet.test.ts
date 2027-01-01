// @vitest-environment happy-dom
// SAFETY rule 6: with `foreldet` no old level is left anywhere. Rule 4: an unranked steep line has no percentage.
import { h, render, type VNode } from 'preact';
import { expect, test } from 'vitest';
import type { Fare, StedPrognose } from '../contracts.ts';
import { t } from '../i18n/index.ts';
import { dag, DAGER, I_DAG, OMRADER, sted, SVERIGE, uten, VARSEL, varslet } from './eksempler.ts';
import { NesteDager } from './komponenter/NesteDager.tsx';
import { Regionmerke, Regionstripe } from './komponenter/Kartdeler.tsx';
import { Stedskort, type Region } from './komponenter/Stedskort.tsx';
import { Stedsside } from './komponenter/Stedsside.tsx';

function tegn<P>(v: VNode<P>): HTMLElement {
  const e = document.createElement('div');
  render(v, e);
  return e;
}
const region = (fare: Fare): Region => ({ id: 9000, navn: 'R', type: 'A', hentet: '2026-12-30T05:00:00Z', dager: DAGER.map((dato) => ({ ...VARSEL, dato, fare })) });
const prognose = (fare: Fare, over: object = {}): StedPrognose =>
  ({ hoyde: 1100, dager: DAGER.map((_, i) => dag(i, { fare, ...over })), besteDag: DAGER[4]! });
const felles = (fare: Fare, type: 'tur' | 'bratt' = 'tur', over: object = {}) =>
  ({ sted: sted('a', 'A', type), prognose: prognose(fare, over), dato: I_DAG, iDag: I_DAG, region: region(fare), varsom: 'skjul' as const });
const urangert = { rangering: { rangert: false, hvorforIkke: 'faregrad' } };

test('an old level or tendency leaves no number, name or colour on the card, the page or the map', () => {
  for (const fare of [varslet(1), varslet(3), varslet(4), varslet(1, 'tendens')]) {
    const p = felles(fare, 'tur', fare.niva === 4 ? urangert : {});
    const merker = [{ region: 9000, navn: 'R', fare }];
    for (const e of [
      tegn(h(Stedskort, { ...p, skjult: true })), tegn(h(Stedsside, { ...p, skjult: true, profil: null, observasjoner: [] })),
      tegn(h(Stedskort, { ...p, foreldet: true })),
      tegn(h(Regionmerke, { ...merker[0]!, dato: I_DAG, iDag: I_DAG, foreldet: true })),
      tegn(h(Regionstripe, { merker, dato: I_DAG, iDag: I_DAG, foreldet: true })),
    ]) {
      expect(e.innerHTML).not.toMatch(/fm-niva-|data-niva|fm-skravert/);
      // "eller moderat" could only come from the fixture's free text, so the names are matched with their number.
      expect(e.innerHTML).not.toMatch(/([Ff]aregrad|[Tt]endens(en fra Varsom er)?) \d/);
      expect(e.querySelector('[data-fare="foreldet"]')).not.toBeNull();
      expect(e.querySelector('.skredproblem, .varsel')).toBeNull();
    }
    const side = tegn(h(Stedsside, { ...p, skjult: true, profil: null, observasjoner: [] }));
    expect(side.querySelector('.fm-tittel')!.textContent).toContain(t('fare.gammelt'));
    expect(side.querySelector('.side-fare .fm-linje')!.textContent).toContain('utgitt');
  }
});

test('not assessed and Sweden say nothing that ages', () => {
  for (const fare of [uten('ikke-vurdert'), SVERIGE]) {
    expect(tegn(h(Stedskort, { ...felles(fare), skjult: true })).querySelector('[data-fare="foreldet"]')).toBeNull();
  }
});

test('an unranked steep line has no percentage on its page', () => {
  for (const fare of [varslet(3), uten('ikke-vurdert'), varslet(2, 'tendens')]) {
    const e = tegn(h(Stedsside, {
      ...felles(fare, 'bratt', urangert), varsom: 'fersk', profil: null, observasjoner: [],
    }));
    const del = e.querySelector('.side-sjanse')!;
    expect(del.querySelector('.sjanse')).toBeNull();
    expect(del.querySelector('.sjanse-inne')!.textContent).toBe(t('liste.ikkeRangert'));
  }
});

test('the full warning is open at level 3 and closed below', () => {
  const apen = (n: 2 | 3) => tegn(h(Stedsside, { ...felles(varslet(n)), varsom: 'fersk', profil: null, observasjoner: [] }))
    .querySelector<HTMLDetailsElement>('.side-fare details')!.open;
  expect([apen(2), apen(3)]).toEqual([false, true]);
});

test('Sweden: we say we do not fetch the level', () => {
  const e = tegn(h(Stedskort, { ...felles(SVERIGE, 'tur', { rangering: { rangert: true, faktor: 0.9 } }), varsom: 'fersk' }));
  expect(e.textContent).toContain('Vi henter ikke faregraden for Sverige.');
  expect(e.textContent).not.toContain('Uten publisert faregrad');
});

test('old snow data does not hide a fresh warning', () => {
  const p = { ...felles(varslet(4), 'tur', urangert), varsom: 'fersk' as const, skjult: true };
  for (const e of [tegn(h(Stedskort, p)), tegn(h(Stedsside, { ...p, profil: null, observasjoner: [] }))]) {
    expect(e.querySelector('.fm-niva-4')).not.toBeNull();
    expect(e.querySelector('[data-fare="foreldet"]')).toBeNull();
  }
});

test('today’s danger in the outlook says it does not cover the days ahead', () => {
  const o = { ...OMRADER[0]!, region: 9000, besteDag: null, dager: OMRADER[0]!.dager.map((d) => ({ ...d, vent: null })) };
  const bareIDag: Region = { ...region(varslet(2)), dager: [{ ...VARSEL, dato: I_DAG, fare: varslet(2) }] };
  const vis = (r: Region) => tegn(h(NesteDager, { omrader: [o], iDag: I_DAG, regioner: [r], varsom: 'fersk' })).querySelector('.omrade-senere')!.textContent;
  expect(vis(bareIDag)).toBe(t('neste.fareSenere'));
  expect(vis(region(varslet(2)))).toBe(t('neste.fareBareIDag'));
});

test('the warning says which day it applies to', () => {
  const e = tegn(h(Stedskort, { ...felles(varslet(2)), varsom: 'fersk' }));
  expect(e.querySelector('.fm-gjelder')!.textContent).toBe('Gjelder torsdag 31. desember. ');
});
