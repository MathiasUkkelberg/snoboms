// The front page, top to bottom: the answer and its danger, old data, day, mode and filters, the list and the map, the days
// ahead, what we don't know, the way to "Treffer vi?". On a phone the list or the map; from 1000 px side by side.
import { Fragment, type ComponentChildren } from 'preact';
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
  alder, ferskhet, rangeringNa, trinn, ventFor, type Dato, type Fare, type Modus, type Sjanse, type Sted, type Tid,
} from '../contracts.ts';
import { dagNavn, t, tall, tidspunkt, ukedag } from '../i18n/index.ts';
import { sterkeste } from '../i18n/grunn.ts';
import { BratteBryter, Dagvelger, Grunner, Melding, Visvelger, type Vis } from '../stil/komponenter/Smatt.tsx';
import { stedMeta, Stedskort, type Region } from '../stil/komponenter/Stedskort.tsx';
import { Svar } from '../stil/komponenter/Svar.tsx';
import { NesteDager } from '../stil/komponenter/NesteDager.tsx';
import { Fritekst } from '../stil/komponenter/Sprak.tsx';
import { Filtre, Modusvelger, StormdagLinje, TomtFilter, type Filter } from '../stil/komponenter/Valg.tsx';
import type { Data } from '../app/data.ts';
import { hentOmrader, useEkstra } from '../app/ekstra.ts';
import { Kartdel } from '../app/Kartdel.tsx';
import { OM, TREFFER_VI } from '../app/url.ts';
import {
  dagValg, filtrer, grunnerVedTall, helgeDager, helgTall, hentetTid, kartRader, prognoseVedTall, svarValg, utvalg, type Rad, type Svarvalg,
} from '../app/utvalg.ts';

export interface ForsideProps {
  data: Data;
  /** The data is the copy saved on the device: the network didn't answer. */
  lagret: boolean;
  na: Date;
  /** The day in the URL, unchecked: a date or "helg". */
  onske: string | null;
  velg: (dag: string) => void;
  /** List or map, on a narrow screen. */
  vis: Vis;
  velgVis: (vis: Vis) => void;
  modus: Modus;
  velgModus: (modus: Modus) => void;
  filter: Filter;
  velgFilter: (filter: Filter) => void;
  /** A page is open over the front page. It stays as it was, out of sight. */
  skjules: boolean;
}

/**
 * The claims the front page may repeat below the list while they aren't proven. Picked by id: the other claims stand on
 * "Treffer vi?", and this page gets no more caveats when they arrive. The winter's claim has its own place, at the list.
 */
const FORBEHOLD = ['forer-tall', 'varsler-fram'];

/** The same width as the side-by-side layout in side.css. */
const BRED = '(min-width: 1000px)';
function useBred(): boolean {
  const [bred, sett] = useState(() => matchMedia(BRED).matches);
  useEffect(() => {
    const medie = matchMedia(BRED);
    const bytt = () => sett(medie.matches);
    medie.addEventListener('change', bytt);
    return () => medie.removeEventListener('change', bytt);
  }, []);
  return bred;
}

