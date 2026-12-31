// One place on one day. The card works out the ranking itself with rangeringNa(), so it can't disagree with the sort.
import { useState } from 'preact/hooks';
import {
  rangeringNa, type Dato, type Ferskhet, type IkkeRangert, type Rangert, type Sted, type StedDag, type StedPrognose, type Tid,
  type VarsomDag, type VarsomFil,
} from '../../contracts.ts';
import { sterkeste } from '../../i18n/grunn.ts';
import { dagerMellom, dagNavn, kjoretid, t, tall, tidspunkt, type Nokkel } from '../../i18n/index.ts';
import { fraPrognose } from '../../snoprofil/fraPrognose.ts';
import { Snoprofil } from '../../snoprofil/Snoprofil.tsx';
import { Tegnforklaring } from '../../snoprofil/Tegnforklaring.tsx';
import { Farefelt } from './Faremerke.tsx';
import { FastLinje, Grunner, SjanseTall } from './Smatt.tsx';
import { Varsel } from './Varsel.tsx';

export type Region = VarsomFil['regioner'][number];

export interface StedskortProps {
  sted: Sted;
  prognose: StedPrognose;
  dato: Dato;
  iDag: Dato;
  /** The Varsom region of the place; null in Sweden. */
  region: Region | null;
  /** trinn(alder(meta, 'varsom', now)) */
  varsom: Ferskhet;
  /** ferskhet(meta, now) === 'skjul': values are greyed and dated, and there is no ranking. */
  skjult?: boolean;
  /** Oldest `hentet` among the sources the ranking stands on. */
  hentet?: Tid | null;
}

/** Why a place is not ranked, in words. */
export function ikkeTekst(sted: Sted, dag: StedDag, r: IkkeRangert, iDag: Dato): string {
  if (r.hvorforIkke === 'faregrad' && dag.fare.niva !== null) {
    const v = { n: dag.fare.niva, navn: t(`fare.niva.${dag.fare.niva}`), dag: dagNavn(dag.dato, iDag) };
    // A tendency is Varsom's preview, never to be called a danger level.
    const hva = dag.fare.status === 'tendens' ? 'tendens' : 'faregrad';
    return t(`ikke.${hva}${sted.type === 'bratt' && dag.fare.niva === 3 ? 'Bratt' : ''}`, v);
  }
  return t(`ikke.${r.hvorforIkke === 'faregrad' ? 'mangler-data' : r.hvorforIkke}` as Nokkel);
}

/** The danger factor, in words. */
function nedTekst(dag: StedDag, r: Rangert): string | null {
  if (r.faktor === 1) return null;
  if (r.faktor === 0.7) return t(dag.fare.status === 'tendens' ? 'rang.tendens3' : 'rang.faregrad3');
  return t(dag.fare.status === 'varslet' ? 'rang.gammeltVarsel' : 'rang.utenFaregrad');
}

/** SAFETY rule 4: a ranked steep line shows the avalanche problem without anything being opened. */
function Skredproblem({ dag }: { dag: VarsomDag | null }) {
  if (!dag?.nb) return <p class="skredproblem">{t('kort.ingenVarseltekst')}</p>;
  if (dag.nb.problemer.length === 0) return <p class="skredproblem">{t('kort.ingenSkredproblem')}</p>;
  return (
    <div class="skredproblem">
      <p>{t('kort.skredproblem')}</p>
      <ul>{dag.nb.problemer.map((p, i) => <li key={i} data-sitat="varsom">{p.type}</li>)}</ul>
    </div>
  );
}

function Verdi({ navn, verdi }: { navn: Nokkel; verdi: string | null }) {
  return (
    <div>
      <dt>{t(navn)}</dt>
      <dd class={verdi === null ? 'mangler' : undefined}>{verdi ?? t('vaer.mangler')}</dd>
    </div>
  );
}

const cm = (x: number | null) => (x === null ? null : t('enhet.cm', { n: tall(x) }));

function Vaer({ dag }: { dag: StedDag }) {
  const retning = (grader: number) => (['N', 'NØ', 'Ø', 'SØ', 'S', 'SV', 'V', 'NV'] as const)[Math.round(grader / 45) % 8]!;
  const vind = dag.vind === null ? null
    : dag.vindFra === null ? t('enhet.ms', { n: tall(dag.vind) })
    : t('vaer.vindFra', { ms: tall(dag.vind), retning: t(`retning.${retning(dag.vindFra)}`) });
  return (
    <>
      <h3>{t('kort.sno')}</h3>
      <dl class="verdier">
        <Verdi navn="vaer.nysno24" verdi={cm(dag.nysno24)} />
        <Verdi navn="vaer.nysno72" verdi={cm(dag.nysno72)} />
        <Verdi navn="vaer.losSno" verdi={cm(dag.losSno)} />
        <Verdi navn="vaer.sale" verdi={cm(dag.sale)} />
        <Verdi navn="vaer.nysnoDag" verdi={cm(dag.nysnoDag)} />
      </dl>
      <h3>{t('kort.vaer')}</h3>
      <dl class="verdier">
        <Verdi navn="vaer.temp" verdi={dag.temp === null ? null : t('enhet.grader', { n: tall(dag.temp) })} />
        <Verdi navn="vaer.vind" verdi={vind} />
        <Verdi navn="vaer.sky" verdi={dag.sky === null ? null : t('enhet.prosent', { n: tall(dag.sky) })} />
      </dl>
      <p class="liten">{t(dag.sprik === null ? 'sprik.ukjent' : `sprik.${dag.sprik}`)}</p>
    </>
  );
}

