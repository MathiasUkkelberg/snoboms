// The official danger, and everything that has to stand with it (SAFETY rules 2, 3, 5 and 7).
// Farefelt is one piece on purpose: the "vent" sentence, the badge and the line under it can't be taken apart.
import type { Dato, Fare, Tid, Vent } from '../../contracts.ts';
import { datoNavn, t, tidspunkt, ukedag, type Nokkel } from '../../i18n/index.ts';

export type RegionType = 'A' | 'B' | null;

export interface FarefeltProps {
  fare: Fare;
  vent: Vent | null;
  regionType: RegionType;
  /** Days from today to the ski day: decides between "not published yet" and "no level set". */
  dagerFrem: number;
  /** Set when the warnings were fetched too long ago: the time, or true when the time is unknown. */
  gammeltFra?: Tid | true | null;
  /** Names the day in "not published yet": for a day that isn't the one the page is showing. */
  dagNavn?: string;
  /** The day a level or tendency applies to, said after the issue time. */
  gjelder?: Dato;
  /** SAFETY rule 6: data over 30 h old. An old level or tendency is then not shown at all: no number, no name, no colour. */
  foreldet?: boolean;
}

const KJENT = ['varslet', 'tendens', 'ikke-vurdert', 'utenfor-norge', 'mangler'];

/** Only a level or a tendency goes out of date: "not assessed", Sweden and "not fetched" say nothing that ages. */
export const erForeldet = (fare: Fare, foreldet: boolean): boolean =>
  foreldet && (fare.status === 'varslet' || fare.status === 'tendens');

export function Rute({ fare, foreldet = false }: { fare: Fare; foreldet?: boolean }) {
  // Plain grey: not a level colour, and not the hatching, which means "Ikke vurdert".
  if (erForeldet(fare, foreldet)) return <span class="fm-rute fm-foreldet" aria-hidden="true"><b>?</b></span>;
  if (fare.status === 'varslet') {
    return <span class={`fm-rute fm-niva-${fare.niva}`} aria-hidden="true"><b>{fare.niva}</b></span>;
  }
  if (fare.status === 'tendens') {
    return <span class={`fm-rute fm-tendens fm-niva-${fare.niva}`} aria-hidden="true"><b>{fare.niva}</b></span>;
  }
  if (fare.status === 'ikke-vurdert' || fare.status === 'utenfor-norge') {
    return <span class="fm-rute fm-skravert" aria-hidden="true" />;
  }
  // Unknown status counts as "could not be fetched".
  return <span class="fm-rute fm-mangler" aria-hidden="true"><b>!</b></span>;
}

export function tittel(fare: Fare, foreldet = false): string {
  if (erForeldet(fare, foreldet)) return t('fare.gammelt');
  if (fare.status === 'varslet') return `${t('fare.faregrad', { n: fare.niva })} ${t(`fare.niva.${fare.niva}`)}`;
  if (fare.status === 'tendens') return `${t('fare.tendens', { n: fare.niva })} ${t(`fare.niva.${fare.niva}`)}`;
  if (fare.status === 'ikke-vurdert') return t('fare.ikkeVurdert');
  if (fare.status === 'utenfor-norge') return t('fare.sverige');
  return t('fare.mangler');
}

/** Why there is no level. Sweden says it in the title, so it needs no second line unless "vent" is shown. */
function forklaring(fare: Fare, regionType: RegionType, dagerFrem: number): Nokkel | null {
  if (fare.status === 'ikke-vurdert') {
    if (regionType === 'B') return 'fare.bRegion';
    return dagerFrem >= 2 ? 'fare.ikkePublisert' : 'fare.ikkeSatt';
  }
  if (fare.status === 'utenfor-norge') return null;
  if (fare.status === 'tendens') return 'fare.tendensForklaring';
  if (fare.status === 'varslet') return null;
  return 'fare.manglerForklaring';
}

export function Farefelt({ fare, vent, regionType, dagerFrem, gammeltFra = null, dagNavn, gjelder, foreldet = false }: FarefeltProps) {
  if (erForeldet(fare, foreldet)) {
    return (
      <div class={`farefelt${vent ? ' farefelt-alvor' : ''}`} data-fare="foreldet">
        {vent && <p class="vent"><strong>{t(`vent.${vent}`)}</strong></p>}
        <div class="faremerke">
          <Rute fare={fare} foreldet />
          <div class="fm-tekst">
            <p class="fm-tittel">
              <span class="bare-skjermleser">{`${t('fare.overskrift')}: `}</span>
              {tittel(fare, true)}
            </p>
            <p class="fm-linje">
              <span>{`${t('fare.utgitt', { tid: tidspunkt(fare.publisert!) })}. `}</span>
              <a class="fm-lenke" href={fare.lenke}>{t('fare.les')}</a>
            </p>
          </div>
        </div>
      </div>
    );
  }
  const sverige = fare.status === 'utenfor-norge';
  const bRegion = fare.status === 'ikke-vurdert' && regionType === 'B';
  const linje = forklaring(fare, regionType, dagerFrem);
  // With "vent" in a B region or Sweden, say at once that no warning is coming.
  const etterVent = vent && bRegion ? t('fare.bRegion') : vent && sverige ? t('fare.sverige') : null;
  const niva = fare.status === 'varslet' || fare.status === 'tendens' ? fare.niva : null;
  return (
    <div class={`farefelt${vent || (niva ?? 0) >= 3 ? ' farefelt-alvor' : ''}`} data-fare={KJENT.includes(fare.status) ? fare.status : 'mangler'}>
      {vent && (
        <p class="vent">
          <strong>{t(`vent.${vent}`)}</strong>
          {etterVent && <span> {etterVent}</span>}
        </p>
      )}
      <div class="faremerke">
        <Rute fare={fare} />
        <div class="fm-tekst">
          <p class="fm-tittel">
            <span class="bare-skjermleser">{`${t('fare.overskrift')}: `}</span>
            {vent && sverige ? t('fare.ikkeVurdert') : tittel(fare)}
          </p>
          {/* SAFETY rule 3, in words: a hatched badge alone can be read as "nothing to worry about". */}
          {(fare.status === 'ikke-vurdert' || sverige) && <p class="fm-linje fm-ikkelav">{t('fare.ikkeLav')}</p>}
          {linje && !(vent && bRegion) && (
            <p class="fm-linje">{linje === 'fare.ikkePublisert' && dagNavn ? t('fare.ikkePublisertDag', { dag: dagNavn }) : t(linje)}</p>
          )}
          <p class="fm-linje">
            {fare.status === 'varslet' || fare.status === 'tendens' ? <span>{`${t('fare.utgitt', { tid: tidspunkt(fare.publisert) })}. `}</span> : null}
            {niva !== null && gjelder && <span class="fm-gjelder">{`${t('fare.gjelder', { dag: `${ukedag(gjelder)} ${datoNavn(gjelder)}` })} `}</span>}
            <a class="fm-lenke" href={fare.lenke}>{t(sverige ? 'fare.lesSverige' : 'fare.les')}</a>
          </p>
          {typeof gammeltFra === 'string' && <p class="fm-linje fm-gammel">{t('fare.hentet', { tid: tidspunkt(gammeltFra) })}</p>}
          {/* Without a time only a level can be out of date: "not assessed" and "missing" say nothing that ages. */}
          {gammeltFra === true && niva !== null && <p class="fm-linje fm-gammel">{t('fare.hentetUkjent')}</p>}
        </div>
      </div>
    </div>
  );
}
