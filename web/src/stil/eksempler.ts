// Made-up examples for the style sheet and the component tests. None of this is real snow, real places or a real warning.
import type { Fare, Faregrad, Lag, Observasjon, Omrade, OmradeDag, Profil, ProfilDag, Sted, StedDag, StedPrognose, VarsomDag } from '../contracts.ts';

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
    grunner: [{ kode: 'NYSNO', retning: 'for', tall: 21 }, { kode: 'VINDSKADE', retning: 'mot', tall: 9, siden: '2026-12-30', vindFra: 'V' }],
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

// ── Full profiles (profil/<id>.json), ski day I_DAG. One row per day: [old base, wind slab, crust, older soft, new]; null = missing.
export const DAGER_PROFIL = ['2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29', '2026-12-30', ...DAGER];
type Rad = [number, number, number, number, number] | null;

export function profil(rader: Rad[], spenn: (i: number, sum: number) => [number, number] | null = (i, s) => [s - (i - 6) * 2, s + (i - 6) * 3]): Profil {
  const typer: Lag[] = ['gammel', 'vindpakket', 'skare', 'los', 'nysno'];
  return {
    id: 'eks-1', kjort: TID,
    dager: rader.map((r, i): ProfilDag => {
      const prognose = i > 6;
      const lag = r === null ? null : typer.map((type, j) => ({ type, cm: r[j]! }));
      const sum = r === null ? 0 : r.reduce((a, b) => a + b, 0);
      return { dato: DAGER_PROFIL[i]!, prognose, lag, spenn: prognose && r !== null ? spenn(i, sum) : null };
    }),
  };
}

export const FULLE = {
  /** A storm: snow falls, wind packs it, new snow again. */
  storm: profil([
    [88, 0, 0, 6, 0], [88, 0, 0, 6, 3], [88, 0, 0, 8, 14], [90, 0, 0, 20, 18], [92, 9, 0, 22, 4], [94, 14, 0, 12, 0], [96, 14, 0, 10, 2],
    [97, 13, 0, 11, 7], [99, 12, 0, 16, 15], [102, 11, 0, 28, 6], [104, 14, 0, 22, 0], [105, 14, 0, 18, 0], [106, 12, 0, 16, 5],
    [108, 12, 0, 19, 8], [109, 11, 0, 25, 3],
  ]),
  /** Rain, then a crust, then new snow on top of it. */
  regn: profil([
    [70, 0, 0, 22, 4], [71, 0, 0, 24, 6], [73, 0, 0, 27, 3], [90, 0, 0, 5, 0], [86, 0, 1, 0, 0], [85, 0, 1, 0, 0], [84, 0, 1, 0, 3],
    [84, 0, 1, 3, 9], [85, 0, 1, 11, 6], [86, 4, 1, 12, 0], [87, 4, 1, 10, 0], [87, 4, 1, 9, 4], [88, 4, 1, 12, 10], [89, 4, 1, 20, 2],
    [90, 4, 1, 18, 0],
  ]),
  /** More soft snow than the scale holds. */
  dyp: profil([
    [210, 0, 0, 20, 12], [214, 0, 0, 30, 20], [220, 6, 0, 40, 24], [228, 8, 0, 52, 30], [236, 8, 0, 70, 18], [242, 8, 0, 76, 6],
    [246, 8, 0, 70, 10], [250, 8, 0, 72, 25], [255, 8, 0, 86, 14], [262, 8, 0, 80, 0], [266, 8, 0, 66, 0], [268, 8, 0, 56, 0],
    [270, 8, 0, 48, 4], [272, 8, 0, 46, 6], [273, 8, 0, 44, 0],
  ]),
  /** Days without data, and forecast days without a range. */
  hull: profil([
    null, null, [60, 0, 0, 12, 4], [61, 0, 0, 14, 5], null, [66, 5, 0, 10, 0], [66, 5, 0, 9, 3], [67, 5, 0, 11, 6], [68, 5, 0, 15, 8],
    [69, 5, 0, 20, 0], null, null, [70, 5, 0, 14, 2], null, null,
  ], () => null),
};

// ── Areas (omrader.json)
export function omrade(region: number, navn: string, retning: Omrade['retning'], besteDag: string | null, dager: Partial<OmradeDag>[] = []): Omrade {
  return {
    region, navn, antall: 12, retning, besteDag,
    dager: DAGER.map((dato, i) => ({ dato, sjanse: 50, nysno: [0, 2, 1, 4, 17, 9, 0, 0, 0][i]!, vind: 5, temp: -8, regn: false, sprik: 'enig' as const, vent: null, ...dager[i] })),
  };
}

export const OMRADER: Omrade[] = [
  omrade(9000, 'Eksempelfjella', 'bedre', DAGER[4]!),
  omrade(9100, 'Blåsedalen', 'verre', DAGER[1]!, [{ vind: 7 }, { vind: 12 }, { temp: 2, regn: true, vent: 'regn-pa-sno' }, { temp: 3, regn: true, vent: 'regn-pa-sno' }, {}, { sprik: 'mye' }]),
  omrade(9001, 'Sverige', 'likt', null, [{ nysno: 0 }, { nysno: 0 }, { nysno: 0 }, { nysno: 1 }, { nysno: 0 }, { nysno: 0 }, { nysno: 0 }]),
  omrade(9200, 'Hullheia', null, null, [{ nysno: null }, {}, { nysno: null, vind: null, temp: null }, { nysno: 22, vind: null, vent: 'nysno-og-vind' }, { vent: 'nysno-og-vind' }]),
];

export const OBS: Observasjon[] = [
  {
    id: 1, tid: '2026-12-31T11:00:00Z', lat: 62.8, lon: 9.1, hoyde: 940, region: 9000, fore: 4, overflate: 'Mye tørr løssnø (10-30cm)',
    nysno24: 8, snodybde: 90, lenke: 'https://www.regobs.no/', naer: [{ sted: 'eks-1', km: 0.6 }],
  },
  {
    id: 2, tid: '2026-12-30T13:30:00Z', lat: 62.8, lon: 9.2, hoyde: null, region: 9000, fore: null, overflate: null, nysno24: null,
    snodybde: null, lenke: 'https://www.regobs.no/', naer: [{ sted: 'eks-1', km: 6.2 }],
  },
];