interface InnholdProps {
  sted: Sted;
  hoyde: number;
  dag: StedDag;
  iDag: Dato;
  data: ReturnType<typeof fraPrognose>;
  varsomDag: VarsomDag | null;
  urangert: boolean;
  hentet: Tid | null;
}

/** What "Mer om stedet" holds. */
function Innhold({ sted, hoyde, dag, iDag, data, varsomDag, urangert, hentet }: InnholdProps) {
  return (
    <>
      {urangert && dag.sjanse !== null && <p>{t('kort.sjanseInne', { n: dag.sjanse })}</p>}
      <Snoprofil data={data} iDag={iDag} valgt={dag.dato} storrelse="kort" />
      <Tegnforklaring />
      <p class="liten">{t('kort.hoyde', { m: hoyde })}</p>
      <Vaer dag={dag} />
      <h3>{t('kort.grunner')}</h3>
      {dag.grunner.length > 0 ? <Grunner grunner={dag.grunner} dato={dag.dato} /> : <p>{t('kort.ingenGrunner')}</p>}
      <h3>{t('kort.varsel')}</h3>
      <Varsel dag={varsomDag} />
      <h3>{t('kort.parkering')}</h3>
      <p>{sted.parkering ? sted.parkering.tekst.nb : t('kort.ingenParkering')}</p>
      {sted.vinterstengt && (<><h3>{t('kort.vinterstengt')}</h3><p>{sted.vinterstengt.nb}</p></>)}
      {(sted.hensyn.length > 0 || sted.stengt.length > 0) && (
        <>
          <h3>{t('kort.hensyn')}</h3>
          <ul>
            {sted.stengt.map((s) => <li key={s.fra}><a href={s.url}>{s.grunn.nb}</a></li>)}
            {sted.hensyn.map((h) => <li key={h.url}><a href={h.url}>{h.tekst.nb}</a></li>)}
          </ul>
        </>
      )}
      {sted.omtale && (<><h3>{t('kort.omStedet')}</h3><p>{sted.omtale.nb}</p></>)}
      {sted.anlegg && <p><a href={sted.anlegg}>{t('kort.anlegg')}</a></p>}
      <h3>{t('kort.kilder')}</h3>
      <ul class="kilder">
        {sted.kilder.map((k) => (
          <li key={k.hva + k.url}><a href={k.url}>{`${t(`kilde.${k.hva}`)}: ${new URL(k.url).hostname.replace(/^www\./, '')}`}</a></li>
        ))}
      </ul>
      {hentet && <p class="liten">{t('kort.hentet', { tid: tidspunkt(hentet) })}</p>}
    </>
  );
}

export function Stedskort({ sted, prognose, dato, iDag, region, varsom, skjult = false, hentet = null }: StedskortProps) {
  const [apnet, settApnet] = useState(false);
  const dag = prognose.dager.find((d) => d.dato === dato);
  if (!dag) return null;
  const r = rangeringNa(sted.type, dag, varsom);
  const data = fraPrognose(prognose, iDag);
  const varsomDag = region?.dager.find((d) => d.dato === dato) ?? null;
  // Old data is greyed also when we don't know what time it is from.
  const gammel = skjult ? (hentet ?? true) : null;
  const fare = (
    <Farefelt
      fare={dag.fare} vent={dag.vent} regionType={region?.type ?? null} dagerFrem={dagerMellom(iDag, dato)}
      gammeltFra={varsom === 'fersk' ? null : (region?.hentet ?? true)}
    />
  );
  // Level 3 and "vent" come first in the card. Otherwise the badge has its fixed place under the name.
  const forst = dag.vent !== null || (dag.fare.niva ?? 0) >= 3;
  const ned = r.rangert && !skjult ? nedTekst(dag, r) : null;
  const korte = sterkeste(dag.grunner);
  const meta = [
    sted.omrade,
    t(`type.${sted.type}`),
    sted.kjoretid === null ? null : t('kort.kjoretid', { tid: kjoretid(sted.kjoretid) }),
  ].filter(Boolean).join(' · ');

  return (
    <article class={`kort${skjult ? ' er-gammel' : ''}${r.rangert ? '' : ' kort-urangert'}`} id={sted.id}>
      {!r.rangert && <p class="kort-ikke">{ikkeTekst(sted, dag, r, iDag)}</p>}
      {forst && fare}
      <header class="kort-hode">
        <div>
          <h2>{sted.navn}</h2>
          <p class="kort-meta">{meta}</p>
        </div>
        {r.rangert && <SjanseTall sjanse={dag.sjanse} gammel={gammel} />}
      </header>
      {!forst && fare}
      {sted.type === 'bratt' && r.rangert && <Skredproblem dag={varsomDag} />}
      {ned && <p class="liten">{ned}</p>}
      <Snoprofil data={data} iDag={iDag} valgt={dato} />
      {korte.length > 0 && <Grunner grunner={korte} dato={dato} />}
      {/* The long part is built the first time the card is opened: there can be a hundred cards. */}
      <details onToggle={(e) => { if (e.currentTarget.open) settApnet(true); }}>
        <summary>{t('kort.mer')}</summary>
        <div class="kort-inne">
          {apnet && <Innhold sted={sted} hoyde={prognose.hoyde} dag={dag} iDag={iDag} data={data} varsomDag={varsomDag} urangert={!r.rangert} hentet={hentet} />}
          {/* SAFETY rule 10: in every card, opened or not. */}
          <FastLinje />
        </div>
      </details>
    </article>
  );
}
