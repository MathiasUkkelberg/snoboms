// The language switch, and texts from the data that only exist in Norwegian.
import type { Tekst, VarsomDag, VarsomTekst } from '../../contracts.ts';
import { medSprak, sprak, t, velgTekst } from '../../i18n/index.ts';

/**
 * One link, written in the language it leads to. It loads the page again, so nothing keeps the old language. The address is
 * read again at the click: day, mode and filters change it without this being drawn anew.
 */
export function Sprakvelger() {
  const andre = sprak() === 'nb' ? 'en' : 'nb';
  const her = () => (typeof location === 'undefined' ? `?lang=${andre}` : medSprak(location.href, andre));
  return (
    <a class="sprakvelger" href={her()} lang={andre} hreflang={andre} onClick={(e) => e.currentTarget.setAttribute('href', her())}>
      {t(andre === 'en' ? 'sprak.en' : 'sprak.nb')}
    </a>
  );
}

/** A `Tekst` from the data. Without an English version the Norwegian one stands, marked as Norwegian. */
export function Fritekst({ tekst }: { tekst: Tekst }) {
  const valgt = velgTekst(tekst);
  if (!valgt.norsk) return <>{valgt.tekst}</>;
  return <><span lang="nb">{valgt.tekst}</span> <span class="paa-norsk">({t('sprak.paNorsk')})</span></>;
}

/** Varsom's own text in the page's language, else their Norwegian one, marked. We never translate it. */
export function varselTekst(dag: VarsomDag | null): { v: VarsomTekst | null; lang: 'nb' | undefined } {
  if (sprak() === 'nb') return { v: dag?.nb ?? null, lang: undefined };
  return dag?.en ? { v: dag.en, lang: undefined } : { v: dag?.nb ?? null, lang: 'nb' };
}
