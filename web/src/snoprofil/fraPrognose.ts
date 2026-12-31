// Phase 1: the profile is built from prognose.json. Three layers only: what the forecast file actually knows.
import type { Dato, ProfilDag, Sprik, StedPrognose } from '../contracts.ts';

export interface StripeData {
  dager: ProfilDag[];
  /** How much the weather forecasts disagree, per day in `dager`. ProfilDag has no field for it. */
  sprik: (Sprik | null)[];
}

/**
 * Layers from the ground up: old snow, older soft snow, new snow from the last 24 h.
 * `sale` is the total depth, so the layers always add up to it. `nysnoDag` is the next label and is not used.
 * No wind slab or crust layer is drawn: prognose.json doesn't say how thick they are.
 */
export function fraPrognose(prognose: StedPrognose, iDag: Dato): StripeData {
  const dager = prognose.dager.filter((d) => d.dato >= iDag);
  return {
    dager: dager.map((d): ProfilDag => {
      const { sale, losSno, nysno24 } = d;
      const felles = { dato: d.dato, prognose: d.dato > iDag, spenn: null };
      // Unknown is never 0: without the new snow we can't say what the top layer is.
      if (sale === null || losSno === null || nysno24 === null) return { ...felles, lag: null };
      const los = Math.min(losSno, sale);
      const nysno = Math.min(nysno24, los);
      return {
        ...felles,
        lag: [
          { type: 'gammel', cm: sale - los },
          { type: 'los', cm: los - nysno },
          { type: 'nysno', cm: nysno },
        ],
      };
    }),
    sprik: dager.map((d) => d.sprik),
  };
}
