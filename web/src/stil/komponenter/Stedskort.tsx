// One place on one day. The card works out the ranking itself with rangeringNa(), so it can't disagree with the sort.
import { useState } from 'preact/hooks';
import {
  rangeringNa, ventFor, type Dato, type Ferskhet, type IkkeRangert, type Modus, type Rangert, type Sted, type StedDag, type StedPrognose, type Tid,
  type VarsomDag, type VarsomFil,
} from '../../contracts.ts';
import { forModus, sterkeste } from '../../i18n/grunn.ts';
import { dagerMellom, dagNavn, kjoretid, t, tall, tidspunkt, ukedag, type Nokkel } from '../../i18n/index.ts';
import { fraPrognose } from '../../snoprofil/fraPrognose.ts';
import { Snoprofil } from '../../snoprofil/Snoprofil.tsx';
import { Tegnforklaring } from '../../snoprofil/Tegnforklaring.tsx';
import { Farefelt } from './Faremerke.tsx';
import { FastLinje, Grunner, SjanseTall } from './Smatt.tsx';
import { Varsel } from './Varsel.tsx';
import { Fritekst, varselTekst } from './Sprak.tsx';
import { Utprovd } from './Valg.tsx';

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
  /** Outside Pudder the card has no percentage. */
  modus?: Modus;
  /** "Helga": `dato` is the better of the two weekend days for this place, and the card says so. Only when both were compared. */
  helg?: boolean;
  /** When set, "Mer om stedet" is a link to the place page (#id) instead of opening inside the card. */
  side?: boolean;
  /** The warnings are over 30 h old: no danger level anywhere on the card. Follows `varsom`, not `skjult`: old snow data never hides a fresh warning. */
  foreldet?: boolean;
}

/** Why a place is not ranked, in words. */
export function ikkeTekst(sted: Sted, dag: StedDag, r: IkkeRangert, iDag: Dato, foreldet = false): string {
  // The sentence would repeat the old level.
  if (foreldet && r.hvorforIkke === 'faregrad') return t('liste.ikkeRangert');
  if (r.hvorforIkke === 'faregrad' && dag.fare.niva !== null) {
    const v = { n: dag.fare.niva, navn: t(`fare.niva.${dag.fare.niva}`), dag: dagNavn(dag.dato, iDag) };
    // A tendency is Varsom's preview, never to be called a danger level.
    const hva = dag.fare.status === 'tendens' ? 'tendens' : 'faregrad';
    return t(`ikke.${hva}${sted.type === 'bratt' && dag.fare.niva === 3 ? 'Bratt' : ''}`, v);
  }
  return t(`ikke.${r.hvorforIkke === 'faregrad' ? 'mangler-data' : r.hvorforIkke}` as Nokkel);
}

/** The danger factor, in words. */
export function nedTekst(dag: StedDag, r: Rangert): string | null {
  if (r.faktor === 1) return null;
  if (dag.fare.status === 'utenfor-norge') return t('rang.sverige');
  if (r.faktor === 0.7) return t(dag.fare.status === 'tendens' ? 'rang.tendens3' : 'rang.faregrad3');
  if (dag.fare.status === 'tendens') return t('rang.tendens');
  return t(dag.fare.status === 'varslet' ? 'rang.gammeltVarsel' : 'rang.utenFaregrad');
}

