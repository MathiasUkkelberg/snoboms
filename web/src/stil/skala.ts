// The snow scale on the map: one blue hue in five steps, and everything kart/flis.ts needs to draw it.
// Pure, no DOM. The same colours are CSS variables --kart-1…5 in tokens.css (skala.test.ts keeps them equal).
import type { Sjanse } from '../contracts.ts';

export type Tema = 'lys' | 'mork';
export type Rgb = [number, number, number];

/**
 * A step starts at each of these. 53, 60 and 77 are also where the front page changes its words (svarNokkel), so the map and
 * the headline can't disagree. 40 sits in a gap between the calibration's steps.
 */
export const SNOGRENSER = [40, 53, 60, 77] as const;
/** 0 (lowest) … 4. */
export const snotrinn = (sjanse: Sjanse): number => SNOGRENSER.filter((g) => sjanse >= g).length;

// Lowest first. Light: dull slate to deep blue on a whitened hillshade. Dark: dull slate to ice blue on a near-black one.
const TRINN: Record<Tema, readonly Rgb[]> = {
  lys: [[141, 157, 177], [109, 147, 196], [61, 120, 189], [23, 85, 150], [6, 41, 90]],
  mork: [[91, 102, 117], [86, 121, 159], [90, 155, 224], [148, 198, 246], [227, 242, 255]],
};

export const snofarge = (sjanse: Sjanse, tema: Tema): Rgb => [...TRINN[tema][snotrinn(sjanse)]!] as Rgb;

/** Alpha of a coloured pixel over the hillshade (0–1). Enough terrain shows through, and the steps stay apart. */
export const SNO_DEKK = 0.85;

/** Paint for the hillshade raster layer. Without it the colours are not tested: a grey map hides the low steps. */
export const SKYGGE: Record<Tema, { 'raster-brightness-min': number; 'raster-brightness-max': number }> = {
  lys: { 'raster-brightness-min': 0.45, 'raster-brightness-max': 1 },
  mork: { 'raster-brightness-min': 0.03, 'raster-brightness-max': 0.3 },
};
/** Map background where there is no hillshade tile: the sea after SKYGGE. */
export const KARTBUNN: Record<Tema, string> = { lys: '#d0d0d0', mork: '#353535' };

/**
 * The `dempet` pattern (level 3 or rule 5): true = paint this pixel hullfarge(tema), fully opaque, instead of the snow colour.
 * A square checker, so it is never taken for the diagonal hatching of "Ikke vurdert". The holes mute the colour in both themes:
 * a slope with a warning can never look like more snow than one without.
 * x, y: pixel in the tile (256 divides by the period, so tiles join). Every 4 × 4 window has both kinds, so a single cell of a
 * few pixels still shows it. Below zoom 8 a cell is under 4 px, and the checker is 1 px.
 */
export function dempet(x: number, y: number, z: number): boolean {
  const rute = z >= 8 ? 1 : 0;
  return (((x >> rute) ^ (y >> rute)) & 1) === 1;
}
/** The page ground: white in light, near black in dark. */
export const hullfarge = (tema: Tema): Rgb => (tema === 'lys' ? [255, 255, 255] : [12, 17, 22]);
