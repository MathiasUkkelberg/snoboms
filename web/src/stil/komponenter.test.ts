// @vitest-environment happy-dom
import { h, render, type VNode } from 'preact';
import { act } from 'preact/test-utils';
import { expect, test } from 'vitest';
import type { Fare, StedDag, StedPrognose } from '../contracts.ts';
import { fraPrognose } from '../snoprofil/fraPrognose.ts';
import { uklarhet } from '../snoprofil/geometri.ts';
import { Snoprofil } from '../snoprofil/Snoprofil.tsx';
import { dag, DAGER, I_DAG, PROFILER, sted, SVERIGE, uten, VARSEL, varslet } from './eksempler.ts';
import { Farefelt } from './komponenter/Faremerke.tsx';
import { Stedskort, type StedskortProps } from './komponenter/Stedskort.tsx';
import { Svar, svarNokkel } from './komponenter/Svar.tsx';

function tegn<P>(v: VNode<P>): HTMLElement {
  const e = document.createElement('div');
  render(v, e);
  return e;
}
const kort = (over: Partial<StedDag>, mer: Partial<StedskortProps> = {}) => {
  const prognose: StedPrognose = { hoyde: 1100, dager: [dag(0, over), dag(1)] };
  return tegn(h(Stedskort, {
    sted: sted('a', 'Eksempel'), prognose, dato: I_DAG, iDag: I_DAG,
    region: { id: 9000, navn: 'R', type: 'A', hentet: '2026-12-31T15:00:00Z', dager: [VARSEL] }, varsom: 'fersk', ...mer,
  }));
};

test('profile layers add up to the depth and missing stays missing', () => {
  const d = fraPrognose(PROFILER.hull, I_DAG);
  expect(d.dager[0]!.lag!.reduce((s, l) => s + l.cm, 0)).toBe(70);
  expect(d.dager[0]!.prognose).toBe(false);
  expect(d.dager[1]!.prognose).toBe(true);
  expect(d.dager[2]!.lag).toBeNull();
  expect(d.dager.every((x) => x.spenn === null)).toBe(true);
  expect(d.dager.flatMap((x) => x.lag ?? []).every((l) => l.cm >= 0 && ['gammel', 'los', 'nysno'].includes(l.type))).toBe(true);
  // Days before today are never drawn as today.
  expect(fraPrognose(PROFILER.dump, DAGER[2]!).dager).toHaveLength(7);
});

test('the edge gets blurrier with lead time and spread, and unknown counts as much', () => {
  expect(uklarhet(0, 'mye')).toBe(0);
  expect(uklarhet(3, 'enig')).toBeLessThan(uklarhet(6, 'enig'));
  expect(uklarhet(3, 'enig')).toBeLessThan(uklarhet(3, 'litt'));
  expect(uklarhet(3, null)).toBe(uklarhet(3, 'mye'));
});

test('missing days are marked, and strips do not share ids', () => {
  const data = fraPrognose(PROFILER.tomt, I_DAG);
  const e = tegn(h('div', null, h(Snoprofil, { data, iDag: I_DAG, valgt: I_DAG }), h(Snoprofil, { data, iDag: I_DAG, valgt: I_DAG })));
  expect(e.querySelectorAll('.sp-mangler')).toHaveLength(18);
  expect(e.querySelector('svg')!.getAttribute('aria-label')).toContain('mangler data');
  const id = [...e.querySelectorAll('[id]')].map((x) => x.id);
  expect(new Set(id).size).toBe(id.length);
});

test('only a published or previewed level gets an official colour', () => {
  for (const fare of [uten('ikke-vurdert'), uten('mangler'), SVERIGE]) {
    const e = tegn(h(Farefelt, { fare, vent: null, regionType: 'A', dagerFrem: 0 }));
    expect(e.querySelector('[class*="fm-niva"]')).toBeNull();
    expect(e.textContent).not.toMatch(/Faregrad \d/);
  }
  const mangler = tegn(h(Farefelt, { fare: uten('mangler'), vent: null, regionType: 'B', dagerFrem: 0 }));
  expect(mangler.querySelector('.fm-skravert')).toBeNull();
  expect(mangler.querySelector('.fm-mangler')).not.toBeNull();
  const rar = tegn(h(Farefelt, { fare: { ...uten('mangler'), status: 'noe-nytt' } as unknown as Fare, vent: null, regionType: 'A', dagerFrem: 0 }));
  expect(rar.querySelector('[data-fare]')!.getAttribute('data-fare')).toBe('mangler');
});

