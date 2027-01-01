// The place page (#<id>), in the order of spec WP15: danger, chance and reasons, snow profile, weather, best day, observations,
// drive and parking, considerations, links, rule 10. The app owns the route, the back button and the focus.
import { Fragment, type ComponentChildren } from 'preact';
import {
  rangeringNa, ventFor, type Dato, type Ferskhet, type Modus, type Observasjon, type Profil, type Sted, type StedPrognose, type Tid,
} from '../../contracts.ts';
import { forModus } from '../../i18n/grunn.ts';
import { dagerMellom, dagNavn, kjoretid, t, tall, tidspunkt } from '../../i18n/index.ts';
import { FullProfil } from '../../snoprofil/FullProfil.tsx';
import { Farefelt } from './Faremerke.tsx';
import { Dagvelger, FastLinje, Grunner, SjanseTall } from './Smatt.tsx';
import {
  Hensyn, ikkeTekst, Kildeliste, nedTekst, Omtale, Parkering, Skredproblem, stedMeta, UrangertTall, Vaer, type Region,
} from './Stedskort.tsx';
import { StormdagLinje, Utprovd } from './Valg.tsx';
import { Varsel } from './Varsel.tsx';
import { Fritekst, varselTekst } from './Sprak.tsx';

const storForbokstav = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

export interface BesteDagProps {
  sted: Sted; prognose: StedPrognose; iDag: Dato; region: Region | null; varsom: Ferskhet; skjult?: boolean;
  velg?: (d: Dato) => void;
  /** The warnings are over 30 h old: no danger level. Follows `varsom` when not given. */
  foreldet?: boolean;
}

/** The best day is shown only when rangeringNa() ranks it, and never without that day's danger beside it. */
export function BesteDag({ sted, prognose, iDag, region, varsom, skjult = false, velg, foreldet = varsom === 'skjul' }: BesteDagProps) {
  const dato = prognose.besteDag;
  if (dato === undefined) return null;
  const ramme = (tekst: string) => (
    <section class="beste">
      <h3>{t('beste.overskrift')}</h3>
      <p>{tekst}</p>
    </section>
  );
  if (skjult) return ramme(t('beste.gammel'));
  if (dato === null) return ramme(t('beste.ingen'));
  const dag = dato >= iDag ? prognose.dager.find((d) => d.dato === dato) : undefined;
  if (!dag || !rangeringNa(sted.type, dag, varsom).rangert) return null;
  const navn = dagNavn(dato, iDag);
  return (
    <section class="beste" data-dato={dato}>
      <h3>{t('beste.overskrift')}</h3>
      <div class="beste-hode">
        <p class="beste-dag">{storForbokstav(t('beste.peker', { dag: navn }))}</p>
        <SjanseTall sjanse={dag.sjanse} />
      </div>
      <Farefelt
        fare={dag.fare} vent={ventFor(dag, 'pudder')} regionType={region?.type ?? null} dagerFrem={dagerMellom(iDag, dato)} dagNavn={navn} gjelder={dato}
        gammeltFra={varsom === 'fersk' ? null : (region?.hentet ?? true)} foreldet={foreldet}
      />
      {velg && <button type="button" class="knapp" onClick={() => velg(dato)}>{t('beste.vis', { dag: navn })}</button>}
    </section>
  );
}

/** Regobs ratings within 10 km. null = could not be fetched, undefined = still loading. */
export function Observasjoner({ observasjoner, stedId }: { observasjoner: Observasjon[] | null | undefined; stedId: string }) {
  const naer = (observasjoner ?? [])
    .flatMap((o) => { const n = o.naer.find((x) => x.sted === stedId); return n ? [{ o, km: n.km }] : []; })
    .sort((a, b) => b.o.tid.localeCompare(a.o.tid))
    .slice(0, 5);
  return (
    <section class="obs">
      <h3>{t('obs.overskrift')}</h3>
      {observasjoner === undefined ? <p>{t('obs.laster')}</p>
        : observasjoner === null ? <p>{t('obs.mangler')}</p>
        : naer.length === 0 ? <p>{t('obs.ingen')}</p>
        : (
          <>
            <ul class="obs-liste">
              {naer.map(({ o, km }) => (
                <li key={o.id}>
                  <p class="obs-fore">{o.fore === null ? t('kart.obsUtenFore') : t(`fore.${o.fore}`)}</p>
                  <p class="liten">
                    {[
                      storForbokstav(t('obs.naar', { tid: tidspunkt(o.tid), km: tall(km, 1) })),
                      o.hoyde === null ? null : t('enhet.moh', { n: tall(o.hoyde) }),
                    ].filter(Boolean).join(' · ')}
                  </p>
                  {(o.overflate !== null || o.nysno24 !== null || o.snodybde !== null) && (
                    <p class="liten">
                      {[
                        o.overflate === null ? null : <Fritekst tekst={{ nb: o.overflate, en: null }} />,
                        o.nysno24 === null ? null : t('obs.nysno', { cm: tall(o.nysno24) }),
                        o.snodybde === null ? null : t('obs.dybde', { cm: tall(o.snodybde) }),
                      ].filter(Boolean).map((del, i) => <Fragment key={i}>{i > 0 && ' · '}{del}</Fragment>)}
                    </p>
                  )}
                  <a href={o.lenke}>{t('kart.obsLes')}</a>
                </li>
              ))}
            </ul>
            <p class="liten">{t('obs.kilde')}</p>
          </>
        )}
    </section>
  );
}

/** Drive and parking. */
export function Reise({ sted }: { sted: Sted }) {
  return (
    <section class="reise">
      <h3>{t('side.reise')}</h3>
      <p class="reise-tid">
        {sted.kjoretid === null
          ? t('side.ingenKjoretid')
          : t(sted.ferje ? 'side.kjoretidFerje' : 'side.kjoretid', { tid: kjoretid(sted.kjoretid) })}
      </p>
      <Parkering sted={sted} />
    </section>
  );
}

