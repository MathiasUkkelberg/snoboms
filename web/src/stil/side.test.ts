// @vitest-environment happy-dom
// Phase 2b components: the full profile, mode reasons, best day and area sentences.
import { h, render, type VNode } from 'preact';
import { act } from 'preact/test-utils';
import { expect, test } from 'vitest';
import type { Fare, StedPrognose, Treff } from '../contracts.ts';
import { sterkeste } from '../i18n/grunn.ts';
import { t } from '../i18n/index.ts';
import { omradeFakta, omradeVent, omradeVentDag, retningTekst } from '../i18n/omrade.ts';
import { FullProfil } from '../snoprofil/FullProfil.tsx';
import { rekkefolge, spennOver, TAK_CM } from '../snoprofil/geometri.ts';
import { dag, DAGER, FULLE, I_DAG, OBS, OMRADER, omrade, sted, uten, VARSEL, varslet } from './eksempler.ts';
import { NesteDager } from './komponenter/NesteDager.tsx';
import { Stedskort, type Region } from './komponenter/Stedskort.tsx';
import { BesteDag, Stedsside } from './komponenter/Stedsside.tsx';
import { Svar } from './komponenter/Svar.tsx';
import { Modusvelger, moduserFor } from './komponenter/Valg.tsx';

type Dom = Treff['pastander'][number]['dom'];

function tegn<P>(v: VNode<P>): HTMLElement {
  const e = document.createElement('div');
  render(v, e);
  return e;
}
const region = (fare: Fare): Region => ({ id: 9000, navn: 'R', type: 'A', hentet: '2026-12-31T15:00:00Z', dager: DAGER.map((dato) => ({ ...VARSEL, dato, fare })) });
const prognose = (over: Partial<StedPrognose> = {}, fare: Fare = varslet(2)): StedPrognose =>
  ({ hoyde: 1100, dager: DAGER.map((_, i) => dag(i, { fare })), besteDag: DAGER[4]!, ...over });

test('layer order comes from the data, and spenn is taken from total height to height above the old base', () => {
  expect(rekkefolge(FULLE.storm.dager)).toEqual(['vindpakket', 'los', 'nysno']);
  expect(rekkefolge(FULLE.regn.dager)).toEqual(['vindpakket', 'skare', 'los', 'nysno']);
  expect(spennOver([110, 140], 100, 25)).toEqual({ lav: 10, hoy: 40 });
  expect(spennOver([20, 400], 100, 25)).toEqual({ lav: 0, hoy: TAK_CM });
  // The drawn top always lies inside the range.
  expect(spennOver([130, 135], 100, 25)).toEqual({ lav: 25, hoy: 35 });
});

test('the full profile says it is drawn by the model, marks missing days and blurs only with a range', async () => {
  const e = tegn(h(FullProfil, { profil: FULLE.hull, iDag: I_DAG, valgt: I_DAG }));
  expect(e.textContent).toContain('Tegnet av modellen, ikke gravd.');
  expect(e.querySelectorAll('.sp-stor-full .sp-mangler')).toHaveLength(7);
  expect(e.querySelectorAll('.sp-dis')).toHaveLength(0);
  expect(e.querySelectorAll('.sp-ukjent').length).toBeGreaterThan(0);
  expect(tegn(h(FullProfil, { profil: FULLE.storm, iDag: I_DAG, valgt: I_DAG })).querySelectorAll('.sp-dis').length).toBeGreaterThan(0);
  expect(tegn(h(FullProfil, { profil: null, iDag: I_DAG, valgt: I_DAG })).textContent).toBe(t('profil.mangler'));
});

test('a range with the same number at both ends is left out', () => {
  const med = (spenn: [number, number]) => {
    const dager = FULLE.storm.dager.map((d) => (d.prognose ? { ...d, spenn } : d));
    return tegn(h(FullProfil, { profil: { ...FULLE.storm, dager }, iDag: I_DAG, valgt: DAGER[2]! })).querySelector('.sjakt')!.textContent!;
  };
  expect(med([129.6, 130.4])).not.toContain('Trolig mellom');
  expect(med([129, 130])).toContain('Trolig mellom 129 og 130 cm');
});