test('a level of unknown age says it may be out of date', () => {
  const linje = (fare: Fare, gammeltFra: true | null) =>
    tegn(h(Farefelt, { fare, vent: null, regionType: 'A', dagerFrem: 0, gammeltFra })).querySelector('.fm-gammel');
  expect(linje(varslet(2), true)!.textContent).toBe('Vet ikke når dette ble hentet. Kan være utdatert.');
  expect(linje(varslet(2, 'tendens'), true)).not.toBeNull();
  expect(linje(SVERIGE, true)).toBeNull();
  expect(linje(uten('mangler'), true)).toBeNull();
  expect(linje(varslet(2), null)).toBeNull();
  const region = { id: 9000, navn: 'R', type: 'A' as const, hentet: null, dager: [VARSEL] };
  // trinn() calls an unknown age 'skjul': the level is then not shown at all.
  expect(kort({ fare: varslet(2) }, { region, varsom: 'skjul' }).querySelector('[data-fare="foreldet"]')).not.toBeNull();
  expect(kort({ fare: varslet(2) }, { region }).querySelector('.fm-gammel')).toBeNull();
});

test('"vent" in a B region or Sweden says at once that no warning is coming', () => {
  const b = tegn(h(Farefelt, { fare: uten('ikke-vurdert'), vent: 'mye-nysno', regionType: 'B', dagerFrem: 3 }));
  expect(b.querySelector('.vent')!.textContent).toBe('Mye nysnø: vent på skredvarselet. Varsom varsler ikke daglig her.');
  expect(b.textContent!.split('Varsom varsler ikke daglig her.')).toHaveLength(2);
  const se = tegn(h(Farefelt, { fare: SVERIGE, vent: 'regn-pa-sno', regionType: null, dagerFrem: 0 }));
  expect(se.querySelector('.vent')!.textContent).toContain('Sjekk lavinprognoser.se');
});

/** "Mer om stedet" builds its content when opened, as a click or Enter on the summary does. */
async function apne(e: HTMLElement) {
  await act(() => {
    const d = e.querySelector('details')!;
    d.open = true;
    d.dispatchEvent(new Event('toggle'));
  });
  return e;
}

const forstI = (e: HTMLElement, a: string, b: string) =>
  Boolean(e.querySelector(a)!.compareDocumentPosition(e.querySelector(b)!) & Node.DOCUMENT_POSITION_FOLLOWING);

test('level 3 and "vent" come first in the card, otherwise under the name', () => {
  expect(forstI(kort({ fare: varslet(3) }), '.farefelt', 'h2')).toBe(true);
  expect(forstI(kort({ vent: 'mye-nysno' }), '.farefelt', 'h2')).toBe(true);
  expect(forstI(kort({}), 'h2', '.farefelt')).toBe(true);
});

test('an unranked place shows the reason and no chance number up front', () => {
  const e = kort({ fare: varslet(4), rangering: { rangert: false, hvorforIkke: 'faregrad' } } as Partial<StedDag>);
  expect(e.querySelector('.kort-ikke')!.textContent).toBe('Ikke i dag: faregrad 4 Stor.');
  expect(e.querySelector('.kort-hode .sjanse')).toBeNull();
});

test('a steep line drops out when the warning is old', () => {
  const e = kort({ fare: varslet(2) }, { sted: sted('b', 'Bratt', 'bratt'), varsom: 'gammel' });
  expect(e.querySelector('.kort-hode .sjanse')).toBeNull();
  expect(e.textContent).toContain('Kan være utdatert');
});

test('the long part of a card is built when opened and then stays', async () => {
  const e = kort({ fare: varslet(3) });
  const linje = '.kort-inne [data-tekst="sikkerhet.fast"]';
  expect(e.querySelector('.varsel, .kilder, .verdier')).toBeNull();
  expect(e.querySelector('.sp-stor-kort')).toBeNull();
  expect(e.querySelector(linje)).not.toBeNull();
  await apne(e);
  for (const del of ['.varsel', '.kilder', '.verdier', linje]) expect(e.querySelector(del), del).not.toBeNull();
  expect(e.querySelector('.sp-stor-kort')).not.toBeNull();
  expect(e.querySelectorAll('[data-tekst="sikkerhet.fast"]')).toHaveLength(1);
  // Closing keeps what was built.
  await act(() => {
    const d = e.querySelector('details')!;
    d.open = false;
    d.dispatchEvent(new Event('toggle'));
  });
  expect(e.querySelector('.varsel')).not.toBeNull();
});

