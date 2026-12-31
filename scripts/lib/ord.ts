// SAFETY rule 1 as a word test (spec §9). Used by check:ord on source text and by Playwright on the rendered page.
export const FORBUDT = [
  'trygg', 'trygt', 'sikker', 'risikofri', 'ufarlig', 'farefri', 'stabil', 'grønt lys',
  'safe', 'secure', 'stable', 'harmless', 'risk-free', 'green light',
  '✓', '✔', '✅',
] as const;

/** Exact texts allowed for one key. Only the advisor adds lines (scripts/ord-tillatt.json). */
export type Tillatt = Record<string, string[]>;
export interface Tekstbit { tekst: string; nokkel: string | null; sitat: boolean; hvor: string }

export const ren = (t: string): string => t.normalize('NFC').replace(/\s+/g, ' ').trim();

export function forbudteOrd(tekst: string): string[] {
  const t = ren(tekst).toLowerCase();
  return FORBUDT.filter((ord) => t.includes(ord));
}

/** `sitater` are the official texts from varsom.json: the only thing an element with data-sitat may contain. */
export function sjekkTekster(biter: Tekstbit[], tillatt: Tillatt, sitater: ReadonlySet<string> = new Set()): string[] {
  const feil: string[] = [];
  for (const b of biter) {
    const tekst = ren(b.tekst);
    if (b.sitat) {
      if (!sitater.has(tekst)) feil.push(`${b.hvor}: data-sitat text is not in varsom.json: "${tekst.slice(0, 80)}"`);
      continue;
    }
    if (b.nokkel && tillatt[b.nokkel]?.includes(tekst)) continue;
    const funn = forbudteOrd(tekst);
    if (funn.length) feil.push(`${b.hvor}: ${funn.join(', ')} in "${tekst.slice(0, 80)}"`);
  }
  return feil;
}

/**
 * Everything a reader or a screen reader can meet in a document. Self-contained on purpose:
 * Playwright sends this function into the browser, so it must not use anything outside itself.
 */
export function samleTekst(dok?: Document): Tekstbit[] {
  const d = dok ?? document;
  const biter: Tekstbit[] = [];
  const merket = '[data-tekst],[data-sitat="varsom"]';
  const les = (n: Node): string => {
    if (n.nodeType === 3) return n.textContent ?? '';
    if (n.nodeType !== 1) return '';
    const el = n as Element;
    if (['SCRIPT', 'STYLE', 'TEMPLATE'].includes(el.tagName) || el.matches(merket)) return ' ';
    const inni = Array.from(el.childNodes).map(les).join('');
    return ['A', 'ABBR', 'B', 'EM', 'I', 'SPAN', 'STRONG', 'SUB', 'SUP', 'SMALL'].includes(el.tagName) ? inni : ` ${inni} `;
  };
  if (d.body) biter.push({ tekst: les(d.body), nokkel: null, sitat: false, hvor: 'page text' });
  for (const el of Array.from(d.querySelectorAll(merket))) {
    biter.push({
      tekst: el.textContent ?? '',
      nokkel: el.getAttribute('data-tekst'),
      sitat: el.getAttribute('data-sitat') === 'varsom',
      hvor: `<${el.tagName.toLowerCase()}>`,
    });
  }
  const title = d.querySelector('title')?.textContent;
  if (title) biter.push({ tekst: title, nokkel: null, sitat: false, hvor: '<title>' });
  const attr = ['aria-label', 'aria-description', 'aria-roledescription', 'aria-valuetext', 'alt', 'title', 'placeholder'];
  for (const el of Array.from(d.querySelectorAll('*'))) {
    for (const a of attr) {
      const v = el.getAttribute(a);
      if (v) biter.push({ tekst: v, nokkel: null, sitat: false, hvor: `<${el.tagName.toLowerCase()} ${a}>` });
    }
    const navn = el.getAttribute('name') ?? el.getAttribute('property') ?? '';
    const innhold = el.getAttribute('content');
    if (el.tagName === 'META' && innhold && /^(description$|og:|twitter:)/.test(navn)) {
      biter.push({ tekst: innhold, nokkel: null, sitat: false, hvor: `<meta ${navn}>` });
    }
  }
  return biter;
}