export function Forside({ data, lagret, na, onske, velg, vis, velgVis, modus, velgModus, filter, velgFilter, skjules }: ForsideProps) {
  const { meta, steder, prognose, varsom, treff } = data;
  // Off every time the page opens, on purpose.
  const [visBratte, settVisBratte] = useState(false);
  // The place chosen in the list or on the map. A link to a place chooses it.
  const [onsketSted, settSted] = useState<string | null>(() => location.hash.slice(1) || null);
  // Set when the map chose: the card is then brought into view. A choice in the list moves nothing.
  const [fraKart, settFraKart] = useState<{ id: string } | null>(null);
  const bred = useBred();

  const fersk = ferskhet(meta, na);
  const varselAlder = trinn(alder(meta, 'varsom', na));
  const hentet = hentetTid(meta, na);
  const { iDag, dager, valgt } = dagValg(prognose.dager, na, onske === 'helg' ? null : onske);
  // With no day left in the data, everything we have is from the past.
  const skjult = fersk === 'skjul' || dager.length === 0;
  const helgedager = helgeDager(dager, iDag);
  const erHelg = onske === 'helg' && helgedager.length > 0;
  const utvalgte = filtrer(steder, filter);
  const liste = utvalg(utvalgte, prognose, erHelg ? helgedager : valgt, varselAlder, skjult, modus);
  const { turer, bratte } = liste;
  // One day for the sentence and the map: in "Helga" the top place's, so that badges, terrain and symbols agree.
  const visDato = erHelg ? ((skjult ? undefined : turer.rangert[0]?.dag.dato) ?? helgedager[0]!) : valgt;
  const kartet = erHelg ? utvalg(utvalgte, prognose, visDato, varselAlder, skjult, modus) : liste;
  // Said in place of the answer: a filter that leaves no tour or lift.
  const tomtFilter = (filter.kjoretid !== null || filter.type !== null) && !utvalgte.some((s) => s.type !== 'bratt');
  const antallBratte = bratte.rangert.length + bratte.urangert.length;
  // The map is not loaded under a place page opened from a link: nothing has shown it yet, and it has no size there.
  const harVaertSynlig = useRef(false);
  harVaertSynlig.current ||= !skjules;
  // The button that removes a filter removes itself: the focus goes to what it changed.
  const fraTomt = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (fraTomt.current === null) return;
    document.querySelectorAll('.filtre fieldset')[fraTomt.current]?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    fraTomt.current = null;
  });
  const omrader = useEkstra(meta.kjort, () => hentOmrader(meta.kjort));
  const region = (s: Sted): Region | null => varsom.regioner.find((r) => r.id === s.varsomRegion) ?? null;

  const { pastander } = treff;
  const vinter = pastander.find((p) => p.id === 'denne-vinteren');
  const fram = pastander.find((p) => p.id === 'varsler-fram');
  // The note about days ahead stands above the list on such a day, and is then not said again below it.
  const framOver = fram !== undefined && (erHelg ? helgedager.some((d) => d > iDag) : valgt > iDag);
  const uprovd = pastander.filter((p) => p.dom !== 'bevist' && FORBEHOLD.includes(p.id) && !(framOver && p.id === fram?.id));

  const helgLinjer = (r: Rad) => {
    if (!erHelg || skjult) return null;
    // Only Pudder has numbers to set side by side. The other modes say which day is better, when one clearly is.
    if (modus !== 'pudder') return null;
    const r2 = region(r.sted);
    return <Helgetall dager={helgTall(r, helgedager, varselAlder)} gammeltVarsel={varselAlder === 'fersk' ? null : (r2?.hentet ?? true)} />;
  };

  const kort = (r: Rad) => (
    <Fragment key={r.sted.id}>
      {helgLinjer(r)}
      {/* A card that compared the two weekend days names its day itself. */}
      {erHelg && !r.helg && <p class="helgedag">{dagNavn(r.dag.dato, iDag)}</p>}
      <Stedskort
        sted={r.sted}
        // The card has its number in Pudder when the place is ranked.
        prognose={prognoseVedTall(
          r.prognose, r.dag.dato, modus === 'pudder' && r.dag.sjanse !== null && rangeringNa(r.sted.type, r.dag, varselAlder).rangert,
        )}
        dato={r.dag.dato} iDag={iDag} region={region(r.sted)}
        varsom={varselAlder} skjult={skjult} hentet={hentet} modus={modus} helg={erHelg && r.helg === true} side
        // SAFETY rule 6, by the warning's own age: old weather must not hide a fresh danger level.
        foreldet={varselAlder === 'skjul'}
      />
    </Fragment>
  );

  // A place that isn't on show (another filter, steep lines off) is not chosen.
  const rader = kartRader(kartet.turer, kartet.bratte, visBratte);
  const valgtRad = rader.find((r) => r.sted.id === onsketSted) ?? null;
  const valgtId = valgtRad?.sted.id ?? null;
  const harKart = dager.length > 0;
  const kartVises = harKart && (bred || vis === 'kart');
  const listeVises = bred || !kartVises;
  // A tap on "Kart": the map starts below the answer, so the switch goes to the top. Without animation, and only on a
  // tap, so that a link with ?vis=kart opens at the answer and its danger.
  const [tilKartet, settTilKartet] = useState<object | null>(null);
  // A place chosen before the tap keeps its card under the map, not as a sheet over it, until the map is used.
  const [arkIFlyt, settArkIFlyt] = useState(false);
  const velgVisning = (v: Vis) => {
    velgVis(v);
    if (v !== 'kart') return;
    settTilKartet({});
    settArkIFlyt(true);
  };
  // The card under the map has no id. WebKit follows a link to a place (#id) to a new card with that id too, some time
  // after the tap, and holds the page there with the map out of sight. Before the scroll below, which lays the page out.
  useLayoutEffect(() => {
    document.querySelector('.kartark article')?.removeAttribute('id');
  });
  useLayoutEffect(() => {
    if (tilKartet) document.querySelector('.visvelger')?.scrollIntoView({ block: 'start' });
  }, [tilKartet]);

  // The skip link stands first in index.html, so that Tab reaches it before the header. Shown when there is a list.
  const harHopp = !skjules && listeVises && harKart;
  useLayoutEffect(() => {
    const hopp = document.querySelector<HTMLElement>('.hopp');
    if (!hopp || !harHopp) return;
    hopp.hidden = false;
    return () => { hopp.hidden = true; };
  }, [harHopp]);

  const velgIKartet = (id: string | null) => {
    settSted(id);
    settArkIFlyt(false);
    if (id) settFraKart({ id });
  };

  // Mark the chosen card in the list. The card itself belongs to the design and takes no such prop.
  useLayoutEffect(() => {
    for (const k of document.querySelectorAll('.listespalte article.kort')) {
      const er = k.id === valgtId;
      k.classList.toggle('er-valgt', er);
      if (er) k.setAttribute('aria-current', 'true');
      else k.removeAttribute('aria-current');
    }
  });

  useEffect(() => {
    if (!fraKart) return;
    // The card under the map on a phone, otherwise the one in the list.
    const ark = document.querySelector('.kartark');
    // On a phone with the card as a sheet over the bottom of the screen, the map goes to the top above it.
    const mal = ark && getComputedStyle(ark).position === 'sticky' ? document.querySelector('.kart-ramme')
      : (ark ?? document.getElementById(fraKart.id));
    mal?.scrollIntoView({ block: 'start' });
  }, [fraKart]);

  const lukkArk = () => {
    settSted(null);
    document.querySelector<HTMLElement>('.kart-flate canvas')?.focus({ preventScroll: true });
  };
  const bratteBryter = antallBratte > 0 && <BratteBryter antall={antallBratte} pa={visBratte} endre={settVisBratte} />;
  const vinterForbehold = vinter && <p class="forbehold"><Fritekst tekst={vinter.tekst} /></p>;

  // On a narrow screen nine days don't fit: keep the chosen one in view without moving the page.
  const velger = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const rad = velger.current?.querySelector<HTMLElement>('.dagvelger');
    const knapp = rad?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!rad || !knapp) return;
    const r = rad.getBoundingClientRect();
    const k = knapp.getBoundingClientRect();
    if (k.right > r.right) rad.scrollLeft += k.right - r.right;
    else if (k.left < r.left) rad.scrollLeft -= r.left - k.left;
  }, [valgt, erHelg, skjules]);

  return (
    <div class={skjult ? 'forside forside-skjult' : 'forside'} hidden={skjules}>
      {tomtFilter ? (
        <>
          <h1 class="bare-skjermleser">{t('app.undertittel')}</h1>
          <TomtFilter
            filter={filter}
            endre={(f) => {
              fraTomt.current = f.kjoretid !== filter.kjoretid ? 0 : 1;
              velgFilter(f);
            }}
          />
        </>
      ) : (
        <div aria-live="polite" aria-atomic="true">
          <Sentence
            valg={svarValg(turer, varselAlder, skjult, liste.utenfor)} dato={visDato} iDag={iDag} region={region}
            varsomFersk={varselAlder === 'fersk'} modus={modus} helg={erHelg ? helgLinjer : null}
          />
        </div>
      )}
      {/* A saved copy is called old whatever its age: a newer warning may be out. */}
      {skjult ? <Melding slag="skjul" hentet={hentet} /> : (fersk === 'gammel' || lagret) && <Melding slag="gammel" hentet={hentet} />}

      {dager.length > 0 && (
        <div ref={velger} class="velger">
          <Dagvelger
            dager={dager} valgt={valgt} iDag={iDag} velg={velg}
            {...(helgedager.length > 0 ? { helg: { valgt: erHelg, velg: () => velg('helg') } } : {})}
          />
        </div>
      )}
      {/* Never folded away: in Stormdag its fixed line about avalanches has to be on the page. */}
      <div class="valg">
        <Modusvelger valgt={modus} velg={velgModus} iDag={iDag} pastander={pastander} />
        <Filtre filter={filter} endre={velgFilter} />
      </div>
      {harKart && <Visvelger vis={vis} velg={velgVisning} />}
      {/* A button, not a link: the address keeps the day and the filters, and no "#" that would be read as a page. */}
      {harKart && listeVises && (
        <button
          type="button" class="til-neste"
          onClick={() => {
            const mal = document.getElementById('neste-dager');
            mal?.focus({ preventScroll: true });
            mal?.scrollIntoView({ block: 'start' });
          }}
        >
          {t('neste.overskrift')}
          <span aria-hidden="true"> ↓</span>
        </button>
      )}
      {framOver && <p class="forbehold"><Fritekst tekst={fram.tekst} /></p>}

      {harKart && (
        <div class="spalter">
          {listeVises && (
            <div
              key="liste" class="listespalte"
              onClick={(e) => {
                const mal = e.target as Element;
                const kortet = mal.closest('article.kort');
                if (kortet && !mal.closest('a')) settSted(kortet.id);
              }}
            >
              <section id="lista" tabIndex={-1} aria-labelledby="turene">
                <h2 class="seksjon" id="turene">{t('liste.turer')}</h2>
                {vinterForbehold}
                {turer.rangert.map(kort)}
                <p class="antall">
                  {steder.length > 0 ? t('liste.sjekket', { n: steder.length }) : t('liste.ingenSteder')}
                </p>
              </section>
              {turer.urangert.length > 0 && (
                <section aria-labelledby="urangert">
                  <h2 class="seksjon" id="urangert">{t('liste.ikkeRangert')}</h2>
                  {turer.urangert.map(kort)}
                </section>
              )}
              {bratteBryter}
              {visBratte && antallBratte > 0 && (
                <section aria-labelledby="bratte">
                  <h2 class="seksjon" id="bratte">{t('liste.bratte')}</h2>
                  {bratte.rangert.map(kort)}
                  {bratte.urangert.map(kort)}
                </section>
              )}
            </div>
          )}
          {kartVises && (
            <div key="kart" class="kartspalte">
              {/* Beside the list these stand in the list. */}
              {!bred && vinterForbehold}
              {!bred && bratteBryter}
              {/* The switch to the map scrolls past the mode row, so the line comes along. */}
              {!bred && modus === 'stormdag' && <StormdagLinje />}
              {/* In "Helga" no day is pressed, and the map shows one of the two. */}
              {erHelg && <p class="helgedag">{dagNavn(visDato, iDag)}</p>}
              {harVaertSynlig.current && (
                <Kartdel data={data} dato={visDato} iDag={iDag} na={na} rader={rader} valgt={valgtId} velg={velgIKartet} modus={modus} />
              )}
              {!bred && (
                <>
                  <p class="bare-skjermleser" role="status">{valgtRad?.sted.navn}</p>
                  {valgtRad && (
                    <section class={arkIFlyt ? 'kartark kartark-i-flyt' : 'kartark'} aria-label={valgtRad.sted.navn}>
                      <button type="button" class="kartark-lukk" onClick={lukkArk}>{t('kart.lukk')}</button>
                      {kort(valgtRad)}
                    </section>
                  )}
                </>
              )}
            </div>
          )}
        </div>
      )}

      {listeVises && (
        <div id="neste-dager" tabIndex={-1}>
          <NesteDager omrader={omrader} iDag={iDag} regioner={varsom.regioner} varsom={varselAlder} skjult={skjult} />
        </div>
      )}

      {uprovd.length > 0 && (
        <section aria-labelledby="ubevist" class="ubevist">
          <h2 class="seksjon" id="ubevist">{t('ubevist.overskrift')}</h2>
          {uprovd.map((p) => <p key={p.id}><Fritekst tekst={p.tekst} /></p>)}
        </section>
      )}
      <p class="treff-lenke"><a href={`#${TREFFER_VI}`}>{t('treff.lenke')}</a></p>
      <p class="om-lenke"><a href={`#${OM}`}>{t('om.lenke')}</a></p>
    </div>
  );
}

