// A place on the map, in the chosen mode. Only Pudder is a chance (spec phase-2 criterion 10): in the other modes a ranked
// place has no number and no snow colour, on screen or read aloud. Unranked places look the same in every mode.
import type { Modus, StedType } from '../contracts.ts';
import { t } from '../i18n/index.ts';
import { Stedsymbol } from '../stil/komponenter/Kartdeler.tsx';
import { modusNavn } from '../stil/komponenter/Valg.tsx';

export function Stedmerke({ modus, ...p }: {
  modus: Modus; navn: string; type: StedType; sjanse: number | null; rangert: boolean; valgt: boolean; visTall: boolean; velg: () => void;
}) {
  if (modus === 'pudder' || !p.rangert) return <Stedsymbol {...p} />;
  return (
    <button
      type="button" class="sym sym-modus" data-type={p.type} onClick={p.velg} aria-pressed={p.valgt}
      aria-label={`${p.navn}, ${t(`type.${p.type}`)}, ${t('modus.merke', { modus: modusNavn(modus) })}`}
    >
      {/* Without `velg` this is the drawing only, hidden from screen readers. */}
      <Stedsymbol navn={p.navn} type={p.type} sjanse={p.sjanse} rangert valgt={p.valgt} />
    </button>
  );
}
