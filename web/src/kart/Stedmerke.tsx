// A place on the map, in the chosen mode. Only Pudder is a chance (spec phase-2 criterion 10): in the other modes a ranked
// place has no number and no snow colour, on screen or read aloud. Unranked places look the same in every mode.
// Every name says the official danger. A place at level 3 or higher, or without a level, also carries the badge's square.
import type { Fare, Modus, StedType } from '../contracts.ts';
import { t } from '../i18n/index.ts';
import { erForeldet, Rute, tittel } from '../stil/komponenter/Faremerke.tsx';
import { Stedsymbol } from '../stil/komponenter/Kartdeler.tsx';
import { modusNavn } from '../stil/komponenter/Valg.tsx';

export function Stedmerke({ modus, fare, gammel = false, foreldet = false, ...p }: {
  modus: Modus; navn: string; type: StedType; sjanse: number | null; rangert: boolean; valgt: boolean; visTall: boolean; velg: () => void;
  /** The official danger for the place on the day shown, and whether the warnings are old, or over 30 h old. */
  fare: Fare; gammel?: boolean; foreldet?: boolean;
}) {
  const annet = modus !== 'pudder' && p.rangert;
  // Over 30 h old every level and tendency gets the same grey "?": a mark only on the high ones would still show them.
  const gammelt = erForeldet(fare, foreldet);
  const merket = gammelt || fare.niva === null || fare.niva >= 3;
  const type = t(`type.${p.type}`);
  const navn = annet ? `${p.navn}, ${type}, ${t('modus.merke', { modus: modusNavn(modus) })}`
    : p.rangert && p.sjanse !== null ? t('kart.sted.rangert', { navn: p.navn, type, sjanse: p.sjanse })
    : t('kart.sted.urangert', { navn: p.navn, type });
  const status = [`${t('fare.overskrift')}: ${tittel(fare, foreldet)}`, ...(gammel && !gammelt ? [t('kart.merke.gammelt')] : [])];
  return (
    <button
      type="button" class={annet ? 'sym sym-modus' : 'sym'} data-type={p.type} onClick={p.velg} aria-pressed={p.valgt}
      aria-label={[navn, ...status].join(', ')}
    >
      {/* Without `velg` this is the drawing only, hidden from screen readers. */}
      <Stedsymbol navn={p.navn} type={p.type} sjanse={p.sjanse} rangert={p.rangert} valgt={p.valgt} visTall={p.visTall && !annet} />
      {/* `faremerke` gives the square its official colours. */}
      {merket && <span class="sym-fare faremerke" aria-hidden="true"><Rute fare={fare} foreldet={foreldet} /></span>}
    </button>
  );
}
