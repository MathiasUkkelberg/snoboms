// The place page. The design's Stedsside draws the place; this gives it its files, and says what the front page says above
// the numbers: old data (SAFETY rule 6) and what isn't proven.
import { alder, ferskhet, trinn, ventFor, type Dato, type Modus, type Sted, type StedPrognose } from '../contracts.ts';
import { t } from '../i18n/index.ts';
import { Melding } from '../stil/komponenter/Smatt.tsx';
import { Fritekst } from '../stil/komponenter/Sprak.tsx';
import { Stedsside } from '../stil/komponenter/Stedsside.tsx';
import type { Data } from '../app/data.ts';
import { hentObservasjoner, hentProfil, useEkstra } from '../app/ekstra.ts';
import { dagValg, hentetTid } from '../app/utvalg.ts';

export interface StedetProps {
  data: Data;
  /** As on the front page: a saved copy. */
  lagret: boolean;
  na: Date;
  valg: { sted: Sted; prognose: StedPrognose; dato: Dato };
  modus: Modus;
  velg: (dato: Dato) => void;
  tilbake: () => void;
}

export function Stedet({ data, lagret, na, valg: { sted, prognose, dato }, modus, velg, tilbake }: StedetProps) {
  const { meta, varsom, treff } = data;
  const fersk = ferskhet(meta, na);
  const hentet = hentetTid(meta, na);
  const { iDag } = dagValg(data.prognose.dager, na, null);
  const skjult = fersk === 'skjul';
  const profil = useEkstra(`${sted.id} ${meta.kjort}`, () => hentProfil(sted.id, meta.kjort));
  const observasjoner = useEkstra(meta.kjort, () => hentObservasjoner(meta.kjort));
  // Regobs down gives an empty list (spec WP1d): that is not the same as nobody having reported.
  const regobsOk = meta.kilder.find((k) => k.id === 'regobs')?.ok === true;
  const ukjent = !regobsOk && observasjoner?.every((o) => o.naer.every((n) => n.sted !== sted.id));
  const pastand = (id: string) => treff.pastander.find((p) => p.id === id)?.tekst;
  const vinter = pastand('denne-vinteren');
  const fram = dato > iDag ? pastand('varsler-fram') : undefined;
  const forbehold = (
    <>
      {vinter && <p class="forbehold"><Fritekst tekst={vinter} /></p>}
      {fram && <p class="forbehold"><Fritekst tekst={fram} /></p>}
    </>
  );
  // At level 3 and up, and with rule 5, nothing but the age of the data stands before the danger.
  const dag = prognose.dager.find((d) => d.dato === dato);
  const alvor = dag !== undefined && (ventFor(dag, modus) !== null || (dag.fare.niva ?? 0) >= 3);

  return (
    <div class="stedet">
      {/* The front page and its heading are out of sight. */}
      <h1 class="bare-skjermleser">{t('app.undertittel')}</h1>
      {skjult ? <Melding slag="skjul" hentet={hentet} /> : (fersk === 'gammel' || lagret) && <Melding slag="gammel" hentet={hentet} />}
      {!alvor && forbehold}
      <Stedsside
        key={sted.id} sted={sted} prognose={prognose} dato={dato} iDag={iDag}
        region={varsom.regioner.find((r) => r.id === sted.varsomRegion) ?? null}
        varsom={trinn(alder(meta, 'varsom', na))} skjult={skjult} hentet={hentet} modus={modus}
        profil={profil} observasjoner={ukjent ? null : observasjoner} velg={velg} tilbake={tilbake}
      />
      {alvor && forbehold}
    </div>
  );
}
