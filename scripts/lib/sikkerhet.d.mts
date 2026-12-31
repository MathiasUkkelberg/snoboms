// Types for the parts of sikkerhet.mjs that TypeScript files use.
export function krav(
  type: string, fare: { status: string; niva: number | null }, stengt: boolean, sjanse: number | null,
): { rangert: true; faktor: number } | { rangert: false; hvorforIkke: string };
export function stengtDag(perioder: { fra: string; til: string }[], dato: string): boolean;
export function sjekkSikkerhet(mappe: string): { feil: string[]; testet: number; celler: Set<string>; vent: Set<string> };
export const CELLER: string[];
export const VENT: string[];
