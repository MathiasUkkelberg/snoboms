// The front page sentence. The danger stands in the same block, always, and first when it is level 3 or "vent".
import type { Dato, HvorforIkke, Sjanse, Sted, StedDag, Tid } from '../../contracts.ts';
import { dagerMellom, dagNavn, t, type Nokkel } from '../../i18n/index.ts';
import { SNOGRENSER } from '../skala.ts';
import { Farefelt, type RegionType } from './Faremerke.tsx';
import { SjanseTall } from './Smatt.tsx';

const STED = '\u0001';

/** What the words mean. "Best" starts at 77: the calibration step at 74,7 % must not turn "Kanskje bra" into "Best" by rounding. */
export function svarNokkel(sjanse: Sjanse): 'svar.best' | 'svar.kanskje' | 'svar.ingenting' | 'svar.daarlig' {
  const [, vanlig, kanskje, best] = SNOGRENSER;                       // the same limits as the map's colours
  if (sjanse >= best) return 'svar.best';
  if (sjanse >= kanskje) return 'svar.kanskje';
  return sjanse >= vanlig ? 'svar.ingenting' : 'svar.daarlig';
}

export type SvarProps = { dato: Dato; iDag: Dato } & (
  /** The top of the tur + heis list, chosen by rangverdi. */
  | { topp: { sted: Sted; dag: StedDag & { sjanse: Sjanse }; regionType: RegionType }; grunn?: undefined; gammeltFra?: Tid | true | null }
  /** Nothing ranked: say why, no name. 'gammel' = data older than 30 h. */
  | { topp: null; grunn: HvorforIkke | 'blandet' | 'gammel' }
);

export function Svar(props: SvarProps) {
  const dag = dagNavn(props.dato, props.iDag);
  if (!props.topp) {
    const tekst = t(`svar.ingen.${props.grunn}` as Nokkel, props.grunn === 'gammel' ? {} : { dag });
    return <section class="svar"><h1>{tekst}</h1></section>;
  }
  const { sted, dag: d, regionType } = props.topp;
  const fare = <Farefelt fare={d.fare} vent={d.vent} regionType={regionType} dagerFrem={dagerMellom(props.iDag, props.dato)} gammeltFra={props.gammeltFra ?? null} />;
  const forst = d.vent !== null || (d.fare.niva ?? 0) >= 3;
  // The name is a link inside the sentence, so the text is split where {sted} stands.
  const [foran, etter] = t(svarNokkel(d.sjanse), { dag, sted: STED }).split(STED);
  return (
    <section class="svar">
      {forst && fare}
      <h1>{foran}<a href={`#${sted.id}`}>{sted.navn}</a>{etter}</h1>
      <SjanseTall sjanse={d.sjanse} />
      {!forst && fare}
    </section>
  );
}
