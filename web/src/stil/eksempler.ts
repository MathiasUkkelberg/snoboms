// Made-up examples for the style sheet and the component tests. None of this is real snow, real places or a real warning.
import type { Fare, Faregrad, Sted, StedDag, StedPrognose, VarsomDag } from '../contracts.ts';

export const DAGER = [
  '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03', '2027-01-04', '2027-01-05', '2027-01-06', '2027-01-07', '2027-01-08',
];
export const I_DAG = DAGER[0]!;
const TID = '2026-12-31T15:00:00Z';
const LENKE = 'https://www.varsom.no/';

export const varslet = (niva: Faregrad, status: 'varslet' | 'tendens' = 'varslet'): Fare =>
  ({ status, niva, region: 9000, publisert: TID, lenke: LENKE });
export const uten = (status: 'ikke-vurdert' | 'mangler'): Fare => ({ status, niva: null, region: 9000, publisert: null, lenke: LENKE });
export const SVERIGE: Fare = { status: 'utenfor-norge', niva: null, region: null, publisert: null, lenke: 'https://lavinprognoser.se/' };

export function dag(i: number, over: Partial<StedDag> = {}): StedDag {
  return {
    dato: DAGER[i]!, fare: varslet(2), vent: null, losSno: 18, sale: 95, nysno24: 6, nysno72: 21, nysnoDag: 2,
    temp: -7, vind: 4, vindFra: 270, sky: 40, sprik: 'enig',
    grunner: [{ kode: 'NYSNO', retning: 'for', tall: 21, siden: '2026-12-29' }, { kode: 'VINDSKADE', retning: 'mot', tall: 9, siden: '2026-12-30', vindFra: 'V' }],
    sjanse: 72, modus: { pudder: 72, blatur: null, stormdag: null, varfore: null }, rangering: { rangert: true, faktor: 1 },
    ...over,
  } as StedDag;
}

/** One row per day: [old + soft depth, soft, new in 24 h]; null = missing. */
export function prognose(rader: ([number, number, number] | null)[], over: (i: number) => Partial<StedDag> = () => ({})): StedPrognose {
  return {
    hoyde: 1100,
    dager: rader.map((r, i) =>
      dag(i, {
        sale: r ? r[0] : null, losSno: r ? r[1] : null, nysno24: r ? r[2] : null,
        sprik: i < 3 ? 'enig' : i < 6 ? 'litt' : 'mye',
        ...over(i),
      }),
    ),
  };
}

export const PROFILER = {
  dump: prognose([[96, 14, 6], [112, 30, 17], [131, 46, 21], [128, 42, 2], [126, 36, 0], [122, 12, 0], [124, 17, 6], [130, 24, 8], [129, 22, 1]]),
  tynt: prognose([[9, 3, 1], [14, 8, 5], [12, 5, 0], [11, 3, 0], [9, 0, 0], [8, 0, 0], [15, 7, 7], [19, 11, 5], [18, 9, 0]]),
  dyp: prognose([[300, 62, 24], [345, 96, 45], [373, 120, 60], [360, 88, 8], [352, 70, 0], [345, 56, 0], [350, 58, 9], [356, 60, 8], [352, 48, 0]]),
  bart: prognose(Array.from({ length: 9 }, () => [0, 0, 0] as [number, number, number])),
  hull: prognose([[70, 12, 4], [78, 20, 9], null, null, [74, 14, 0], [73, 12, 0], [76, 15, 4], null, null]),
  tomt: prognose(Array.from({ length: 9 }, () => null)),
};

export function sted(id: string, navn: string, type: Sted['type'] = 'tur', over: Partial<Sted> = {}): Sted {
  return {
    id, navn, type, omrade: 'Eksempelfjella', land: 'NO', lat: 62.8, lon: 9.1, status: 'godkjent',
    parkering: { lat: 62.8, lon: 9.1, tekst: { nb: 'Eksempeltekst om parkering. Veien brøytes.', en: null } },
    omtale: { nb: 'Eksempeltekst om fjellet. Dette stedet finnes ikke.', en: null },
    anlegg: null, vinterstengt: null, hensyn: [], stengt: [],
    kilder: [{ hva: 'navn', url: 'https://www.kartverket.no/' }, { hva: 'vinterski', url: 'https://ut.no/' }], kontrollert: '2026-12-31',
    topp: 1420, skiHoyde: [600, 1400], heng: { N: 20, Ø: 35 }, kjoretid: 2.4, varsomRegion: 9000,
    ...over,
  };
}

export const VARSEL: VarsomDag = {
  dato: I_DAG, fare: varslet(3), varselId: 1, nesteVarsel: TID, en: null,
  nb: {
    nivaNavn: '3 Betydelig',
    hovedbudskap: 'Eksempeltekst: her står hovedbudskapet fra Varsom, ordrett slik det er publisert.',
    nodvarsel: null,
    rad: ['Eksempeltekst: et råd fra Varsom.'],
    problemer: [{
      type: 'Fokksnø (mjuke flak)', arsak: 'Eksempeltekst om årsaken', sannsynlighet: 'Mulig', utloser: 'Liten tilleggsbelastning',
      storrelse: '2 - Middels', utbredelse: null, himmelretninger: ['N', 'NØ', 'Ø', 'SØ'], hoyde: { type: 'over', fra: 900 },
    }],
  },
};
