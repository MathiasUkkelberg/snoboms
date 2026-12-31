// Links in what we publish. CLAUDE.md §7: no names, so no user pages and no personal blogs.

const PERSONVERTER = /(^|\.)(blogspot\.[a-z.]+|wordpress\.com|medium\.com|substack\.com|facebook\.com|instagram\.com|youtube\.com|youtu\.be|strava\.com|tiktok\.com|twitter\.com|x\.com|flickr\.com)$/;
const PERSONSTI = /\/(~[^/]+|users?|brukere?|profile?|profil|members?|medlem|authors?|forfatter)(\/|$)/i;
/** Peakbook addresses without a user in them. Everything else under peakbook.org/<something> is a user's page. */
const PEAKBOOK_UTEN_BRUKER = /^\/(?:(?:no|en)\/)?(?:tour|peakbook-element|peakbook-view|peakbook-area)\//;

/** Why this link may name a person, or null. */
export function personlenke(tekst) {
  let url;
  try {
    url = new URL(tekst);
  } catch {
    return 'not a readable address';
  }
  const vert = url.hostname.toLowerCase().replace(/^www\./, '');
  if (url.username || url.password) return 'user name before the host';
  if (PERSONVERTER.test(vert)) return 'personal page or blog';
  if (vert === 'peakbook.org' && !PEAKBOOK_UTEN_BRUKER.test(url.pathname)) return "a Peakbook user's page";
  if (PERSONSTI.test(url.pathname)) return 'a user or author page';
  if ([...url.searchParams.keys()].some((k) => /^(user|username|bruker|author)$/i.test(k))) return 'a user in the query';
  return null;
}

/** Every string in a JSON value, with the key it sits under (list items keep the key of the list). */
export function* strenger(verdi, nokkel = null) {
  if (typeof verdi === 'string') yield [nokkel, verdi];
  else if (Array.isArray(verdi)) for (const v of verdi) yield* strenger(v, nokkel);
  else if (verdi && typeof verdi === 'object') for (const [k, v] of Object.entries(verdi)) yield* strenger(v, k);
}

const LENKEFELT = new Set(['url', 'lenke', 'anlegg']);

/** Spec phase-1 §8.1, for published data: an address is allowed only as the value of url, lenke or anlegg. */
export function sjekkDataLenker(innhold) {
  const feil = [];
  for (const [nokkel, tekst] of strenger(innhold)) {
    if (LENKEFELT.has(nokkel)) {
      if (!/^https?:\/\/\S+$/.test(tekst)) feil.push(`"${nokkel}" is not an http(s) address: ${tekst.slice(0, 60)}`);
      else if (personlenke(tekst)) feil.push(`${personlenke(tekst)} in "${nokkel}"`);
    } else {
      const m = /(?:https?|wss?):\/\/([A-Za-z0-9.-]+)|^\/\/([A-Za-z0-9.-]+)/i.exec(tekst);
      if (m) feil.push(`an address (${m[1] ?? m[2]}) in "${nokkel}", allowed only in url, lenke and anlegg`);
    }
  }
  return feil;
}
