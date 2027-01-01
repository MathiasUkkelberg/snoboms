// The view in the address: day, list or map, mode and filters in the query, a place page, "Treffer vi?" or "Om og sikkerhet" in the hash. A link opens the same
// view. The last mode and filters are remembered on the device for a visit without any of this. Nothing else is stored.
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { Modus } from '../contracts.ts';
import type { Vis } from '../stil/komponenter/Smatt.tsx';
import { KJORETIDER, type Filter } from '../stil/komponenter/Valg.tsx';

/** The hash of "Treffer vi?". No place may have this id. */
export const TREFFER_VI = 'treffer-vi';
/** The hash of "Om og sikkerhet". No place may have this id either. */
export const OM = 'om';

export interface Valg {
  /** As written: a date or "helg", checked against the data where it is used. */
  dag: string | null;
  vis: Vis;
  /** As written: which modes there are depends on the season. */
  modus: string | null;
  /** `type=bratt` is ignored: steep lines are switched on by hand, every time. */
  filter: Filter;
}

export function lesValg(sok: string): Valg {
  const q = new URLSearchParams(sok);
  const type = q.get('type');
  return {
    dag: q.get('dag'),
    vis: q.get('vis') === 'kart' ? 'kart' : 'liste',
    modus: q.get('modus'),
    filter: {
      kjoretid: KJORETIDER.find((h) => String(h) === q.get('kjoretid')) ?? null,
      type: type === 'tur' || type === 'heis' ? type : null,
    },
  };
}

const HUSKET = ['modus', 'kjoretid', 'type'] as const;
const LAGER = 'snoboms.valg';

/** The query with what was remembered, or null when the link says something itself: a shared view is shown as it was sent. */
export function medHusket(sok: string, hash: string, husket: string | null): string | null {
  const q = new URLSearchParams(sok);
  if (hash || !husket || ['dag', 'vis', ...HUSKET].some((n) => q.has(n))) return null;
  const gammel = new URLSearchParams(husket);
  let noe = false;
  for (const navn of HUSKET) {
    const verdi = gammel.get(navn);
    if (verdi !== null && /^[a-z0-9]+$/.test(verdi)) {
      q.set(navn, verdi);
      noe = true;
    }
  }
  return noe ? `?${q}` : null;
}

/** Storage can be switched off or full. The page works the same without it. */
const lager = {
  les: (): string | null => { try { return localStorage.getItem(LAGER); } catch { return null; } },
  skriv: (verdi: string): void => { try { localStorage.setItem(LAGER, verdi); } catch { /* not remembered */ } },
};

const adresse = (sok: string, hash: string): string => `${location.pathname}${sok}${hash}`;

export interface UrlValg extends Valg {
  velgDag: (dag: string) => void;
  velgVis: (vis: Vis) => void;
  velgModus: (modus: Modus) => void;
  velgFilter: (filter: Filter) => void;
}

export function useUrl(): UrlValg {
  const [sok, sett] = useState(() => {
    const husket = medHusket(location.search, location.hash, lager.les());
    if (husket !== null) history.replaceState(history.state, '', adresse(husket, location.hash));
    return location.search;
  });
  const na = useRef(sok);
  // History only opens and closes the place page. The choices made since then stand, also after "back".
  useEffect(() => {
    const behold = () => history.replaceState(history.state, '', adresse(na.current, location.hash));
    window.addEventListener('popstate', behold);
    return () => window.removeEventListener('popstate', behold);
  }, []);
  const skriv = useCallback((nye: Record<string, string | null>) => {
    const ny = new URL(location.href);
    for (const [navn, verdi] of Object.entries(nye)) {
      if (verdi === null) ny.searchParams.delete(navn);
      else ny.searchParams.set(navn, verdi);
    }
    history.replaceState(history.state, '', ny);
    na.current = ny.search;
    sett(ny.search);
    if (HUSKET.some((n) => n in nye)) {
      const q = new URLSearchParams();
      for (const navn of HUSKET) {
        const verdi = ny.searchParams.get(navn);
        if (verdi !== null) q.set(navn, verdi);
      }
      lager.skriv(q.toString());
    }
  }, []);
  const velg = useMemo(() => ({
    velgDag: (dag: string) => skriv({ dag }),
    // The defaults (list, Pudder, no filter) are not written.
    velgVis: (v: Vis) => skriv({ vis: v === 'kart' ? v : null }),
    velgModus: (m: Modus) => skriv({ modus: m === 'pudder' ? null : m }),
    velgFilter: (f: Filter) => skriv({ kjoretid: f.kjoretid === null ? null : String(f.kjoretid), type: f.type }),
  }), [skriv]);
  return { ...lesValg(sok), ...velg };
}

/** Where the reader was when a place page was opened, to bring them back there. */
export interface Apner { lenke: HTMLElement; y: number }

export interface Side {
  /** The hash as written: it is a page only when it names one. */
  id: string | null;
  apner: { current: Apner | null };
  lukk: () => void;
}

const lesHash = (): string | null => location.hash.slice(1) || null;

export function useSide(erSide: (id: string) => boolean): Side {
  const [id, sett] = useState(lesHash);
  const apner = useRef<Apner | null>(null);
  const finnes = useRef(erSide);
  finnes.current = erSide;
  useEffect(() => {
    // The page puts the reader back itself: the browser would do it before the list is shown again.
    history.scrollRestoration = 'manual';
    const les = () => sett(lesHash());
    // A link to a page opens it. Followed by the browser, a link to a place would scroll to the card first.
    const trykk = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const lenke = (e.target as Element).closest?.<HTMLElement>('a[href^="#"]');
      const mal = lenke?.getAttribute('href')?.slice(1);
      if (!lenke || !mal || !finnes.current(mal)) return;
      e.preventDefault();
      const apen = lesHash();
      // The footer's link on the page it leads to: back to its top, nothing new in history.
      if (apen === mal) {
        window.scrollTo(0, 0);
        document.getElementById('side-navn')?.focus({ preventScroll: true });
        return;
      }
      // Opened over another page, "back to the list" still goes to the list (lukk), and the browser's back to that page.
      const overSide = apen !== null && finnes.current(apen);
      if (!overSide) apner.current = { lenke, y: window.scrollY };
      history.pushState({ side: !overSide }, '', adresse(location.search, `#${mal}`));
      sett(mal);
    };
    window.addEventListener('popstate', les);
    window.addEventListener('hashchange', les);
    document.addEventListener('click', trykk);
    return () => {
      window.removeEventListener('popstate', les);
      window.removeEventListener('hashchange', les);
      document.removeEventListener('click', trykk);
    };
  }, []);
  const lukk = useCallback(() => {
    if ((history.state as { side?: boolean } | null)?.side) history.back();
    else {
      history.replaceState(null, '', adresse(location.search, ''));
      sett(null);
    }
  }, []);
  return { id, apner, lukk };
}
