// A page of text over the front page, opened from the hash like a place page: the way back, the heading that gets the focus,
// and what it is about. "Treffer vi?" now; "Om og sikkerhet" in Phase 4.
import type { ComponentChildren } from 'preact';
import { t } from '../i18n/index.ts';

export interface TekstsideProps {
  tittel: string;
  tilbake: () => void;
  children: ComponentChildren;
}

export function Tekstside({ tittel, tilbake, children }: TekstsideProps) {
  return (
    <article class="tekstside" aria-labelledby="side-navn">
      <button type="button" class="knapp side-tilbake" onClick={tilbake}>{t('side.tilbake')}</button>
      <h1 id="side-navn" tabIndex={-1}>{tittel}</h1>
      {children}
    </article>
  );
}
