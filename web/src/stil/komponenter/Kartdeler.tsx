// The small pieces of the map: region badge, place symbols, legend, layer switches and notices.
import { Fragment } from 'preact';
import type { Dato, Fare, Modus, StedType, Tid } from '../../contracts.ts';
import { dagNavn, t, tidspunkt } from '../../i18n/index.ts';
import { dempet, SNOGRENSER, snotrinn } from '../skala.ts';
import { erForeldet, Rute, tittel } from './Faremerke.tsx';
import { Bryter, Klokke, Melding } from './Smatt.tsx';
import './kart.css';

/** The official level of a region, always on the map beside the colours. Official colours only through Rute. */
export function Regionmerke({ region, navn, fare, dato, iDag, visNavn = false, gammel = false, velg, foreldet = false }: {
  region: number; navn: string; fare: Fare; dato: Dato; iDag: Dato; visNavn?: boolean; gammel?: boolean; velg?: () => void;
  /** Data over 30 h old: no level, no colour. */
  foreldet?: boolean;
}) {
  const ute = erForeldet(fare, foreldet);
  const niva = !ute && (fare.status === 'varslet' || fare.status === 'tendens') ? fare.niva : null;
  const linjer = ute ? [t('kart.merke.gammelt')] : [
    fare.status === 'tendens' ? t('fare.tendens', { n: fare.niva }) : null,
    niva !== null && niva >= 4 ? t('kart.merke.ikke', { dag: dagNavn(dato, iDag) }) : null,
    fare.status === 'ikke-vurdert' || fare.status === 'utenfor-norge' ? t('fare.ikkeVurdert') : null,
    niva === null && fare.status !== 'ikke-vurdert' && fare.status !== 'utenfor-norge' ? t('fare.mangler') : null,
    gammel ? t('kart.merke.gammelt') : null,
  ].filter(Boolean);
  // WCAG 2.5.3: the name of a badge button starts with exactly what is written on it, in the same order.
  const synlig = [niva ?? (fare.status === 'mangler' ? '!' : null), visNavn ? navn : null, ...linjer].filter((x) => x !== null).join(' ');
  const felles = {
    class: `faremerke fm-liten${gammel ? ' fm-liten-gammel' : ''}`,
    'data-fare': ute ? 'foreldet' : fare.status, 'data-region': region, 'data-niva': niva ?? undefined,
    'aria-label': `${synlig}${synlig && '. '}${visNavn ? '' : `${navn}: `}${tittel(fare, foreldet)}`,
  };
  const innhold = (
    <>
      <Rute fare={fare} foreldet={foreldet} />{' '}
      {(visNavn || linjer.length > 0) && (
        <span class="fm-liten-tekst">
          {visNavn && <span>{navn}</span>}
          {linjer.map((l) => <Fragment key={l}>{' '}<strong>{l}</strong></Fragment>)}
        </span>
      )}
    </>
  );
  return velg
    ? <button type="button" onClick={velg} {...felles}>{innhold}</button>
    : <div role="img" {...felles}>{innhold}</div>;
}

export interface Stripemerke { region: number; navn: string; fare: Fare }

/** One group per status and level. Highest level first, a published level before a tendency, then "could not be fetched". */
function gruppe(fare: Fare, foreldet: boolean): { nokkel: string; rang: number } {
  if (erForeldet(fare, foreldet)) return { nokkel: 'foreldet', rang: 6 };
  if (fare.status === 'varslet' || fare.status === 'tendens') {
    return { nokkel: `${fare.status}-${fare.niva}`, rang: fare.niva * 10 + (fare.status === 'varslet' ? 1 : 0) };
  }
  // Sweden stands with "Ikke vurdert"; an unknown status counts as "could not be fetched", as in Rute.
  if (fare.status === 'ikke-vurdert' || fare.status === 'utenfor-norge') return { nokkel: 'ikke-vurdert', rang: 0 };
  return { nokkel: 'mangler', rang: 5 };
}

