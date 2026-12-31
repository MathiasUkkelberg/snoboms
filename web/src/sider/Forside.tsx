// The front page, top to bottom: the answer and its danger, old data, the day, the list, steep lines, what we don't know.
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { alder, ferskhet, trinn, type Dato, type Sjanse, type Sted } from '../contracts.ts';
import { t } from '../i18n/index.ts';
import { sterkeste } from '../i18n/grunn.ts';
import { BratteBryter, Dagvelger, Grunner, Melding } from '../stil/komponenter/Smatt.tsx';
import { Stedskort, type Region } from '../stil/komponenter/Stedskort.tsx';
import { Svar } from '../stil/komponenter/Svar.tsx';
import type { Data } from '../app/data.ts';
import { dagValg, hentetTid, svarValg, utvalg, type Rad, type Svarvalg } from '../app/utvalg.ts';

export interface ForsideProps {
  data: Data;
  na: Date;
  /** The day in the URL, unchecked. */
  onske: string | null;
  velg: (dato: Dato) => void;
}

export function Forside({ data, na, onske, velg }: ForsideProps) {
  const { meta, steder, prognose, varsom, treff } = data;
  // Off every time the page opens, on purpose.
  const [visBratte, settVisBratte] = useState(false);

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
      <a class="hopp" href="#lista">{t('nav.hopp')}</a>
      <div aria-live="polite" aria-atomic="true">
        <Sentence valg={svarValg(turer, varselAlder, skjult)} dato={valgt} iDag={iDag} region={region} varsomFersk={varselAlder === 'fersk'} />
      </div>
      {skjult ? <Melding slag="skjul" hentet={hentet} /> : fersk === 'gammel' && <Melding slag="gammel" hentet={hentet} />}

      {dager.length > 0 && (
        <div ref={velger} class="velger">
          <Dagvelger dager={dager} valgt={valgt} iDag={iDag} velg={velg} />
        </div>
      )}
      {valgt > iDag && fram && <p class="forbehold">{fram.tekst.nb}</p>}

      {dager.length > 0 && (
        <>
          <section id="lista" tabIndex={-1} aria-labelledby="turene">
            <h2 class="seksjon" id="turene">{t('liste.turer')}</h2>
            {vinter && <p class="forbehold">{vinter.tekst.nb}</p>}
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
          {antallBratte > 0 && <BratteBryter antall={antallBratte} pa={visBratte} endre={settVisBratte} />}
          {visBratte && antallBratte > 0 && (
            <section aria-labelledby="bratte">
              <h2 class="seksjon" id="bratte">{t('liste.bratte')}</h2>
              {bratte.rangert.map(kort)}
              {bratte.urangert.map(kort)}
            </section>
          )}
        </>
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
