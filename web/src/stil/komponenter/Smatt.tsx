// Small pieces: chance number, reasons, day picker, notice, switches, list or map, legal line.
import type { ComponentChildren } from 'preact';
import type { Dato, Grunn, Sjanse, Tid } from '../../contracts.ts';
import { grunnTekst } from '../../i18n/grunn.ts';
import { dagNavn, datoTall, t, tidspunkt, ukedagKort } from '../../i18n/index.ts';

/** The one number. `gammel` greys it and says from when, or true when that time is unknown. A missing number is said in words. */
export function SjanseTall({ sjanse, gammel = null }: { sjanse: Sjanse | null; gammel?: Tid | true | null }) {
  if (sjanse === null) return <p class="sjanse sjanse-mangler">{t('sjanse.mangler')}</p>;
  return (
    <p class={`sjanse${gammel ? ' sjanse-gammel' : ''}`}>
      <span class="sjanse-tall">{sjanse}<small>%</small></span>
      <span class="sjanse-merke">{t('sjanse.merke')}</span>
      {gammel && <span class="sjanse-merke">{gammel === true ? t('sjanse.gammel') : `${t('sjanse.gammel')}, ${tidspunkt(gammel)}`}</span>}
    </p>
  );
}

/** Plus and minus carry the direction, so it never rests on colour. */
export function Grunner({ grunner, dato }: { grunner: Grunn[]; dato: Dato }) {
  return (
    <ul class="grunner">
      {grunner.map((g) => (
        <li key={g.kode} class={`grunn grunn-${g.retning}`}>
          <span class="grunn-fortegn" aria-hidden="true">{g.retning === 'for' ? '+' : '−'}</span>
          <span class="bare-skjermleser">{`${t(`grunn.${g.retning}`)}: `}</span>
          {grunnTekst(g, dato)}
        </li>
      ))}
    </ul>
  );
}

/** The name starts with the visible words (WCAG 2.5.3), then says the day in full. */
function navn(d: Dato, iDag: Dato): string {
  if (d === iDag) return `${t('dag.velgerIDag')} ${datoTall(d)}`;
  return `${ukedagKort(d)} ${datoTall(d)}, ${dagNavn(d, iDag)}`;
}

/** `helg`: the "Helga" choice, first in the row. While it is on, no single day is pressed. */
export function Dagvelger({ dager, valgt, iDag, velg, helg }: {
  dager: Dato[]; valgt: Dato; iDag: Dato; velg: (d: Dato) => void; helg?: { valgt: boolean; velg: () => void };
}) {
  return (
    <div class="dagvelger" role="group" aria-label={t('dag.velg')}>
      {helg && (
        <button type="button" class="dv-helg" aria-pressed={helg.valgt} aria-label={t('helg.velgLang')} onClick={helg.velg}>{t('helg.velg')}</button>
      )}
      {dager.map((d) => (
        <button key={d} type="button" aria-pressed={!helg?.valgt && d === valgt} aria-label={navn(d, iDag)} onClick={() => velg(d)}>
          <span class="dv-dag">{d === iDag ? t('dag.velgerIDag') : ukedagKort(d)}</span>{' '}
          <span class="dv-tall">{datoTall(d)}</span>
        </button>
      ))}
    </div>
  );
}

export const Klokke = () => (
  <svg class="ikon" viewBox="0 0 24 24" aria-hidden="true">
    <circle cx="12" cy="12" r="9.5" /><path d="M12 6.5V12l4 2.5" />
  </svg>
);

export type MeldingProps =
  | { slag: 'gammel' | 'skjul'; hentet: Tid | null }
  | { slag: 'lasting' | 'blandet'; hentet?: undefined };

/** SAFETY rule 6 and load errors. A full-width strip, never shaped like the danger badge. */
export function Melding({ slag, hentet }: MeldingProps) {
  const tekst =
    slag === 'lasting' ? t('feil.lasting')
    : slag === 'blandet' ? t('feil.blandet')
    : hentet ? t(slag === 'gammel' ? 'alder.gammel' : 'alder.skjul', { tid: tidspunkt(hentet) })
    : t('alder.aldri');
  return (
    <div class="melding" role="status">
      <Klokke />
      <p>{tekst}</p>
    </div>
  );
}

export function Bryter({ pa, endre, children }: { pa: boolean; endre: (pa: boolean) => void; children: ComponentChildren }) {
  return (
    <button type="button" class="bryter" role="switch" aria-checked={pa} onClick={() => endre(!pa)}>
      <span class="bryter-spor" aria-hidden="true"><span /></span>
      {children}
    </button>
  );
}

export const BratteBryter = ({ antall, pa, endre }: { antall: number; pa: boolean; endre: (pa: boolean) => void }) => (
  <Bryter pa={pa} endre={endre}>{t('bryter.bratte', { n: antall })}</Bryter>
);

export type Vis = 'liste' | 'kart';
/** "Liste | Kart" on a phone. Hidden from 1000 px, where the two stand side by side. */
export function Visvelger({ vis, velg }: { vis: Vis; velg: (v: Vis) => void }) {
  return (
    <div class="visvelger" role="group" aria-label={t('vis.velg')}>
      {(['liste', 'kart'] as const).map((v) => (
        <button key={v} type="button" aria-pressed={v === vis} onClick={() => velg(v)}>{t(`vis.${v}`)}</button>
      ))}
    </div>
  );
}

/** SAFETY rule 10: in the footer and in every place card. */
export function FastLinje() {
  const [for_, etter] = t('sikkerhet.fast').split('varsom.no');
  return (
    <p class="fast-linje" data-tekst="sikkerhet.fast">
      {for_}<a href="https://www.varsom.no/">varsom.no</a>{etter}
    </p>
  );
}
