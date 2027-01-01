// The front page sentence. The danger stands in the same block, always, and first when it is level 3 or "vent".
import { ventFor, type Dato, type HvorforIkke, type Modus, type Sjanse, type Sted, type StedDag, type Tid } from '../../contracts.ts';
import { dagerMellom, dagNavn, t, type Nokkel } from '../../i18n/index.ts';
import { SNOGRENSER } from '../skala.ts';
import { Farefelt, type RegionType } from './Faremerke.tsx';
import { SjanseTall } from './Smatt.tsx';
import { modusNavn, Utprovd } from './Valg.tsx';

const STED = '\u0001';

/** What the words mean. "Best" starts at 77: the calibration step at 74,7 % must not turn "Kanskje bra" into "Best" by rounding. */
export function svarNokkel(sjanse: Sjanse): 'svar.best' | 'svar.kanskje' | 'svar.ingenting' | 'svar.daarlig' {
  const [, vanlig, kanskje, best] = SNOGRENSER;                       // the same limits as the map's colours
  if (sjanse >= best) return 'svar.best';
  if (sjanse >= kanskje) return 'svar.kanskje';
  return sjanse >= vanlig ? 'svar.ingenting' : 'svar.daarlig';
}

export type SvarProps = { dato: Dato; iDag: Dato; modus?: Modus } & (
  /** The top of the tur + heis list, chosen by rangverdi. */
  | { topp: { sted: Sted; dag: StedDag & { sjanse: Sjanse }; regionType: RegionType }; grunn?: undefined; gammeltFra?: Tid | true | null; foreldet?: boolean }
  /** Nothing ranked: say why, no name. 'gammel' = data older than 30 h. */
  | { topp: null; grunn: HvorforIkke | 'blandet' | 'gammel' | 'ingen-passer' }
);

export function Svar(props: SvarProps) {
  const dag = dagNavn(props.dato, props.iDag);
  const modus = props.modus ?? 'pudder';
  if (!props.topp) {
    if (props.grunn === 'ingen-passer') return <section class="svar"><h1>{t('svar.modusIngen', { modus: modusNavn(modus), dag })}</h1></section>;
    const tekst = t(`svar.ingen.${props.grunn}` as Nokkel, props.grunn === 'gammel' ? {} : { dag });
    return <section class="svar"><h1>{tekst}</h1></section>;
  }
  const { sted, dag: d, regionType } = props.topp;
  const vent = ventFor(d, modus);
  const fare = <Farefelt fare={d.fare} vent={vent} regionType={regionType} dagerFrem={dagerMellom(props.iDag, props.dato)} gjelder={props.dato} gammeltFra={props.gammeltFra ?? null} foreldet={props.foreldet} />;
  const forst = vent !== null || (d.fare.niva ?? 0) >= 3;
  // The name is a link inside the sentence, so the text is split where {sted} stands.
  // Only Pudder is tested enough for a verdict and a percentage. The other modes just say who stands first.
  const nokkel = svarNokkel(d.sjanse);
  const tekst = modus === 'pudder'
    ? t(nokkel === 'svar.ingenting' && props.dato !== props.iDag ? 'svar.ingentingFram' : nokkel, { dag, sted: STED })
    : t('svar.modus', { modus: modusNavn(modus), dag, sted: STED });
  const [foran, etter] = tekst.split(STED);
  return (
    <section class="svar">
      {forst && fare}
      <h1>{foran}<a href={`#${sted.id}`}>{sted.navn}</a>{etter}</h1>
      {modus === 'pudder' ? <SjanseTall sjanse={d.sjanse} /> : <Utprovd modus={modus} />}
      {!forst && fare}
    </section>
  );
}