export interface StedssideProps {
  sted: Sted; prognose: StedPrognose; dato: Dato; iDag: Dato;
  region: Region | null;                                        // null in Sweden
  varsom: Ferskhet;                                             // trinn(alder(meta, 'varsom', now))
  skjult?: boolean;                                             // ferskhet(meta, now) === 'skjul'
  hentet?: Tid | null;
  modus?: Modus;
  profil: Profil | null | undefined;                            // data/profil/<id>.json; undefined = loading
  observasjoner: Observasjon[] | null | undefined;              // obs.json; null = could not be fetched
  velg?: (d: Dato) => void;                                     // shows the day picker and "Vis <dag>"
  tilbake?: () => void;
  /** What is not proven yet. It stands under the name, so it can't push the name off the first screen; at level 3 and up,
   *  and with "vent", it stands after the danger instead. */
  forbehold?: ComponentChildren;
  /** The warnings are over 30 h old: no danger level anywhere on the page. Follows `varsom` when not given. */
  foreldet?: boolean;
}

export function Stedsside({
  sted, prognose, dato, iDag, region, varsom, skjult = false, hentet = null, modus = 'pudder', profil, observasjoner, velg, tilbake, forbehold,
  foreldet = varsom === 'skjul',
}: StedssideProps) {
  const dag = prognose.dager.find((d) => d.dato === dato);
  if (!dag) return null;
  const r = rangeringNa(sted.type, dag, varsom);
  const varsomDag = region?.dager.find((d) => d.dato === dato) ?? null;
  const grunner = forModus(dag.grunner, modus);
  const ned = r.rangert && !skjult && !foreldet ? nedTekst(dag, r) : null;
  const dager = prognose.dager.map((d) => d.dato).filter((d) => d >= iDag);
  const navn = dagNavn(dato, iDag);
  // Nothing of ours stands between the name and a level 3, or the "vent" sentence.
  const alvor = ventFor(dag, modus) !== null || (dag.fare.niva ?? 0) >= 3;
  return (
    <article class={`side${skjult ? ' er-gammel' : ''}`} aria-labelledby="side-navn">
      {tilbake && <button type="button" class="knapp side-tilbake" onClick={tilbake}>{t('side.tilbake')}</button>}
      <header>
        <h2 id="side-navn" tabIndex={-1}>{sted.navn}</h2>
        <p class="kort-meta">{stedMeta(sted)}</p>
      </header>
      {!alvor && forbehold}
      {velg && <Dagvelger dager={dager} valgt={dato} iDag={iDag} velg={velg} />}

      <section class="side-fare">
        <h3 class="bare-skjermleser">{t('fare.overskrift')}</h3>
        {!r.rangert && <p class="kort-ikke">{ikkeTekst(sted, dag, r, iDag, foreldet)}</p>}
        <Farefelt
          fare={dag.fare} vent={ventFor(dag, modus)} regionType={region?.type ?? null} dagerFrem={dagerMellom(iDag, dato)} gjelder={dato}
          gammeltFra={varsom === 'fersk' ? null : (region?.hentet ?? true)} foreldet={foreldet}
        />
        {sted.type === 'bratt' && r.rangert && !foreldet && <Skredproblem dag={varsomDag} />}
        {!foreldet && varselTekst(varsomDag).v && (
          // SAFETY rule 2: open at level 3 and up. Keyed, so another day starts from its own state.
          <details key={dato} open={(dag.fare.niva ?? 0) >= 3}>
            <summary>{t('side.heleVarselet')}</summary>
            <Varsel dag={varsomDag} />
          </details>
        )}
        {modus === 'stormdag' && <StormdagLinje />}
      </section>
      {alvor && forbehold}

      <section class="side-sjanse">
        <div class="beste-hode">
          <h3>{storForbokstav(t('side.sjanse', { dag: navn }))}</h3>
          {modus !== 'pudder' ? <Utprovd modus={modus} />
            : r.rangert ? <SjanseTall sjanse={dag.sjanse} gammel={skjult ? (hentet ?? true) : null} />
            : null}
        </div>
        {modus === 'pudder' && !r.rangert && <UrangertTall sted={sted} sjanse={dag.sjanse} />}
        {ned && <p class="liten">{ned}</p>}
        {grunner.length > 0 ? <Grunner grunner={grunner} dato={dato} /> : <p>{t('kort.ingenGrunner')}</p>}
      </section>

      <section>
        <h3>{t('profil.overskrift')}</h3>
        <FullProfil profil={profil} iDag={iDag} valgt={dato} gammel={skjult} />
        <p class="liten">{t('kort.hoyde', { m: prognose.hoyde })}</p>
      </section>

      <section class="side-vaer"><Vaer dag={dag} /></section>
      {modus === 'pudder' && (
        <BesteDag sted={sted} prognose={prognose} iDag={iDag} region={region} varsom={varsom} skjult={skjult} velg={velg} foreldet={foreldet} />
      )}
      <Observasjoner observasjoner={observasjoner} stedId={sted.id} />
      <Reise sted={sted} />
      <section class="side-hensyn"><Hensyn sted={sted} /></section>
      <section class="side-lenker">
        <h3>{t('side.lenker')}</h3>
        <Omtale sted={sted} />
        <h4>{t('kort.kilder')}</h4>
        <Kildeliste sted={sted} />
        {hentet && <p class="liten">{t('kort.hentet', { tid: tidspunkt(hentet) })}</p>}
      </section>
      <FastLinje />
    </article>
  );
}
