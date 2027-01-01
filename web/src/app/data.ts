// Fetches the data files from our own host, refuses mixed runs, and makes sure nothing odd in them can look harmless.
import {
  FILER, KONTRAKT, type Fare, type Meta, type Prognose, type Sted, type StedDag, type Treff, type VarsomFil,
} from '../contracts.ts';
import { hentLagret, lagre } from './lager.ts';

export interface Data { meta: Meta; steder: Sted[]; prognose: Prognose; varsom: VarsomFil; treff: Treff }
export type Hent = (url: string, valg: RequestInit) => Promise<Response>;

/** The files arrived, but they don't belong together or can't be read. */
export class BlandetFeil extends Error {}

export async function les<T>(fil: string, cache: RequestCache, hent: Hent): Promise<T> {
  const svar = await hent(`${import.meta.env.BASE_URL}data/${fil}`, { cache, signal: AbortSignal.timeout(30_000) });
  if (!svar.ok) throw new Error(`${fil}: ${svar.status}`);
  return (await svar.json()) as T;
}

async function alle(cache: RequestCache, hent: Hent): Promise<Data> {
  const [meta, steder, prognose, varsom, treff] = await Promise.all([
    les<Meta>(FILER.meta, cache, hent),
    les<Sted[]>(FILER.steder, cache, hent),
    les<Prognose>(FILER.prognose, cache, hent),
    les<VarsomFil>(FILER.varsom, cache, hent),
    // Holds what is not proven about the numbers, so the page is not shown without it.
    les<Treff>(FILER.treff, cache, hent),
  ]);
  return { meta, steder, prognose, varsom, treff };
}

const sammeKjoring = ({ meta, prognose, varsom }: Data): boolean =>
  meta.kontrakt === KONTRAKT && prognose.kjort === meta.kjort && varsom.kjort === meta.kjort;

/** One run of the pipeline, or an error. Mixed files are fetched once more past the browser cache. */
export async function hentData(hent: Hent = (url, valg) => fetch(url, valg)): Promise<Data> {
  let data = await alle('no-cache', hent);
  if (!sammeKjoring(data)) data = await alle('reload', hent);
  if (!sammeKjoring(data)) throw new BlandetFeil('the files are from different runs');
  let renset: Data;
  try {
    renset = rens(data);
  } catch (e) {
    throw new BlandetFeil(String(e));
  }
  // Kept as it came, and only as a whole set that could be read.
  void lagre(SETT, data);
  return renset;
}

const SETT = 'sett';
/** How long a silent network is waited for before the saved set is shown meanwhile. */
export const VENT_MS = 8000;

/** The set saved at the last good fetch, checked like a fresh one. null = none that can be used. */
export async function hentLagretData(): Promise<Data | null> {
  try {
    const data = await hentLagret<Data>(SETT);
    return data && sammeKjoring(data) ? rens(data) : null;
  } catch {
    return null;
  }
}

/**
 * Network first. The saved set is shown when the network fails, or while it is still silent after `vent`; a later answer
 * replaces it. Never instead of a BlandetFeil: then the server answers, and the page is to be loaded again.
 */
export async function nettForst(vis: (data: Data, lagret: boolean) => void, hent?: Hent, vent = VENT_MS): Promise<void> {
  let ferdig = false;
  const klokke = setTimeout(() => {
    void hentLagretData().then((data) => { if (data && !ferdig) vis(data, true); });
  }, vent);
  try {
    const data = await hentData(hent);
    ferdig = true;
    vis(data, false);
  } catch (e) {
    const data = e instanceof BlandetFeil ? null : await hentLagretData();
    ferdig = true;
    if (!data) throw e;
    vis(data, true);
  } finally {
    clearTimeout(klokke);
  }
}

/** Only web addresses become links: a `javascript:` address in the data must never be clickable. */
export function webLenke(adresse: string | null): string | null {
  if (adresse === null) return null;
  try {
    return ['http:', 'https:'].includes(new URL(adresse).protocol) ? adresse : null;
  } catch {
    return null;
  }
}

const VARSOM = 'https://www.varsom.no/';
const REGOBS = 'https://www.regobs.no/';
const UTEN_NIVA = ['ikke-vurdert', 'utenfor-norge', 'mangler'];

/** A status or level we don't know is "mangler": not fetched, never read as low. */
function rensFare(fare: Fare): Fare {
  const lenke = webLenke(fare.lenke) ?? VARSOM;
  const medNiva = (fare.status === 'varslet' || fare.status === 'tendens') && [1, 2, 3, 4, 5].includes(fare.niva);
  if (medNiva || UTEN_NIVA.includes(fare.status)) return { ...fare, lenke };
  return { status: 'mangler', niva: null, region: fare.region ?? 0, publisert: null, lenke };
}

/** rangeringNa() trusts the pipeline's `rangering`, so a day without a readable warning has to lose it here. */
function rensDag(dag: StedDag): StedDag {
  const fare = rensFare(dag.fare);
  if (fare.status !== 'mangler' || !dag.rangering.rangert) return { ...dag, fare };
  return { ...dag, fare, rangering: { rangert: false, hvorforIkke: 'mangler-varsel' } };
}

export function rens(data: Data): Data {
  const { meta, steder, prognose, varsom, treff } = data;
  if (!Array.isArray(treff.pastander)) throw new Error('treff.pastander is not a list');
  // Read on every tick and in the footer, so a broken list is refused here and not halfway through a drawing.
  if (!Array.isArray(meta.kilder)) throw new Error('meta.kilder is not a list');
  return {
    ...data,
    // A miss with an address we can't use still stands in the list: we show our misses.
    treff: Array.isArray(treff.bom)
      ? { ...treff, bom: treff.bom.map((b) => ({ ...b, lenke: webLenke(b.lenke) ?? REGOBS })) } : treff,
    steder: steder.map((s) => ({
      ...s,
      anlegg: webLenke(s.anlegg),
      kilder: s.kilder.filter((k) => webLenke(k.url) !== null),
      hensyn: s.hensyn.map((h) => ({ ...h, url: webLenke(h.url) ?? '#' })),
      stengt: s.stengt.map((x) => ({ ...x, url: webLenke(x.url) ?? '#' })),
    })),
    prognose: {
      ...prognose,
      steder: Object.fromEntries(
        Object.entries(prognose.steder).map(([id, p]) => [id, { ...p, dager: p.dager.map(rensDag) }]),
      ),
    },
    varsom: {
      ...varsom,
      regioner: varsom.regioner.map((r) => ({ ...r, dager: r.dager.map((d) => ({ ...d, fare: rensFare(d.fare) })) })),
    },
  };
}