interface SentenceProps {
  valg: Svarvalg | null;
  dato: Dato;
  iDag: Dato;
  region: (s: Sted) => Region | null;
  varsomFersk: boolean;
  modus: Modus;
  /** "Helga": what both days give the place the sentence names. */
  helg: ((r: Rad) => ComponentChildren) | null;
}

/** A day's danger in a few words, beside that day's number. */
function fareKort(f: Fare): string {
  if (f.status === 'varslet') return t('fare.faregrad', { n: f.niva });
  if (f.status === 'tendens') return t('fare.tendens', { n: f.niva });
  return t(f.status === 'mangler' ? 'fare.mangler' : 'fare.ikkeVurdert');
}

/** Saturday and Sunday for one place. The danger stands before the number, on every line: either day can be the serious one. */
function Helgetall({ dager, gammeltVarsel }: { dager: ReturnType<typeof helgTall>; gammeltVarsel: Tid | true | null }) {
  if (dager.length === 0) return null;
  return (
    <div class="helgetall">
      <ul aria-label={t('helg.velgLang')}>
        {dager.map(({ dag, tall: sjanse }) => {
          const vent = ventFor(dag, 'pudder');
          return (
            <li key={dag.dato}>
              <strong>{ukedag(dag.dato)}</strong>
              {': '}
              {vent && <span class="helg-vent">{t(`vent.${vent}`)}</span>}
              {`${fareKort(dag.fare).toLowerCase()} · ${sjanse === null ? t('liste.ikkeRangert').toLowerCase() : t('enhet.prosent', { n: tall(sjanse) })}`}
            </li>
          );
        })}
      </ul>
      {gammeltVarsel && <p>{gammeltVarsel === true ? t('fare.hentetUkjent') : t('fare.hentet', { tid: tidspunkt(gammeltVarsel) })}</p>}
    </div>
  );
}