/** SAFETY rule 4: a ranked steep line shows the avalanche problem without anything being opened. */
export function Skredproblem({ dag }: { dag: VarsomDag | null }) {
  const { v, lang } = varselTekst(dag);
  if (!v) return <p class="skredproblem">{t('kort.ingenVarseltekst')}</p>;
  if (v.problemer.length === 0) return <p class="skredproblem">{t('kort.ingenSkredproblem')}</p>;
  return (
    <div class="skredproblem">
      <p>{t('kort.skredproblem')}</p>
      {lang && <p class="paa-norsk">{t('sprak.varselNorsk')}</p>}
      <ul>{v.problemer.map((p, i) => <li key={i} lang={lang} data-sitat="varsom">{p.type}</li>)}</ul>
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

export function Vaer({ dag }: { dag: StedDag }) {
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

export function Parkering({ sted }: { sted: Sted }) {
  return (
    <>
      <h3>{t('kort.parkering')}</h3>
      <p>{sted.parkering ? <Fritekst tekst={sted.parkering.tekst} /> : t('kort.ingenParkering')}</p>
      {sted.vinterstengt && (<><h3>{t('kort.vinterstengt')}</h3><p><Fritekst tekst={sted.vinterstengt} /></p></>)}
    </>
  );
}

/** SAFETY rule 9 and closed periods. Nothing is drawn when there is nothing to consider. */
export function Hensyn({ sted }: { sted: Sted }) {
  if (sted.hensyn.length === 0 && sted.stengt.length === 0) return null;
  return (
    <>
      <h3>{t('kort.hensyn')}</h3>
      <ul>
        {sted.stengt.map((s) => <li key={s.fra}><a href={s.url}><Fritekst tekst={s.grunn} /></a></li>)}
        {sted.hensyn.map((h) => <li key={h.url}><a href={h.url}><Fritekst tekst={h.tekst} /></a></li>)}
      </ul>
    </>
  );
}

export function Omtale({ sted }: { sted: Sted }) {
  return (
    <>
      {sted.omtale && (<><h3>{t('kort.omStedet')}</h3><p><Fritekst tekst={sted.omtale} /></p></>)}
      {sted.anlegg && <p><a href={sted.anlegg}>{t('kort.anlegg')}</a></p>}
    </>
  );
}

export function Kildeliste({ sted }: { sted: Sted }) {
  return (
    <ul class="kilder">
      {sted.kilder.map((k) => (
        <li key={k.hva + k.url}><a href={k.url}>{`${t(`kilde.${k.hva}`)}: ${new URL(k.url).hostname.replace(/^www\./, '')}`}</a></li>
      ))}
    </ul>
  );
}

/** "Topptur", the area and the drive, with the ferry said. */
export function stedMeta(sted: Sted): string {
  const tid = sted.kjoretid === null ? null : t(sted.ferje ? 'kort.ferje' : 'kort.kjoretid', { tid: kjoretid(sted.kjoretid) });
  return [sted.omrade, t(`type.${sted.type}`), tid].filter(Boolean).join(' · ');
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
  modus: Modus;
  foreldet: boolean;
}

/** SAFETY rule 4: an unranked steep line has no percentage anywhere. */
export function UrangertTall({ sted, sjanse }: { sted: Sted; sjanse: number | null }) {
  if (sted.type === 'bratt') return <p class="sjanse-inne">{t('liste.ikkeRangert')}</p>;
  return sjanse === null ? null : <p class="sjanse-inne">{t('kort.sjanseInne', { n: sjanse })}</p>;
}

/** What "Mer om stedet" holds. */
function Innhold({ sted, hoyde, dag, iDag, data, varsomDag, urangert, hentet, modus, foreldet }: InnholdProps) {
  const grunner = forModus(dag.grunner, modus);
  return (
    <>
      {modus === 'pudder' && urangert && <UrangertTall sted={sted} sjanse={dag.sjanse} />}
      <Snoprofil data={data} iDag={iDag} valgt={dag.dato} storrelse="kort" />
      <Tegnforklaring />
      <p class="liten">{t('kort.hoyde', { m: hoyde })}</p>
      <Vaer dag={dag} />
      <h3>{t('kort.grunner')}</h3>
      {grunner.length > 0 ? <Grunner grunner={grunner} dato={dag.dato} /> : <p>{t('kort.ingenGrunner')}</p>}
      {/* An old warning is not quoted: its level name and problems would read as today's. */}
      {!foreldet && (<><h3>{t('kort.varsel')}</h3><Varsel dag={varsomDag} /></>)}
      <Parkering sted={sted} />
      <Hensyn sted={sted} />
      <Omtale sted={sted} />
      <h3>{t('kort.kilder')}</h3>
      <Kildeliste sted={sted} />
      {hentet && <p class="liten">{t('kort.hentet', { tid: tidspunkt(hentet) })}</p>}
    </>
  );
}

export function Stedskort({ sted, prognose, dato, iDag, region, varsom, skjult = false, hentet = null, modus = 'pudder', helg = false, side = false, foreldet = varsom === 'skjul' }: StedskortProps) {
  const [apnet, settApnet] = useState(false);
  const dag = prognose.dager.find((d) => d.dato === dato);
  if (!dag) return null;
  const r = rangeringNa(sted.type, dag, varsom);
  const vent = ventFor(dag, modus);
  const data = fraPrognose(prognose, iDag);
  const varsomDag = region?.dager.find((d) => d.dato === dato) ?? null;
  // Old data is greyed also when we don't know what time it is from.
  const gammel = skjult ? (hentet ?? true) : null;
  const fare = (
    <Farefelt
      fare={dag.fare} vent={vent} regionType={region?.type ?? null} dagerFrem={dagerMellom(iDag, dato)} gjelder={dato}
      gammeltFra={varsom === 'fersk' ? null : (region?.hentet ?? true)} foreldet={foreldet}
    />
  );
  // Level 3 and "vent" come first in the card. Otherwise the badge has its fixed place under the name.
  const forst = vent !== null || (dag.fare.niva ?? 0) >= 3;
  const ned = r.rangert && !skjult && !foreldet ? nedTekst(dag, r) : null;
  const korte = sterkeste(dag.grunner, modus);
  const meta = stedMeta(sted);

  return (
    <article class={`kort${skjult ? ' er-gammel' : ''}${r.rangert ? '' : ' kort-urangert'}`} id={sted.id}>
      {!r.rangert && <p class="kort-ikke">{ikkeTekst(sted, dag, r, iDag, foreldet)}</p>}
      {forst && fare}
      <header class="kort-hode">
        <div>
          <h2>{sted.navn}</h2>
          <p class="kort-meta">{meta}</p>
        </div>
        {r.rangert && (modus === 'pudder' ? <SjanseTall sjanse={dag.sjanse} gammel={gammel} /> : <Utprovd modus={modus} />)}
      </header>
      {!forst && fare}
      {sted.type === 'bratt' && r.rangert && !foreldet && <Skredproblem dag={varsomDag} />}
      {ned && <p class="liten">{ned}</p>}
      {helg && r.rangert && <p class="liten">{t('helg.dag', { dag: ukedag(dato) })}</p>}
      <div class="stripe-med-navn">
        <p class="liten">{t('stripe.merke')}</p>
        <Snoprofil data={data} iDag={iDag} valgt={dato} />
      </div>
      {korte.length > 0 && <Grunner grunner={korte} dato={dato} />}
      {side ? (
        <>
          <a class="kort-mer" href={`#${sted.id}`}>{t('kort.mer')}</a>
          {/* SAFETY rule 10: in every card. */}
          <FastLinje />
        </>
      ) : (
        /* The long part is built the first time the card is opened: there can be a hundred cards. */
        <details onToggle={(e) => { if (e.currentTarget.open) settApnet(true); }}>
          <summary>{t('kort.mer')}</summary>
          <div class="kort-inne">
            {apnet && <Innhold sted={sted} hoyde={prognose.hoyde} dag={dag} iDag={iDag} data={data} varsomDag={varsomDag} urangert={!r.rangert} hentet={hentet} modus={modus} foreldet={foreldet} />}
            {/* SAFETY rule 10: in every card, opened or not. */}
            <FastLinje />
          </div>
        </details>
      )}
    </article>
  );
}
