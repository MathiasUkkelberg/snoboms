// Style sheet section for phase 3: "Treffer vi?". The back-test and the regions are the fixture's computed numbers. Forecast
// hits, misses and the extra verdicts are made up to show the states: they are examples, not results.
import TREFF_FIL from '../../../tests/fixtures/web/normal/treff.json';
import type { Treff } from '../contracts.ts';
import { TrefferVi, TreffBom, TreffDagerFrem, TreffDommer } from './komponenter/Treff.tsx';
import { Del, Prove } from './stilark-del.tsx';

const FIL = TREFF_FIL as unknown as Treff;
const LENKE = 'https://www.regobs.no/';
const rad = (dagerFrem: number, n: number, andelRett: number | null, losSnoAvvikCm: number | null, losSnoDager: number) =>
  ({ dagerFrem, n, andelRett, losSnoAvvikCm, losSnoDager });

/** The first weeks: a back-test and nothing else. This is what people will see. */
const NESTEN_TOM: Treff = { ...FIL, varsler: [], bom: [] };
const FULL: Treff = {
  ...FIL,
  varsler: [rad(0, 212, 68, null, 40), rad(1, 190, 66, 2.1, 39), rad(3, 141, 61, 4.7, 37), rad(8, 58, 52, 9.4, 32)],
  bom: [
    { dato: '2027-02-13', varsletDato: '2027-02-10', sted: 'Eksempeltinden', sagt: 82, fore: 1, forklaring: { nb: 'Eksempel: det blåste mer enn varslet natta før.', en: 'Example: it blew harder than forecast the night before.' }, lenke: LENKE },
    { dato: '2027-02-09', varsletDato: '2027-02-09', sted: 'Østre Blåbærhøa med et svært langt navn', sagt: 28, fore: 5, forklaring: { nb: 'Eksempel: tekst uten engelsk.', en: null }, lenke: LENKE },
    { dato: '2027-02-02', varsletDato: '2027-02-01', sted: 'Eksempelregion', sagt: 71, fore: 2, forklaring: null, lenke: LENKE },
  ],
  pastander: [
    ...FIL.pastander.filter((p) => p.id !== 'le-side' && p.id !== 'blatur'),
    { id: 'le-side', dom: 'ikke-stottet', tekst: { nb: 'Eksempeltekst for en påstand som ikke holdt.', en: 'Example text for a claim that did not hold.' } },
    { id: 'blatur', dom: 'ikke-testet', tekst: { nb: 'Eksempeltekst for en påstand ingen har målt.', en: null } },
  ],
};
/** On the limits: 49 and 50 ratings, 6 and 7 days. */
const BLANDET = [rad(0, 50, 64, null, 7), rad(1, 49, null, 3.2, 7), rad(2, 50, 58, null, 6)];

export function Treffdeler() {
  return (
    <Del id="treff" navn="Treffer vi?">
      <Prove navn="De første ukene: bare testen på gamle vintre"><TrefferVi treff={NESTEN_TOM} /></Prove>
      <Prove navn="Full (varsler, bommer og de to siste dommene er oppdiktet)"><TrefferVi treff={FULL} /></Prove>
      <Prove navn="Blandet: 49/50 vurderinger, 6/7 dager"><TreffDagerFrem varsler={BLANDET} /></Prove>
      <Prove navn="Under 50 vurderinger på alle dager"><TreffDagerFrem varsler={[rad(0, 12, null, null, 3), rad(1, 9, null, null, 3)]} /></Prove>
      <Prove navn="Sjekket, men ingen klare bommer"><TreffBom bom={[]} varsler={BLANDET} /></Prove>
      <Prove navn="Treffandel vist, dommen ennå ikke felt (oppdiktet)"><TreffDommer pastander={FIL.pastander} varsler={FULL.varsler} /></Prove>
      <Prove navn="Alt tomt"><TrefferVi treff={{ ...FIL, bakprove: [], regioner: [], varsler: [], bom: [], pastander: [] }} /></Prove>
    </Del>
  );
}