/** The badges along the top of the map: one per status with the region names in it (spec §4). Touches go through. */
export function Regionstripe({ merker, dato, iDag, gammel = false, foreldet = false }: {
  merker: Stripemerke[]; dato: Dato; iDag: Dato; gammel?: boolean; foreldet?: boolean;
}) {
  if (merker.length === 0) return null;
  const grupper = new Map<string, { rang: number; i: Stripemerke[] }>();
  for (const m of merker) {
    const { nokkel, rang } = gruppe(m.fare, foreldet);
    const g = grupper.get(nokkel) ?? { rang, i: [] };
    g.i.push(m);
    grupper.set(nokkel, g);
  }
  return (
    <ul class="fm-grupper" aria-label={t('kart.merke.stripe')}>
      {gammel && <li class="fm-gruppe fm-gruppe-gammel"><strong>{t('kart.merke.gammelt')}</strong></li>}{' '}
      {[...grupper].sort(([, a], [, b]) => b.rang - a.rang).map(([nokkel, { i }]) => {
        const fare = i[0]!.fare;
        const ute = nokkel === 'foreldet';
        const niva = !ute && (fare.status === 'varslet' || fare.status === 'tendens') ? fare.niva : null;
        const tendens = !ute && fare.status === 'tendens' ? t('fare.tendens', { n: fare.niva }) : null;
        const resten = ute ? t('kart.merke.gammelt') : [
          niva !== null && niva >= 4 ? t('kart.merke.ikke', { dag: dagNavn(dato, iDag) }) : null,
          niva === null ? t(nokkel === 'mangler' ? 'fare.mangler' : 'fare.ikkeVurdert') : null,
        ].filter((x) => x !== null).join(' · ');
        const etiketter = tendens !== null || resten !== '';
        const navn = i.map((m, nr) => (
          <Fragment key={m.region}>
            <span
              class="fm-navn" data-region={m.region} data-fare={ute ? 'foreldet' : m.fare.status}
              data-niva={!ute && (m.fare.status === 'varslet' || m.fare.status === 'tendens') ? m.fare.niva : undefined}
            >{m.navn}</span>
            {m.fare.status === 'utenfor-norge' && <span class="bare-skjermleser">{` (${t('fare.sverige')})`}</span>}
            {nr < i.length - 1 ? ',' : ''}
          </Fragment>
        ));
        return (
          <Fragment key={nokkel}>
            <li class="faremerke fm-gruppe" data-gruppe={nokkel}>
              <Rute fare={fare} foreldet={foreldet} />
              <span class="fm-gruppe-tekst">
                {/* A screen reader hears the status once: "Faregrad 2 Moderat:" or "Tendens 2 Moderat:". */}
                {!ute && fare.status === 'varslet' && <span class="bare-skjermleser">{`${tittel(fare)}: `}</span>}
                {etiketter && (
                  <>
                    <strong>
                      {tendens}
                      {tendens !== null && <span class="bare-skjermleser">{` ${t(`fare.niva.${niva!}`)}`}</span>}
                      {tendens !== null && resten !== '' && ' · '}
                      {resten}:
                    </strong>{' '}
                  </>
                )}
                {navn.map((n, nr) => <Fragment key={n.key}>{nr > 0 && ' '}{n}</Fragment>)}
              </span>
            </li>{' '}
          </Fragment>
        );
      })}
    </ul>
  );
}

const FORM: Record<StedType, string> = {
  tur: 'M14 3 26 24H2Z',
  heis: 'M14 3a11 11 0 1 1 0 22a11 11 0 1 1 0-22Z',
  bratt: 'M14 1 27 14 14 27 1 14Z',
};

/** Triangle = tour, circle = lift, diamond = steep. Unranked (also no number): empty and dashed, never a snow colour. */
export function Stedsymbol({ navn, type, sjanse, rangert, valgt = false, visTall = false, velg }: {
  navn: string; type: StedType; sjanse: number | null; rangert: boolean; valgt?: boolean; visTall?: boolean; velg?: () => void;
}) {
  const tallet = rangert && sjanse !== null ? sjanse : null;
  const klasse = `sym ${tallet === null ? 'sym-urangert' : `sym-trinn-${snotrinn(tallet) + 1}`}${valgt ? ' sym-valgt' : ''}`;
  const figur = (
    <>
      <svg viewBox="-3 -3 34 34" aria-hidden="true">
        <path class="sym-glorie" d={FORM[type]} />
        <path class="sym-form" d={FORM[type]} />
      </svg>
      {visTall && tallet !== null && <span class="sym-tall" aria-hidden="true">{t('enhet.prosent', { n: tallet })}</span>}
    </>
  );
  if (!velg) return <span class={klasse} data-type={type} aria-hidden="true">{figur}</span>;
  const typeNavn = t(`type.${type}`);
  return (
    <button
      type="button" class={klasse} data-type={type} onClick={velg} aria-pressed={valgt}
      aria-label={tallet === null ? t('kart.sted.urangert', { navn, type: typeNavn }) : t('kart.sted.rangert', { navn, type: typeNavn, sjanse: tallet })}
    >
      {figur}
    </button>
  );
}

