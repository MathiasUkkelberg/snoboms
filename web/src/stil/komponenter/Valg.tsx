// Mode, filters and what to say when a filter leaves nothing. The URL and the filtering itself belong to the app.
import type { Dato, Modus, StedType, Treff } from '../../contracts.ts';
import { t, type Nokkel } from '../../i18n/index.ts';

const MODUS: Record<Modus, { navn: Nokkel; om: Nokkel }> = {
  pudder: { navn: 'modus.pudder', om: 'modus.pudder.om' },
  blatur: { navn: 'modus.blatur', om: 'modus.blatur.om' },
  stormdag: { navn: 'modus.stormdag', om: 'modus.stormdag.om' },
  varfore: { navn: 'modus.varfore', om: 'modus.varfore.om' },
};
export const modusNavn = (modus: Modus): string => { const nokkel = MODUS[modus].navn; return t(nokkel); };

const varforeDom = (pastander: Treff['pastander']) => {
  const dom = pastander.find((p) => p.id === 'varfore')?.dom;
  return dom === 'bevist' || dom === 'lovende' ? dom : null;
};

/**
 * Vårføre is there from 1 March to September, and only when the test of it came out `lovende` or `bevist`. With no verdicts
 * at hand it is hidden.
 */
export function moduserFor(iDag: Dato, pastander: Treff['pastander'] = []): Modus[] {
  const maned = Number(iDag.slice(5, 7));
  const var_ = maned >= 3 && maned <= 8 && varforeDom(pastander) !== null;
  return var_ ? ['pudder', 'blatur', 'stormdag', 'varfore'] : ['pudder', 'blatur', 'stormdag'];
}

/** Where the percentage would have stood. A mode value is never a percentage. */
export const Utprovd = ({ modus }: { modus: Modus }) => (
  <p class="utprovd">{t('modus.merke', { modus: modusNavn(modus) })}</p>
);

/** SAFETY: Stormdag must never sound like shelter from avalanches. The line is fixed and can't be closed. */
export const StormdagLinje = () => <p class="stormdag-linje" data-tekst="modus.stormdag.fast">{t('modus.stormdag.fast')}</p>;

export function Modusvelger({ valgt, velg, iDag, pastander = [], moduser = moduserFor(iDag, pastander) }: {
  valgt: Modus; velg: (m: Modus) => void; iDag: Dato; pastander?: Treff['pastander']; moduser?: Modus[];
}) {
  const nokkel = MODUS[valgt].om;
  // Vårføre's own line says how far its test got, in the words "Treffer vi?" uses.
  const dom = valgt === 'varfore' ? varforeDom(pastander) : null;
  return (
    <div class="modus">
      <div class="valgrad" role="group" aria-label={t('modus.velg')}>
        {moduser.map((m) => <button key={m} type="button" aria-pressed={m === valgt} onClick={() => velg(m)}>{modusNavn(m)}</button>)}
      </div>
      <p class="liten">{t(nokkel)}{valgt !== 'pudder' && <> <strong>{t(dom === 'bevist' ? 'treff.dom.bevist' : dom === 'lovende' ? 'treff.dom.lovende' : 'modus.utprove')}.</strong></>}</p>
      {valgt === 'stormdag' && <StormdagLinje />}
    </div>
  );
}

export const KJORETIDER = [1, 2, 3, 5] as const;
export type FilterType = Exclude<StedType, 'bratt'>;            // steep lines have their own switch
export interface Filter { kjoretid: number | null; type: FilterType | null }

export function Filtre({ filter, endre }: { filter: Filter; endre: (f: Filter) => void }) {
  return (
    <div class="filtre">
      <fieldset>
        <legend>{t('filter.kjoretid')}</legend>
        <div class="valgrad">
          {[...KJORETIDER, null].map((h) => (
            <button key={String(h)} type="button" aria-pressed={h === filter.kjoretid} onClick={() => endre({ ...filter, kjoretid: h })}>
              {h === null ? t('filter.alle') : t('filter.innen', { n: h })}
            </button>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend>{t('filter.type')}</legend>
        <div class="valgrad">
          {([null, 'tur', 'heis'] as const).map((type) => (
            <button key={String(type)} type="button" aria-pressed={type === filter.type} onClick={() => endre({ ...filter, type })}>
              {type === null ? t('filter.alle') : t(`type.${type}`)}
            </button>
          ))}
        </div>
      </fieldset>
    </div>
  );
}

/** A filter that leaves nothing says which one, and offers to remove it. */
export function TomtFilter({ filter, endre }: { filter: Filter; endre: (f: Filter) => void }) {
  const { kjoretid: n, type } = filter;
  if (n === null && type === null) return null;
  const tekst = n !== null && type !== null ? t('filter.tomtBegge', { n, type: t(`type.${type}`) })
    : n !== null ? t('filter.tomtKjoretid', { n })
    : t('filter.tomtType', { type: t(`type.${type!}`) });
  return (
    <div class="tomt" role="status">
      <p>{tekst}</p>
      {n !== null && <button type="button" class="knapp" onClick={() => endre({ ...filter, kjoretid: null })}>{t('filter.fjernKjoretid')}</button>}
      {type !== null && <button type="button" class="knapp" onClick={() => endre({ ...filter, type: null })}>{t('filter.fjernType')}</button>}
    </div>
  );
}
