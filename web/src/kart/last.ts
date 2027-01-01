// What the map fetches beyond the list's data, all from our own host. Nothing here may throw into the page.
import { FILER, type CellerMeta, type Dato, type Observasjon } from '../contracts.ts';
import { lesIndeks, type Indeks } from './flis.ts';

export type Hent = (url: string, valg?: RequestInit) => Promise<Response>;
const hentNett: Hent = (url, valg) => fetch(url, { ...valg, signal: AbortSignal.timeout(30_000) });

export const ROT = import.meta.env.BASE_URL;

/** A missing file: 404, or the HTML page some servers answer with in its place. */
const mangler = (svar: Response): boolean => svar.status === 404 || (svar.headers.get('content-type') ?? '').startsWith('text/html');

export type Skann =
  | { slag: 'klar'; meta: CellerMeta; indeks: Indeks }
  | { slag: 'ikkeKlar' | 'feil' | 'blandet' };

/** Fetch failed or a server error is `feil` (try again); a file that doesn't fit the others is `blandet`. */
export async function hentSkann(kjort: string, hent: Hent = hentNett): Promise<Skann> {
  try {
    const svar = await hent(`${ROT}data/${FILER.celler}`, { cache: 'no-cache' });
    if (mangler(svar)) return { slag: 'ikkeKlar' };
    if (!svar.ok) return { slag: 'feil' };
    let meta: CellerMeta;
    try {
      meta = (await svar.json()) as CellerMeta;
    } catch {
      return { slag: 'blandet' };
    }
    if (meta.kjort !== kjort || !/^[\w-]+$/.test(meta.versjon) || !Array.isArray(meta.dager)) return { slag: 'blandet' };
    const indeks = await hent(`${ROT}terreng/celler-index.${meta.versjon}.bin`);
    if (mangler(indeks)) return { slag: 'blandet' };
    if (!indeks.ok) return { slag: 'feil' };
    const buf = await indeks.arrayBuffer();
    try {
      return { slag: 'klar', meta, indeks: lesIndeks(buf, meta.antall) };
    } catch {
      return { slag: 'blandet' };
    }
  } catch {
    return { slag: 'feil' };
  }
}

export type DagSvar = { dato: Dato; bytes: Uint8Array } | { dato: Dato; bytes: null; slag: 'ikkeKlar' | 'feil' | 'blandet' };

/** celler/<dato>.bin, found by date. It has no run stamp of its own, so the run goes in the address. */
export async function hentDag(meta: CellerMeta, dato: Dato, hent: Hent = hentNett): Promise<DagSvar> {
  if (!meta.dager.includes(dato)) return { dato, bytes: null, slag: 'ikkeKlar' };
  try {
    const svar = await hent(`${ROT}data/${FILER.celleDag(dato)}?k=${encodeURIComponent(meta.kjort)}`);
    if (!svar.ok) return { dato, bytes: null, slag: 'feil' };
    const bytes = new Uint8Array(await svar.arrayBuffer());
    return bytes.length === 2 * meta.antall ? { dato, bytes } : { dato, bytes: null, slag: 'blandet' };
  } catch {
    return { dato, bytes: null, slag: 'feil' };
  }
}

/** A file that is only extra: null when it can't be had. */
export async function hentValgfri<T>(sti: string, hent: Hent = hentNett): Promise<T | null> {
  try {
    const svar = await hent(`${ROT}${sti}`, { cache: 'no-cache' });
    return svar.ok ? ((await svar.json()) as T) : null;
  } catch {
    return null;
  }
}

export const hentObs = async (): Promise<Observasjon[]> => {
  const fil = await hentValgfri<{ observasjoner?: unknown }>(`data/${FILER.obs}`);
  return Array.isArray(fil?.observasjoner) ? (fil.observasjoner as Observasjon[]) : [];
};

/** A 1-bit mask tile as one byte per pixel. null = no such tile, so nothing there is skiable. */
export async function hentMaske(url: string, signal?: AbortSignal): Promise<Uint8Array | null> {
  const svar = await fetch(url, { signal: signal ?? null });
  if (mangler(svar)) return null;
  if (!svar.ok) throw new Error(`mask ${svar.status}`);
  const bilde = await createImageBitmap(await svar.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const flate = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true })!;
  flate.drawImage(bilde, 0, 0);
  const rgba = flate.getImageData(0, 0, 256, 256).data;
  return Uint8Array.from({ length: 256 * 256 }, (_, i) => (rgba[4 * i]! > 127 ? 1 : 0));
}
