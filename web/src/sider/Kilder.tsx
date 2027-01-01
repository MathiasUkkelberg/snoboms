// Footer, under the SAFETY rule 10 line: the way to "Treffer vi?", credit for the warnings, and where the numbers come from with their age.
import type { Meta } from '../contracts.ts';
import { finnes, t, tidspunkt } from '../i18n/index.ts';
import { TREFFER_VI } from '../app/url.ts';

// The address in the credit text that OpenStreetMap wants as a link.
const OSM = 'openstreetmap.org/copyright';

export function Kilder({ meta, kreditering }: { meta: Meta; kreditering: string }) {
  const [foran, ...etter] = t('kilder.kreditering').split(OSM);
  return (
    <>
      <p class="treff-lenke"><a href={`#${TREFFER_VI}`}>{t('treff.tittel')}</a></p>
      <p lang="nb">{kreditering}</p>
      <h2>{t('kilder.overskrift')}</h2>
      <ul>
        {meta.kilder.map((k) => {
          const nokkel = `kilder.${k.id}`;
          // A source the interface has no name for isn't one the numbers on this page come from.
          if (!finnes(nokkel)) return null;
          return (
            <li key={k.id}>
              {`${t(nokkel)}, ${k.hentet ? t('kilder.hentet', { tid: tidspunkt(k.hentet) }) : t('kilder.aldri')}`}
            </li>
          );
        })}
      </ul>
      <p>
        {foran}
        {etter.length > 0 && (
          <>
            <a href="https://www.openstreetmap.org/copyright">{OSM}</a>
            {etter.join(OSM)}
          </>
        )}
      </p>
    </>
  );
}
