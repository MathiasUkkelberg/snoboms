// The front page, top to bottom: the answer and its danger, old data, the day, the list and the map, what we don't know.
// On a phone the list or the map; from 1000 px side by side.
import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { alder, ferskhet, trinn, type Dato, type Sjanse, type Sted } from '../contracts.ts';
import { t } from '../i18n/index.ts';
import { sterkeste } from '../i18n/grunn.ts';
import { BratteBryter, Dagvelger, Grunner, Melding, Visvelger, type Vis } from '../stil/komponenter/Smatt.tsx';
import { Stedskort, type Region } from '../stil/komponenter/Stedskort.tsx';
import { Svar } from '../stil/komponenter/Svar.tsx';
import type { Data } from '../app/data.ts';
import { Kartdel } from '../app/Kartdel.tsx';
import { dagValg, hentetTid, kartRader, svarValg, utvalg, type Rad, type Svarvalg } from '../app/utvalg.ts';

export interface ForsideProps {
  data: Data;
  na: Date;
  /** The day in the URL, unchecked. */
  onske: string | null;
  velg: (dato: Dato) => void;
  /** List or map, on a narrow screen. */
  vis: Vis;
  velgVis: (vis: Vis) => void;
}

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

export function Forside({ data, na, onske, velg, vis, velgVis }: ForsideProps) {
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
  const { iDag, dager, valgt } = dagValg(prognose.dager, na, onske);
  // With no day left in the data, everything we have is from the past.
  const skjult = fersk === 'skjul' || dager.length === 0;
  const { turer, bratte } = utvalg(steder, prognose, valgt, varselAlder, skjult);
  const antallBratte = bratte.rangert.length + bratte.urangert.length;
  const region = (s: Sted): Region | null => varsom.regioner.find((r) => r.id === s.varsomRegion) ?? null;

  const { pastander } = treff;
  const vinter = pastander.find((p) => p.id === 'denne-vinteren');
  const fram = pastander.find((p) => p.id === 'varsler-fram');
  const uprovd = pastander.filter((p) => p.dom !== 'bevist' && p !== vinter);

  const kort = (r: Rad) => (
    <Stedskort
      key={r.sted.id} sted={r.sted} prognose={r.prognose} dato={valgt} iDag={iDag} region={region(r.sted)}
      varsom={varselAlder} skjult={skjult} hentet={hentet}
    />
  );

  // A place that isn't on show (another filter, steep lines off) is not chosen.
  const rader = kartRader(turer, bratte, visBratte);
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
  const vinterForbehold = vinter && <p class="forbehold">{vinter.tekst.nb}</p>;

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
  }, [valgt]);

  return (
    <div class={skjult ? 'forside forside-skjult' : 'forside'}>
      {listeVises && harKart && <a class="hopp" href="#lista">{t('nav.hopp')}</a>}
      <div aria-live="polite" aria-atomic="true">
        <Sentence valg={svarValg(turer, varselAlder, skjult)} dato={valgt} iDag={iDag} region={region} varsomFersk={varselAlder === 'fersk'} />
      </div>
      {skjult ? <Melding slag="skjul" hentet={hentet} /> : fersk === 'gammel' && <Melding slag="gammel" hentet={hentet} />}

      {dager.length > 0 && (
        <div ref={velger} class="velger">
          <Dagvelger dager={dager} valgt={valgt} iDag={iDag} velg={velg} />
        </div>
      )}
      {harKart && <Visvelger vis={vis} velg={velgVisning} />}
      {valgt > iDag && fram && <p class="forbehold">{fram.tekst.nb}</p>}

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
              <Kartdel data={data} dato={valgt} iDag={iDag} na={na} rader={rader} valgt={valgtId} velg={velgIKartet} />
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

      {uprovd.length > 0 && (
        <section aria-labelledby="ubevist" class="ubevist">
          <h2 class="seksjon" id="ubevist">{t('ubevist.overskrift')}</h2>
          {uprovd.map((p) => <p key={p.id}>{p.tekst.nb}</p>)}
        </section>
      )}
    </div>
  );
}

interface SentenceProps {
  valg: Svarvalg | null;
  dato: Dato;
  iDag: Dato;
  region: (s: Sted) => Region | null;
  varsomFersk: boolean;
}

function Sentence({ valg, dato, iDag, region, varsomFersk }: SentenceProps) {
  if (valg === null) return <section class="svar"><h1>{t('liste.ingenSteder')}</h1></section>;
  if (!valg.topp) return <Svar dato={dato} iDag={iDag} topp={null} grunn={valg.grunn} />;
  const { sted, dag } = valg.topp;
  const r = region(sted);
  const grunner = sterkeste(dag.grunner);
  return (
    <>
      <Svar
        dato={dato} iDag={iDag}
        // A ranked place always has a chance: without one, modus.pudder is null and rangverdi() keeps it out.
        topp={{ sted, dag: dag as typeof dag & { sjanse: Sjanse }, regionType: r?.type ?? null }}
        gammeltFra={varsomFersk ? null : (r?.hentet ?? true)}
      />
      {/* Where, which day and why: the reasons follow the sentence, after its danger. */}
      {grunner.length > 0 && <div class="svar-grunner"><Grunner grunner={grunner} dato={dato} /></div>}
    </>
  );
}
