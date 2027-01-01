// The terrain scan as pixels. Pure, no MapLibre. What may be coloured comes from celleVisning() and nothing else,
// and a tap looks up its cell with the same function as the drawing, so number and colour can't differ.
import {
  CELLE_VENT, SVERIGE, celleRegion, celleSjanse, celleVisning,
  type Dato, type Fare, type Ferskhet, type VarsomFil,
} from '../contracts.ts';
import { SNO_DEKK, dempet, hullfarge, snofarge, type Tema } from '../stil/skala.ts';
import { iNett, nett, tilPiksel } from './utm33.ts';

const BREDDE = 1195, X0 = -75_000, Y0 = 8_000_000, KM = 1000;
export const MASKE_Z = 11;

export interface Indeks {
  antall: number;
  gts: Uint32Array; hoyde: Uint16Array; region: Uint16Array; retn: Uint8Array;
  /** cell number + 1 for each gts from gts0, 0 = no cell */
  oppslag: Int32Array; gts0: number;
}

/** celler-index.<versjon>.bin. Throws when it doesn't fit celler.json: then nothing is drawn. */
export function lesIndeks(buf: ArrayBuffer, antall: number): Indeks {
  if (!Number.isInteger(antall) || antall < 1 || buf.byteLength !== 9 * antall) {
    throw new Error(`cell index: ${buf.byteLength} bytes for ${antall} cells`);
  }
  const d = new DataView(buf);
  const gts = new Uint32Array(antall), hoyde = new Uint16Array(antall), region = new Uint16Array(antall);
  for (let i = 0; i < antall; i++) {
    gts[i] = d.getUint32(4 * i, true);
    hoyde[i] = d.getUint16(4 * antall + 2 * i, true);
    region[i] = d.getUint16(6 * antall + 2 * i, true);
    if (i > 0 && gts[i]! <= gts[i - 1]!) throw new Error('cell index is not ascending');
  }
  const gts0 = gts[0]!, lengde = gts[antall - 1]! - gts0 + 1;
  if (lengde > 5_000_000) throw new Error('cell index covers too much');
  const oppslag = new Int32Array(lengde);
  gts.forEach((g, i) => { oppslag[g - gts0] = i + 1; });
  return { antall, gts, hoyde, region, retn: new Uint8Array(buf.slice(8 * antall)), oppslag, gts0 };
}

/** Centre of a cell in EPSG:25833. */
export const celleSenter = (gts: number): [x: number, y: number] =>
  [(gts % BREDDE) * KM - 74_500, 7_999_500 - Math.floor(gts / BREDDE) * KM];

/** The cell that holds a point in EPSG:25833, or -1. */
export function celleVed(ix: Indeks, x: number, y: number): number {
  const kol = Math.floor((x - X0) / KM), rad = Math.floor((Y0 - y) / KM);
  if (kol < 0 || kol >= BREDDE || rad < 0) return -1;
  return (ix.oppslag[rad * BREDDE + kol - ix.gts0] ?? 0) - 1;
}

/** The region's danger that day. Sweden has none from Varsom. null = unknown region or day: no colour. */
export function fareFor(varsom: VarsomFil, region: number, dato: Dato): Fare | null {
  const id = celleRegion(region);
  if (id === SVERIGE) {
    return { status: 'utenfor-norge', niva: null, region: null, publisert: null, lenke: 'https://lavinprognoser.se/' };
  }
  return varsom.regioner.find((r) => r.id === id)?.dager.find((d) => d.dato === dato)?.fare ?? null;
}

const DEMPET = 128;
/** One day: per cell what to paint. 0 = nothing, else chance + 1, and 128 = broken up by the pattern. */
export interface CelleDag { indeks: Indeks; bytes: Uint8Array; maling: Uint8Array }

/** `bytes` is celler/<dato>.bin, `fare` the danger by region id for the same date. */
export function celleDag(indeks: Indeks, bytes: Uint8Array, fare: (region: number) => Fare | null, alt: Ferskhet): CelleDag {
  const N = indeks.antall;
  if (bytes.length !== 2 * N) throw new Error(`cell day: ${bytes.length} bytes for ${N} cells`);
  const maling = new Uint8Array(N);
  const farer = new Map<number, Fare | null>();
  for (let i = 0; i < N; i++) {
    const region = celleRegion(indeks.region[i]!);
    if (!farer.has(region)) farer.set(region, fare(region));
    const byte = bytes[i]! & (CELLE_VENT | 127);
    const vis = celleVisning(byte, farer.get(region)!, alt);
    if (vis !== 'ingen') maling[i] = (celleSjanse(byte)! + 1) | (vis === 'dempet' ? DEMPET : 0);
  }
  return { indeks, bytes, maling };
}

