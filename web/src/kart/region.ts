// What the map knows about a region from its outline: which one a point is in, and the hatching of those not assessed.
// Pure, no MapLibre.
import type { Dato, VarsomFil } from '../contracts.ts';
import { hullfarge, type Rgb, type Tema } from '../stil/skala.ts';
import { fareFor } from './flis.ts';

export interface Region { id: number; navn: string; punkt: [number, number] }
type Ring = [number, number][];
export interface Regionfil {
  features: { properties: Region; geometry: { type: 'Polygon'; coordinates: Ring[] } | { type: 'MultiPolygon'; coordinates: Ring[][] } }[];
}

/** Even-odd over all the rings, so a hole counts as outside. */
function iRinger(ringer: Ring[], lon: number, lat: number): boolean {
  let inne = false;
  for (const ring of ringer) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i]!, [bx, by] = ring[j]!;
      if ((ay > lat) !== (by > lat) && lon < ax + ((lat - ay) / (by - ay)) * (bx - ax)) inne = !inne;
    }
  }
  return inne;
}

/** The region whose outline holds the point, or null. The outlines are the ones drawn on the map. */
export function regionVed(fil: Regionfil, lon: number, lat: number): Region | null {
  return fil.features.find(({ geometry: g }) => (g.type === 'Polygon'
    ? iRinger(g.coordinates, lon, lat) : g.coordinates.some((p) => iRinger(p, lon, lat))))?.properties ?? null;
}

/** The regions with no level that day: "Ikke vurdert", Sweden included. "Could not be fetched" is something else. */
export const ikkeVurderte = (fil: Regionfil, varsom: VarsomFil, dato: Dato): number[] => fil.features
  .map((f) => f.properties.id)
  .filter((id) => {
    const status = fareFor(varsom, id, dato)?.status;
    return status === 'ikke-vurdert' || status === 'utenfor-norge';
  });

/** Side of the hatch tile in image pixels (drawn at pixel ratio 2). */
export const SKRAVUR = 24;
/**
 * The hatching over a not-assessed region: thin diagonal stripes, the same way as on the badge, a dark and a light line side
 * by side so that they show on every snow step and on bare terrain. Three quarters stay open, so the snow colour is read.
 */
export function skravur(tema: Tema): { width: number; height: number; data: Uint8Array } {
  const data = new Uint8Array(SKRAVUR * SKRAVUR * 4);
  const blekk: Rgb = tema === 'lys' ? [11, 17, 23] : [238, 243, 247];
  for (let y = 0; y < SKRAVUR; y++) {
    for (let x = 0; x < SKRAVUR; x++) {
      const d = (x - y + SKRAVUR) % SKRAVUR;
      if (d < 6) data.set([...(d < 3 ? blekk : hullfarge(tema)), 190], (y * SKRAVUR + x) * 4);
    }
  }
  return { width: SKRAVUR, height: SKRAVUR, data };
}