test('the slider leafs through the days, and the number over a column is the soft snow only', async () => {
  const e = tegn(h(FullProfil, { profil: FULLE.storm, iDag: I_DAG, valgt: I_DAG }));
  const pit = () => e.querySelector('.sjakt')!.textContent!;
  expect(pit()).toContain('Sjakta i dag');
  expect(pit()).toContain('122 cm snø på bakken');
  // Today: 10 cm older soft + 2 cm new. The 14 cm of wind slab is not "løssnø".
  expect([...e.querySelectorAll('.sp-stor-full text.sp-verdi')].map((x) => x.textContent)[6]).toBe('12');
  const bla = e.querySelector<HTMLInputElement>('input[type="range"]')!;
  await act(() => { bla.value = '8'; bla.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(pit()).toContain('Sjakta lørdag');
  expect(pit()).toContain('Trolig mellom');
});

test('a mode reason never explains the Pudder chance', () => {
  const g = [{ kode: 'SOL' as const, retning: 'for' as const, modus: 'blatur' as const }, { kode: 'NYSNO' as const, retning: 'for' as const }];
  expect(sterkeste(g).map((x) => x.kode)).toEqual(['NYSNO']);
  expect(sterkeste(g, 'blatur').map((x) => x.kode)).toEqual(['SOL']);
  expect(t('grunn.SOL')).toBe('Klart vær');
});

test('modes: the Stormdag line word for word, Vårføre only from March, no percentage outside Pudder', () => {
  expect(t('modus.stormdag.fast')).toBe('Mindre vind under tregrensa, ikke mindre skredfare. Sjekk varselet og hva som ligger over deg.');
  expect(tegn(h(Modusvelger, { valgt: 'stormdag', velg: () => {}, iDag: I_DAG })).textContent).toContain(t('modus.stormdag.fast'));
  const dom = (d: Dom) => [{ id: 'varfore', dom: d, tekst: { nb: 'x', en: null } }];
  for (const d of ['lovende', 'bevist'] as const) {
    expect(moduserFor('2027-02-28', dom(d))).not.toContain('varfore');
    expect(moduserFor('2027-03-01', dom(d))).toContain('varfore');
  }
  for (const d of ['ikke-testet', 'ikke-stottet'] as const) expect(moduserFor('2027-03-01', dom(d))).not.toContain('varfore');
  expect(moduserFor('2027-03-01')).not.toContain('varfore');
  const linje = (d: Dom) => tegn(h(Modusvelger, { valgt: 'varfore', velg: () => {}, iDag: '2027-03-01', pastander: dom(d) })).textContent;
  expect(linje('lovende')).toContain('Lovende, ikke bevist.');
  expect(linje('lovende')).toContain('Vårføre');
  expect(linje('bevist')).toContain('Holder i testene.');
  expect(linje('bevist')).not.toContain('Under utprøving');
  for (const modus of ['blatur', 'stormdag'] as const) {
    const felles = { sted: sted('a', 'A'), prognose: prognose(), dato: I_DAG, iDag: I_DAG, region: region(varslet(2)), varsom: 'fersk' as const, modus };
    for (const e of [tegn(h(Stedskort, felles)), tegn(h(Stedsside, { ...felles, profil: null, observasjoner: [] }))]) {
      expect(e.querySelector('.sjanse')).toBeNull();
      expect(e.textContent).not.toContain('%Sjanse');
      expect(e.textContent).toContain('under utprøving');
    }
  }
});

test('the best day is shown only when it may be ranked, with that day’s danger beside it', () => {
  const felles = { sted: sted('a', 'A'), iDag: I_DAG, region: region(varslet(2)), varsom: 'fersk' as const };
  const vis = (p: StedPrognose, mer: object = {}) => tegn(h(BesteDag, { ...felles, prognose: p, ...mer }));
  const e = vis(prognose());
  expect(e.textContent).toContain('Mandag peker seg ut');
  expect(e.querySelector('.beste .farefelt')).not.toBeNull();
  const ikke = vis(prognose({}, uten('ikke-vurdert')));
  expect(ikke.textContent).toContain('Varselet for mandag er ikke publisert ennå.');
  expect(vis(prognose({ besteDag: null })).textContent).toContain('Ingen dag peker seg ut');
  const urangert = { ...prognose(), dager: DAGER.map((_, i) => dag(i, { fare: varslet(4), rangering: { rangert: false, hvorforIkke: 'faregrad' } } as never)) };
  expect(vis(urangert).textContent).toBe('');
  expect(vis(prognose({ besteDag: '2026-12-30' })).textContent).toBe('');
  expect(vis(prognose(), { skjult: true }).textContent).not.toContain('Mandag');
  // A steep line with an old warning is not ranked, so no day is pointed out.
  expect(vis(prognose(), { sted: sted('b', 'B', 'bratt'), varsom: 'gammel' }).textContent).toBe('');
});

test('the place page keeps its order, says the ferry and shows only observations nearby', () => {
  const e = tegn(h(Stedsside, {
    sted: sted('eks-1', 'A', 'tur', { ferje: true }), prognose: prognose(), dato: I_DAG, iDag: I_DAG, region: region(varslet(2)),
    varsom: 'fersk', profil: FULLE.storm, observasjoner: [...OBS, { ...OBS[0]!, id: 9, naer: [{ sted: 'annet', km: 1 }] }],
  }));
  const steder = ['.side-fare', '.side-sjanse', '.profil-full', '.side-vaer', '.beste', '.obs', '.reise', '.side-lenker', '[data-tekst="sikkerhet.fast"]']
    .map((s) => e.querySelector(s)!);
  steder.slice(1).forEach((b, i) => expect(steder[i]!.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
  expect(e.querySelectorAll('.obs-liste li')).toHaveLength(2);
  expect(e.textContent).toContain('med ferje');
});

test('area sentences come from the fields, with missing numbers said and never 0', () => {
  const [bedre, verre, likt, hull] = OMRADER;
  expect(retningTekst(bedre!)).toBe(t('neste.bedre'));
  expect(retningTekst(hull!)).toBe(t('neste.ukjent'));
  // The shown chance is never read: the same fields give the same words whatever it says.
  const skrudd = { ...bedre!, dager: bedre!.dager.map((d, i) => ({ ...d, sjanse: 90 - i * 10 })) };
  expect(retningTekst(skrudd)).toBe(retningTekst(bedre!));
  expect(omradeFakta(bedre!, I_DAG)[0]).toBe('33 cm nysnø ventet fra i dag til og med onsdag, mest mandag (17 cm).');
  expect(omradeFakta(verre!, I_DAG)).toContain('Regn på snø i perioden.');
  expect(omradeFakta(likt!, I_DAG)[0]).toBe('Lite eller ingen nysnø ventet fra i dag til og med onsdag.');
  expect(omradeFakta(hull!, I_DAG)[0]).toMatch(/^Minst .*Vi mangler tall/);
  expect(omradeVent(verre!, I_DAG)).toEqual({ vent: 'regn-pa-sno', dato: DAGER[2]! });
  expect(omradeVent(bedre!, I_DAG)).toBeNull();
});

test('an area never points at a day with level 4 or no warning, and always carries a danger badge', () => {
  const vis = (fare: Fare | null, besteDag: string | null = DAGER[4]!) => tegn(h(NesteDager, {
    omrader: [omrade(9000, 'A', 'bedre', besteDag)], iDag: I_DAG, regioner: fare ? [region(fare)] : [], varsom: 'fersk',
  }));
  expect(vis(varslet(2)).textContent).toContain('Mandag peker seg ut');
  const tre = vis(varslet(3));
  expect(tre.textContent).toContain('Faregrad 3');
  expect(tre.querySelector('.omrade .farefelt')!.compareDocumentPosition(tre.querySelector('.omrade-retning')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  for (const fare of [varslet(4), varslet(5), varslet(4, 'tendens'), uten('mangler'), null]) {
    const e = vis(fare);
    expect(e.textContent).not.toContain('peker seg ut');
    expect(e.querySelector('.omrade .faremerke')).not.toBeNull();
  }
  expect(vis(varslet(2), null).textContent).toContain('Ingen dag peker seg ut');
  const se = tegn(h(NesteDager, { omrader: [omrade(9001, 'Sverige', 'likt', DAGER[4]!)], iDag: I_DAG, regioner: [], varsom: 'fersk' }));
  expect(se.textContent).toContain('lavinprognoser.se');
  expect(se.querySelector('[class*="fm-niva"]')).toBeNull();
});

test('rule 5 stands on the day it is about, the best day included, and always through the danger field', () => {
  const dager = (over: Record<number, object>) => DAGER.map((_, i) => ({ nysno: 0, ...over[i] }));
  const vis = (id: number, besteDag: string, over: Record<number, object>, regioner: Region[] = [region(varslet(2))]) => tegn(h(NesteDager, {
    omrader: [omrade(id, 'A', 'bedre', besteDag, dager(over))], iDag: I_DAG, regioner, varsom: 'fersk',
  }));
  const vent = (e: HTMLElement) => [...e.querySelectorAll('.farefelt .vent')].map((x) => x.textContent);

  // Two warning days in a row, the second is the best day: both carry the sentence.
  const to = vis(9000, DAGER[4]!, { 3: { vent: 'mye-nysno' }, 4: { vent: 'mye-nysno' } });
  expect(vent(to)).toHaveLength(2);
  expect(to.querySelector('.beste-dag')).not.toBeNull();
  expect(to.querySelectorAll('.vent')).toHaveLength(2);
  // The pipeline counts the places' own answers; the medians here say nothing either way.
  expect(omradeVentDag(omrade(9000, 'A', 'likt', null, dager({ 7: { nysno: 35, regn: true } })), DAGER[7]!)).toBeNull();
  expect(omradeVentDag(omrade(9000, 'A', 'likt', null, dager({ 7: { vent: 'mye-nysno' } })), DAGER[7]!)).toBe('mye-nysno');
  // A best day beyond the horizon is checked as well.
  expect(vent(vis(9000, DAGER[7]!, { 7: { vent: 'mye-nysno' } }))).toEqual(['Mye nysnø: vent på skredvarselet.']);
  // Sweden and B regions: said at once that no warning is coming.
  expect(vent(vis(9001, DAGER[4]!, { 2: { vent: 'regn-pa-sno' } }, []))[0]).toContain('Sjekk lavinprognoser.se');
  const b = { ...region(uten('ikke-vurdert')), type: 'B' as const };
  expect(vent(vis(9000, DAGER[4]!, { 2: { vent: 'mye-nysno' } }, [b]))[0]).toContain('Varsom varsler ikke daglig her.');
});

test('rain on snow in the forest is said in Stormdag, first on card and answer, and not in Pudder', () => {
  const over = { ventSkog: 'regn-pa-sno' as const };
  const p = prognose({ dager: DAGER.map((_, i) => dag(i, over)), besteDag: null });
  const felles = { sted: sted('eks-1', 'A'), prognose: p, dato: I_DAG, iDag: I_DAG, region: region(varslet(2)), varsom: 'fersk' as const };
  const vis = (modus: 'pudder' | 'stormdag') => [
    tegn(h(Stedskort, { ...felles, modus })),
    tegn(h(Stedsside, { ...felles, modus, profil: null, observasjoner: [] })),
    tegn(h(Svar, { dato: I_DAG, iDag: I_DAG, modus, topp: { sted: felles.sted, dag: dag(0, over) as never, regionType: 'A' } })),
  ];
  const storm = vis('stormdag');
  for (const e of storm) expect(e.querySelector('.farefelt .vent')).not.toBeNull();
  const foran = (e: HTMLElement, tittel: string) =>
    !!(e.querySelector('.farefelt')!.compareDocumentPosition(e.querySelector(tittel)!) & Node.DOCUMENT_POSITION_FOLLOWING);
  expect(foran(storm[0]!, 'h2')).toBe(true);
  expect(foran(storm[2]!, 'h1')).toBe(true);
  for (const e of vis('pudder')) expect(e.querySelector('.vent')).toBeNull();
});

test('not assessed says it is not low, and a tendency is never called "no published level"', () => {
  const kort = (fare: Fare) => tegn(h(Stedskort, { sted: sted('a', 'A'), prognose: prognose({}, fare), dato: I_DAG, iDag: I_DAG, region: region(fare), varsom: 'fersk' }));
  expect(kort(uten('ikke-vurdert')).querySelector('.fm-ikkelav')!.textContent).toBe(t('fare.ikkeLav'));
  expect(kort(varslet(2)).querySelector('.fm-ikkelav')).toBeNull();
  const tendens = { ...varslet(2), status: 'tendens' } as Fare;
  const p = prognose({}, tendens);
  p.dager = p.dager.map((d) => ({ ...d, rangering: { rangert: true, faktor: 0.9 } }) as typeof d);
  const e = tegn(h(Stedskort, { sted: sted('a', 'A'), prognose: p, dato: I_DAG, iDag: I_DAG, region: region(tendens), varsom: 'fersk' }));
  expect(e.textContent).toContain(t('rang.tendens'));
  expect(e.textContent).not.toContain(t('rang.utenFaregrad'));
});

test('the caveat stands under the name, but after the danger at level 3 and with "vent"', () => {
  const rekke = (fare: Fare) => {
    const e = tegn(h(Stedsside, { sted: sted('a', 'A'), prognose: prognose({}, fare), dato: I_DAG, iDag: I_DAG, region: region(fare), varsom: 'fersk',
      profil: null, observasjoner: [], forbehold: h('p', { class: 'forbehold' }, 'x') }));
    return [...e.querySelectorAll('header, .forbehold, .side-fare')].map((x) => x.className || x.tagName);
  };
  expect(rekke(varslet(2))).toEqual(['HEADER', 'forbehold', 'side-fare']);
  expect(rekke(varslet(3))).toEqual(['HEADER', 'side-fare', 'forbehold']);
});