test('quoted warning text equals the published strings, and the legal line is in the card', async () => {
  const e = await apne(kort({ fare: varslet(3) }));
  const publisert = JSON.stringify(VARSEL.nb);
  const sitater = [...e.querySelectorAll('[data-sitat="varsom"]')];
  expect(sitater.length).toBeGreaterThan(5);
  for (const s of sitater) expect(publisert).toContain(JSON.stringify(s.textContent));
  expect(e.querySelector('[data-tekst="sikkerhet.fast"] a')!.getAttribute('href')).toBe('https://www.varsom.no/');
});

test('the front page words follow the chance, and the danger is in the same block', () => {
  expect([95, 77, 76, 75, 60, 59, 53, 52, 0].map(svarNokkel)).toEqual(
    ['svar.best', 'svar.best', 'svar.kanskje', 'svar.kanskje', 'svar.kanskje', 'svar.ingenting', 'svar.ingenting', 'svar.daarlig', 'svar.daarlig'],
  );
  const topp = (over: Partial<StedDag>) => ({ sted: sted('a', 'Eksempel'), dag: dag(0, over) as never, regionType: 'A' as const });
  const vanlig = tegn(h(Svar, { dato: I_DAG, iDag: I_DAG, topp: topp({}) }));
  expect(vanlig.querySelector('h1')!.textContent).toBe('Kanskje bra i dag: Eksempel');
  expect(vanlig.querySelector('.svar .farefelt')).not.toBeNull();
  expect(forstI(vanlig, 'h1', '.farefelt')).toBe(true);
  expect(forstI(tegn(h(Svar, { dato: I_DAG, iDag: I_DAG, topp: topp({ fare: varslet(3) }) })), '.farefelt', 'h1')).toBe(true);
  const ingen = tegn(h(Svar, { dato: DAGER[1]!, iDag: I_DAG, topp: null, grunn: 'mangler-varsel' }));
  expect(ingen.textContent).toBe('Ingen turer rangert i morgen: skredvarselet kunne ikke hentes.');
});

test('a ranked steep line shows the avalanche problem without opening anything', () => {
  const bratt = sted('b', 'Bratt', 'bratt');
  const e = kort({ fare: varslet(2) }, { sted: bratt });
  const problem = e.querySelector('article > .skredproblem')!;
  expect(problem.querySelector('[data-sitat="varsom"]')!.textContent).toBe('Fokksnø (mjuke flak)');
  expect(forstI(e, '.farefelt', '.skredproblem')).toBe(true);
  const uten_ = kort({ fare: varslet(2) }, { sted: bratt, region: null });
  expect(uten_.querySelector('article > .skredproblem')!.textContent).toContain('varsom.no');
  expect(kort({ fare: varslet(2) }).querySelector('.skredproblem')).toBeNull();
});

test('old data puts no number on a place that must not have one', () => {
  const ikke = { rangering: { rangert: false, hvorforIkke: 'faregrad' } } as Partial<StedDag>;
  const fire = kort({ fare: varslet(4), ...ikke }, { skjult: true, varsom: 'skjul' });
  expect(fire.querySelector('.kort-hode .sjanse')).toBeNull();
  // Over 30 h the old level is not repeated (SAFETY rule 6).
  expect(fire.querySelector('.kort-ikke')!.textContent).toBe('Ikke rangert');
  const bratt = kort({ fare: varslet(2) }, { skjult: true, varsom: 'skjul', sted: sted('b', 'Bratt', 'bratt') });
  expect(bratt.querySelector('.kort-hode .sjanse')).toBeNull();
  expect(bratt.querySelector('.kort-ikke')).not.toBeNull();
  const tur = kort({}, { skjult: true, varsom: 'skjul', hentet: '2026-12-29T05:00:00Z' });
  expect(tur.querySelector('.kort-hode .sjanse-gammel')!.textContent).toContain('Gammelt tall, tirsdag 29. desember');
  const ukjent = kort({}, { skjult: true, varsom: 'skjul', hentet: null });
  expect(ukjent.querySelector('.kort-hode .sjanse-gammel')!.textContent).toBe('72%Sjanse for bra føreGammelt tall');
});

test('a tendency is never called a danger level, and unknown new snow is not zero', () => {
  const e = kort({ fare: varslet(4, 'tendens'), rangering: { rangert: false, hvorforIkke: 'faregrad' } } as Partial<StedDag>);
  expect(e.querySelector('.kort-ikke')!.textContent).toBe('Ikke i dag: tendensen fra Varsom er 4 Stor.');
  const prognose: StedPrognose = { hoyde: 1100, dager: [dag(0, { nysno24: null })] };
  expect(fraPrognose(prognose, I_DAG).dager[0]!.lag).toBeNull();
});
