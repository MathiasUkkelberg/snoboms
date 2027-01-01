// The files beyond the front page's own: the days ahead, observations and a place's snow profile. They are fetched after the
// page is drawn and may fail alone: null = not to be had. Another run than the rest is the same as not there.
import { useEffect, useState } from 'preact/hooks';
import { FILER, type Lag, type ObsFil, type Observasjon, type OmraderFil, type Omrade, type Profil } from '../contracts.ts';
import { les, webLenke, type Hent } from './data.ts';
import { hentLagret, lagre } from './lager.ts';

const hentNett: Hent = (url, valg) => fetch(url, valg);

async function sammeKjoring<T extends { kjort: string }>(fil: string, kjort: string, hent: Hent): Promise<T | null> {
  try {
    let svar = await les<T>(fil, 'no-cache', hent);
    if (svar.kjort !== kjort) svar = await les<T>(fil, 'reload', hent);
    if (svar.kjort !== kjort) return null;
    void lagre(fil, svar);
    return svar;
  } catch {
    // No network: the copy from last time, if it belongs to the run that is shown.
    const gammel = await hentLagret<T>(fil);
    return gammel?.kjort === kjort ? gammel : null;
  }
}

export async function hentOmrader(kjort: string, hent: Hent = hentNett): Promise<Omrade[] | null> {
  const fil = await sammeKjoring<OmraderFil>(FILER.omrader, kjort, hent);
  const ok = Array.isArray(fil?.omrader) && fil.omrader.every((o) =>
    typeof o?.navn === 'string' && Array.isArray(o.dager) && o.dager.every((d) => typeof d?.dato === 'string'));
  return ok ? fil!.omrader : null;
}

/** Only observations we can draw, and only web addresses as links. */
export async function hentObservasjoner(kjort: string, hent: Hent = hentNett): Promise<Observasjon[] | null> {
  const fil = await sammeKjoring<ObsFil>(FILER.obs, kjort, hent);
  if (!Array.isArray(fil?.observasjoner)) return null;
  return fil.observasjoner
    .filter((o) => webLenke(o?.lenke ?? null) !== null && Array.isArray(o.naer) && !Number.isNaN(Date.parse(o.tid)))
    .map((o) => ({ ...o, fore: [1, 2, 3, 4, 5].includes(o.fore as number) ? o.fore : null }));
}

const LAG: readonly Lag[] = ['nysno', 'los', 'vindpakket', 'skare', 'gammel'];
const tallet = (x: unknown): boolean => typeof x === 'number' && Number.isFinite(x);

export async function hentProfil(id: string, kjort: string, hent: Hent = hentNett): Promise<Profil | null> {
  const fil = await sammeKjoring<Profil>(FILER.profil(encodeURIComponent(id)), kjort, hent);
  const ok = fil?.id === id && Array.isArray(fil.dager) && fil.dager.every((d) =>
    /^\d{4}-\d{2}-\d{2}$/.test(d?.dato) &&
    (d.lag === null || (Array.isArray(d.lag) && d.lag.every((l) => LAG.includes(l?.type) && tallet(l.cm)))) &&
    (d.spenn === null || (Array.isArray(d.spenn) && d.spenn.every(tallet))));
  return ok ? fil : null;
}

/**
 * undefined = on its way. `nokkel` says what is wanted: an answer to an earlier question is never shown for a later one.
 * A file that couldn't be had is asked for again when the network is back.
 */
export function useEkstra<T>(nokkel: string, hent: () => Promise<T | null>): T | null | undefined {
  const [svar, sett] = useState<{ nokkel: string; verdi: T | null } | null>(null);
  const [forsok, settForsok] = useState(0);
  const verdi = svar?.nokkel === nokkel ? svar.verdi : undefined;
  useEffect(() => {
    let gjelder = true;
    void hent().then((v) => { if (gjelder) sett({ nokkel, verdi: v }); });
    return () => { gjelder = false; };
    // `hent` is a new function every time; the key says when the question changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nokkel, forsok]);
  useEffect(() => {
    if (verdi !== null) return;
    const igjen = () => settForsok((n) => n + 1);
    window.addEventListener('online', igjen);
    return () => window.removeEventListener('online', igjen);
  }, [verdi]);
  return verdi;
}