function Sentence({ valg, dato, iDag, region, varsomFersk, modus, helg }: SentenceProps) {
  if (valg === null) return <section class="svar"><h1>{t('liste.ingenSteder')}</h1></section>;
  if (!valg.topp) return <Svar dato={dato} iDag={iDag} modus={modus} topp={null} grunn={valg.grunn} />;
  const { sted, dag } = valg.topp;
  const r = region(sted);
  const grunner = sterkeste(grunnerVedTall(dag.grunner, modus === 'pudder'), modus);
  return (
    <>
      <Svar
        dato={dato} iDag={iDag} modus={modus}
        // A ranked place always has a chance: without one, every mode value is null and rangverdi() keeps it out.
        topp={{ sted, dag: dag as typeof dag & { sjanse: Sjanse }, regionType: r?.type ?? null }}
        gammeltFra={varsomFersk ? null : (r?.hentet ?? true)}
      />
      {/* How far it is and what kind of place, before anybody decides on the name alone. */}
      <p class="svar-meta">{sted.kjoretid === null ? `${stedMeta(sted)} · ${t('side.ingenKjoretid')}` : stedMeta(sted)}</p>
      {helg && (modus === 'pudder' ? helg(valg.topp) : valg.topp.helg && <p class="svar-meta">{t('helg.dag', { dag: ukedag(dag.dato) })}</p>)}
      {/* Where, which day and why: the reasons follow the sentence, after its danger. */}
      {grunner.length > 0 && <div class="svar-grunner"><Grunner grunner={grunner} dato={dato} /></div>}
    </>
  );
}