// The dempet swatch is drawn by the map's own function.
const HULL = Array.from({ length: 16 * 24 }, (_, i) => [i % 24, Math.floor(i / 24)] as const)
  .filter(([x, y]) => dempet(x, y, 8)).map(([x, y]) => `M${x} ${y}h1v1h-1z`).join('');

export function trinnTekst(i: number): string {
  if (i === 0) return t('kart.tegn.under', { n: SNOGRENSER[0] });
  if (i === SNOGRENSER.length) return t('kart.tegn.over', { n: SNOGRENSER[i - 1]! });
  return t('kart.tegn.mellom', { fra: SNOGRENSER[i - 1]!, til: SNOGRENSER[i]! - 1 });
}

export function Karttegn({ modus = 'pudder' }: { modus?: Modus }) {
  return (
    <div class="karttegn">
      <h3>{t('kart.tegn')}</h3>
      {modus !== 'pudder' && <p class="kt-pudder">{t('kart.tegn.pudder')}</p>}
      <p class="liten">{t('kart.tegn.farge')}</p>
      <ul class="kt-trinn">
        {[0, 1, 2, 3, 4].map((i) => (
          <li key={i}><span class="kt-rute" style={{ background: `var(--kart-${i + 1})` }} aria-hidden="true" />{trinnTekst(i)}</li>
        ))}
      </ul>
      <ul class="kt-liste">
        <li>
          <svg class="kt-rute" viewBox="0 0 24 16" aria-hidden="true" shape-rendering="crispEdges">
            <rect width="24" height="16" style={{ fill: 'var(--kart-3)' }} /><path d={HULL} style={{ fill: 'var(--kart-hull)' }} />
          </svg>
          {t('kart.tegn.dempet')}
        </li>
        <li><span class="kt-rute kt-ingen" aria-hidden="true" />{t('kart.tegn.ingen')}</li>
        <li><span class="faremerke fm-liten" aria-hidden="true"><span class="fm-rute fm-skravert" /></span>{t('kart.tegn.ikkeVurdert')}</li>
      </ul>
      <h4>{t('kart.tegn.steder')}</h4>
      <ul class="kt-liste">
        {(['tur', 'heis', 'bratt'] as const).map((type) => (
          <li key={type}><Stedsymbol navn="" type={type} sjanse={65} rangert />{t(`type.${type}`)}</li>
        ))}
        <li><Stedsymbol navn="" type="tur" sjanse={null} rangert={false} />{t('kart.tegn.urangert')}</li>
      </ul>
      <p class="liten">{t('kart.tegn.zoom')}</p>
    </div>
  );
}

export type Kartlag = 'topo' | 'bratthet';
/** Both off until the user switches them on: until then nothing is asked of Kartverket or NVE. While `bratthet` is on,
 * kart hides the snow colours: NVE's blue is run-out and would read as good snow. */
export function Lagvelger({ topo, bratthet, endre }: { topo: boolean; bratthet: boolean; endre: (lag: Kartlag, pa: boolean) => void }) {
  return (
    <fieldset class="lagvelger">
      <legend>{t('kart.lag')}</legend>
      <Bryter pa={topo} endre={(pa) => endre('topo', pa)}>{t('kart.lag.topo')}</Bryter>
      <p class="liten">{t('kart.lag.topoKilde')}</p>
      <Bryter pa={bratthet} endre={(pa) => endre('bratthet', pa)}>{t('kart.lag.bratthet')}</Bryter>
      <p class="liten">{`${t('kart.lag.bratthetKilde')}. ${t('kart.lag.bratthetNorge')}`}</p>
      {bratthet && <p class="lag-forklaring" role="status">{t('kart.lag.bratthetForklaring')}</p>}
    </fieldset>
  );
}

export type KartmeldingProps =
  | { slag: 'gammel' | 'skjul'; hentet: Tid | null }
  | { slag: 'ikkeKlar' | 'utenWebgl' | 'blandet' | 'feil' | 'laster'; hentet?: undefined };

/** Notices on the map. `hentet` is the oldest time behind the colours. Stale data is yellow, as in the list. */
export function Kartmelding({ slag, hentet }: KartmeldingProps) {
  if (slag === 'gammel' && hentet) return <Melding slag="gammel" hentet={hentet} />;
  if (slag === 'gammel' || slag === 'skjul') {
    return (
      <div class="melding" role="status">
        <Klokke />
        <p>{hentet ? t('kart.skjult', { tid: tidspunkt(hentet) }) : t('kart.skjultUkjent')}</p>
      </div>
    );
  }
  return <p class="kart-melding" role="status">{t(`kart.${slag}`)}</p>;
}