/** The cell under the centre of pixel (px, py) of tile z/x/y, or -1. */
export function celleIPiksel(ix: Indeks, z: number, x: number, y: number, px: number, py: number, g = nett(z, x, y)): number {
  return celleVed(ix, ...iNett(g, px + 0.5, py + 0.5));
}

/** The cell a tap hits, looked up in the tile zoom that is on screen. */
export function celleITrykk(ix: Indeks, lon: number, lat: number, z: number): number {
  const [px, py] = tilPiksel(lon, lat, z).map(Math.floor) as [number, number];
  return celleIPiksel(ix, z, Math.floor(px / 256), Math.floor(py / 256), px % 256, py % 256);
}

/**
 * The cell number of every pixel of a tile (-1 = none), kept for the tiles on screen: a new day then only recolours.
 * Same lookup as the tap.
 */
const husket = new WeakMap<Indeks, Map<string, Int32Array>>();
export function cellerIFlis(ix: Indeks, z: number, x: number, y: number): Int32Array {
  let fliser = husket.get(ix);
  if (!fliser) husket.set(ix, fliser = new Map());
  const nokkel = `${z}/${x}/${y}`;
  let ut = fliser.get(nokkel);
  if (!ut) {
    const g = nett(z, x, y);
    ut = new Int32Array(256 * 256);
    for (let py = 0; py < 256; py++) {
      for (let px = 0; px < 256; px++) ut[py * 256 + px] = celleIPiksel(ix, z, x, y, px, py, g);
    }
    fliser.set(nokkel, ut);
    if (fliser.size > 48) fliser.delete(fliser.keys().next().value!);         // 256 kB each
  }
  return ut;
}

/** Whether there is any cell in the tile, so we don't ask for masks over the sea. */
export const harCeller = (ix: Indeks, z: number, x: number, y: number): boolean => cellerIFlis(ix, z, x, y).some((i) => i >= 0);

function bilde(data: Uint8ClampedArray<ArrayBuffer>): ImageData {
  return typeof ImageData === 'function'
    ? new ImageData(data, 256, 256)
    : ({ data, width: 256, height: 256, colorSpace: 'srgb' } as unknown as ImageData);     // node, in tests
}

/**
 * One 256 px tile. Below zoom 11 whole cells. From 11 only the pixels set in `maske` (one byte per pixel of the zoom-11
 * tile that holds this one), and nothing at all without a mask: gentle and too steep ground is never painted zoomed in.
 */
export function flis(z: number, x: number, y: number, dag: CelleDag, maske: Uint8Array | null, tema: Tema): ImageData {
  const ut = new Uint8ClampedArray(256 * 256 * 4);
  if (z >= MASKE_Z && !maske) return bilde(ut);
  const celler = cellerIFlis(dag.indeks, z, x, y), hull = hullfarge(tema), dekk = Math.round(SNO_DEKK * 255);
  const farger = Array.from({ length: 96 }, (_, s) => snofarge(s, tema));
  const dz = Math.max(0, z - MASKE_Z), del = 2 ** dz;
  for (let py = 0; py < 256; py++) {
    for (let px = 0; px < 256; px++) {
      if (z >= MASKE_Z) {
        const mx = ((x % del) * 256 + px) >> dz, my = ((y % del) * 256 + py) >> dz;
        if (!maske![my * 256 + mx]) continue;
      }
      const i = celler[py * 256 + px]!;
      const m = i < 0 ? 0 : dag.maling[i]!;
      if (m === 0) continue;
      const apen = (m & DEMPET) !== 0 && dempet(px, py, z);
      const [r, gr, b] = apen ? hull : farger[(m & 127) - 1]!;
      const o = (py * 256 + px) * 4;
      ut[o] = r; ut[o + 1] = gr; ut[o + 2] = b; ut[o + 3] = apen ? 255 : dekk;
    }
  }
  return bilde(ut);
}
