// "Treffer vi?" (phase 3 WP3): everything under the page's own heading, drawn from treff.json alone. The page owns the h1, the
// way back and the focus. Colours are neutral or the snow scale, and the verdicts differ in words. Nothing here ranks anything.
// Most of it is empty for the first weeks, so every part says in words what it is waiting for.
import type { Bakprove, Treff } from '../../contracts.ts';
import { datoNavn, t, tall, tidspunkt, ukedag, type Nokkel } from '../../i18n/index.ts';
import { Fritekst } from './Sprak.tsx';

/** The smallest groups that get a number (contracts.ts, `varsler`). */
const MIN_VURDERINGER = 50;
const MIN_DAGER = 7;
const SESONG = /^\d{4}\/\d{2}$/;

const pst = (x: number) => tall(x);

/** "2024/25 og 2025/26" and "desember 2026" come from the pipeline in Norwegian. Only the words in them are ours to change. */
export function periode(s: string): string {
  const MANEDER = ['januar', 'februar', 'mars', 'april', 'mai', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'desember'];
  return s.split(' og ').map((del) => {
    const [ord = '', ...rest] = del.split(' ');
    const m = MANEDER.indexOf(ord);
    return m < 0 ? del : [t(`dag.maned.${m + 1}` as Nokkel), ...rest].join(' ');
  }).join(` ${t('treff.og')} `);
}

/**
 * The highest and the lowest band that has a number in both winters, with the range of what happened. null when there aren't two
 * such bands, or when the high one did not come out above the low one in every case: then the sentence would not be true.
 */
export function svarTall(bakprove: readonly Bakprove[]) {
  const vintre = bakprove.filter((b) => SESONG.test(b.testet));
  if (vintre.length < 2) return null;
  const felles = (vintre[0]!.kalibrering)
    .filter((k) => vintre.every((b) => b.kalibrering.some((x) => x.fra === k.fra && x.til === k.til && x.faktisk !== null)))
    .sort((a, b) => a.fra - b.fra);
  if (felles.length < 2) return null;
  const spenn = (k: { fra: number; til: number }) => {
    const fikk = vintre.map((b) => b.kalibrering.find((x) => x.fra === k.fra && x.til === k.til)!.faktisk!);
    return { fra: k.fra, til: k.til, min: Math.min(...fikk), maks: Math.max(...fikk) };
  };
  const lav = spenn(felles[0]!), hoy = spenn(felles[felles.length - 1]!);
  return hoy.min > lav.maks ? { lav, hoy } : null;
}
const fraTil = (a: number, b: number) => (pst(a) === pst(b) ? pst(a) : `${pst(a)}–${pst(b)}`);

/** The answer first, then the sentence that says what is not measured here. */
export function TreffSvar({ treff }: { treff: Treff }) {
  const dom = treff.pastander.find((p) => p.id === 'forer-tall')?.dom;
  const tallene = dom === 'bevist' || dom === 'lovende' ? svarTall(treff.bakprove) : null;
  const nokkel: Nokkel = dom === 'bevist' ? 'treff.svar.ja' : dom === 'lovende' ? 'treff.svar.kanskje' : 'treff.svar.vetIkke';
  // The same day and the days ahead are two questions: a number for the first never answers the second.
  const sorterte = [...treff.varsler].sort((x, y) => x.dagerFrem - y.dagerFrem);
  const sammeDag = sorterte.find((v) => v.dagerFrem === 0 && v.andelRett !== null);
  const fram = sorterte.find((v) => v.dagerFrem > 0 && v.andelRett !== null);
  return (
    <div class="tv-svar">
      <p class="tv-hovedsvar">{t(nokkel)}</p>
      {tallene && (
        <p>
          {t('treff.svar.tall', {
            hoyFra: tallene.hoy.fra, hoyTil: tallene.hoy.til, hoy: fraTil(tallene.hoy.min, tallene.hoy.maks),
            lavFra: tallene.lav.fra, lavTil: tallene.lav.til, lav: fraTil(tallene.lav.min, tallene.lav.maks),
          })}
        </p>
      )}
      {sammeDag && <p>{t('treff.svar.varselSammeDag', { pst: pst(sammeDag.andelRett!), n: sammeDag.n })}</p>}
      <p>
        {fram
          ? t(fram.dagerFrem === 1 ? 'treff.svar.varselEnDag' : 'treff.svar.varselFram', { pst: pst(fram.andelRett!), n: fram.n, dager: fram.dagerFrem })
          : t('treff.svar.varselUkjent')}
      </p>
      <p class="tv-skredfare">{t('treff.skredfare')}</p>
      <p class="liten">{t('treff.oppdatert', { tid: tidspunkt(treff.oppdatert) })}</p>
    </div>
  );
}

/** One back-test: per band a bar for what happened and a stake for what we said. The numbers stand as text under each. */
function Fold({ b }: { b: Bakprove }) {
  return (
    <figure class="tv-fold">
      <figcaption>
        <h3>{t('treff.sagt.testet', { periode: periode(b.testet) })}</h3>
        <p class="liten">{t('treff.sagt.tilpasset', { periode: periode(b.tilpasset), n: b.n })}</p>
      </figcaption>
      <ul class="tv-liste">
        {b.kalibrering.map((k) => (
          <li key={k.fra} class="tv-band">
            <p class="tv-band-hode"><b>{t('treff.sagt.gruppe', { fra: k.fra, til: k.til })}</b> <span class="liten">{t('treff.vurderinger', { n: k.n })}</span></p>
            <div class="tv-spor" aria-hidden="true">
              {k.faktisk !== null && <div class="tv-fikk" style={{ width: `${k.faktisk}%` }} />}
              <div class="tv-sagt" style={{ left: `${k.sagt}%` }} />
            </div>
            <p>
              <span class="tv-par">{t('treff.sagt.sagt', { pst: pst(k.sagt) })}</span>{' '}
              <span class="tv-par">{k.faktisk === null ? t('treff.sagt.forLite') : t('treff.sagt.fikk', { pst: pst(k.faktisk) })}</span>
            </p>
          </li>
        ))}
      </ul>
    </figure>
  );
}

export function SagtMotSkjedd({ bakprove }: { bakprove: readonly Bakprove[] }) {
  return (
    <section class="tv-del">
      <h2>{t('treff.sagt.overskrift')}</h2>
      {bakprove.length === 0 ? <p class="tv-tom">{t('treff.sagt.tom')}</p> : (
        <>
          <p>{t('treff.sagt.forklaring')}</p>
          <p class="tv-nokkel liten" aria-hidden="true">
            <span><i class="tv-prove-fikk" /> {t('treff.sagt.tegnFikk')}</span>
            <span><i class="tv-prove-sagt" /> {t('treff.sagt.tegnSagt')}</span>
          </p>
          {bakprove.map((b) => <Fold key={b.testet} b={b} />)}
          <details class="tv-mer">
            <summary>{t('treff.nerd.knapp')}</summary>
            <p class="liten">{t('treff.nerd.forklaring')}</p>
            <ul class="tv-liste">
              {bakprove.map((b) => (
                <li key={b.testet}>
                  <b>{periode(b.testet)}</b>
                  <p>{t('treff.nerd.brier', { modell: tall(b.brier, 3), klima: tall(b.brierKlima, 3) })}</p>
                  <p>{t('treff.nerd.rang', { modell: tall(b.rangkorrelasjon, 2), nysno: tall(b.rangkorrelasjonNysno72, 2) })}</p>
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}

const framNavn = (n: number) => (n === 0 ? t('treff.fram.sammeDag') : n === 1 ? t('treff.fram.enDag') : t('treff.fram.dager', { n }));

function FramListe({ rader }: { rader: Treff['varsler'] }) {
  return (
    <ul class="tv-liste">
      {rader.map((v) => (
        <li key={v.dagerFrem} class="tv-rad">
          <h3>{framNavn(v.dagerFrem)}</h3>
          <p>
            {v.andelRett === null
              ? t('treff.fram.rettForLite', { n: v.n, min: MIN_VURDERINGER })
              : t('treff.fram.rett', { pst: pst(v.andelRett), n: v.n })}
          </p>
          {/* Day 0 is what the other days are compared with, so it has no miss of its own. */}
          {v.dagerFrem > 0 && (
            <p>
              {v.losSnoAvvikCm === null
                ? t('treff.fram.snoForLite', { dager: v.losSnoDager, min: MIN_DAGER })
                : t('treff.fram.sno', { cm: tall(v.losSnoAvvikCm, 1), dager: v.losSnoDager })}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

export function TreffDagerFrem({ varsler }: { varsler: Treff['varsler'] }) {
  const rader = [...varsler].sort((a, b) => a.dagerFrem - b.dagerFrem);
  const harTall = rader.some((v) => v.andelRett !== null || v.losSnoAvvikCm !== null);
  // The same rating counts once for each lead time, so the counts are never added up: the largest one is shown.
  const flest = rader.reduce<Treff['varsler'][number] | null>((a, v) => (v.n > (a?.n ?? 0) ? v : a), null);
  return (
    <section class="tv-del">
      <h2>{t('treff.fram.overskrift')}</h2>
      <p>{t('treff.fram.forklaring')}</p>
      {harTall ? <FramListe rader={rader} /> : (
        <>
          <p class="tv-tom">
            {flest
              ? t('treff.fram.tomTeller', { n: flest.n, min: MIN_VURDERINGER, dag: framNavn(flest.dagerFrem).toLowerCase() })
              : t('treff.fram.tom', { min: MIN_VURDERINGER })}
          </p>
          {rader.length > 0 && (
            <details class="tv-mer">
              <summary>{t('treff.fram.telling')}</summary>
              <FramListe rader={rader} />
            </details>
          )}
        </>
      )}
    </section>
  );
}

export function TreffBom({ bom, varsler }: { bom: Treff['bom']; varsler: Treff['varsler'] }) {
  const sjekket = varsler.some((v) => v.n > 0);
  const dag = (d: string) => `${ukedag(d)} ${datoNavn(d)}`;
  return (
    <section class="tv-del">
      <h2>{t('treff.bom.overskrift')}</h2>
      <p>{t('treff.bom.forklaring')}</p>
      {bom.length === 0 ? <p class="tv-tom">{t(sjekket ? 'treff.bom.ingen' : 'treff.bom.ikkeSjekket')}</p> : (
        <ol class="tv-liste">
          {bom.map((b, i) => (
            <li key={`${b.lenke}-${i}`} class="tv-rad">
              <h3>{b.sted}</h3>
              <p class="liten">{dag(b.dato)}</p>
              <p class="tv-bom-tall">{t('treff.bom.sagt', { pst: b.sagt, fore: t(`fore.${b.fore}`) })}</p>
              <p class="liten">{b.varsletDato === b.dato ? t('treff.bom.sammeDag') : t('treff.bom.vist', { dag: dag(b.varsletDato) })}</p>
              {b.forklaring && <p><Fritekst tekst={b.forklaring} /></p>}
              <a class="tv-lenke" href={b.lenke}>{t('treff.bom.lenke', { sted: b.sted, dato: datoNavn(b.dato) })}</a>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

/** Rank correlation runs from 0 (no link) to 1 (the skiers' own order). It is never written as a percentage. */
export function TreffRegioner({ regioner }: { regioner: Treff['regioner'] }) {
  const med = regioner.filter((r) => r.rangkorrelasjon !== null).sort((a, b) => b.rangkorrelasjon! - a.rangkorrelasjon!);
  const uten = regioner.filter((r) => r.rangkorrelasjon === null);
  const svakest = med.length > 1 ? med[med.length - 1]! : null;
  return (
    <section class="tv-del">
      <h2>{t('treff.region.overskrift')}</h2>
      {med.length === 0 ? <p class="tv-tom">{t('treff.region.tom')}</p> : (
        <>
          {svakest && <p class="tv-hovedsvar">{t('treff.region.svakest', { navn: svakest.navn })}</p>}
          <p>{t('treff.region.forklaring')}</p>
          <ul class="tv-liste">
            {med.map((r) => (
              <li key={r.navn} class="tv-region">
                <p class="tv-band-hode">
                  <b>{r.navn}</b> <span class="liten">{t('treff.vurderinger', { n: r.n })}</span>
                  <b class="tv-verdi">{tall(r.rangkorrelasjon!, 2)}</b>
                </p>
                <div class="tv-spor tv-spor-tynt" aria-hidden="true"><div class="tv-strek" style={{ width: `${Math.max(0, r.rangkorrelasjon!) * 100}%` }} /></div>
              </li>
            ))}
          </ul>
        </>
      )}
      {uten.length > 0 && (
        <p class="liten">{t('treff.region.forLite', { liste: uten.map((r) => `${r.navn} (${r.n})`).join(', ') })}</p>
      )}
    </section>
  );
}

const DOM: Record<Treff['pastander'][number]['dom'], Nokkel> = {
  bevist: 'treff.dom.bevist', lovende: 'treff.dom.lovende', 'ikke-stottet': 'treff.dom.ikkeStottet', 'ikke-testet': 'treff.dom.ikkeTestet',
};
const EMNE: Partial<Record<string, Nokkel>> = {
  'forer-tall': 'treff.emne.tallet', 'varsler-fram': 'treff.emne.fram', 'denne-vinteren': 'treff.emne.vinteren', 'le-side': 'treff.emne.leside',
  'vind-i-hoyden': 'treff.emne.vind', blatur: 'modus.blatur', stormdag: 'modus.stormdag', varfore: 'modus.varfore',
};

/** The claims a hit rate on this page speaks to. With a number showing, "not tested" would be wrong: it is not decided. */
const harTreffandel = (id: string, varsler: Treff['varsler']) =>
  (id === 'varsler-fram' && varsler.some((v) => v.dagerFrem > 0 && v.andelRett !== null))
  || (id === 'denne-vinteren' && varsler.some((v) => v.dagerFrem === 0 && v.andelRett !== null));

export function TreffDommer({ pastander, varsler = [] }: { pastander: Treff['pastander']; varsler?: Treff['varsler'] }) {
  return (
    <section class="tv-del">
      <h2>{t('treff.dommer.overskrift')}</h2>
      {pastander.length === 0 ? <p class="tv-tom">{t('treff.dommer.tom')}</p> : (
        <ul class="tv-liste">
          {pastander.map((p) => {
            const navn = EMNE[p.id];
            const nokkel = p.dom === 'ikke-testet' && harTreffandel(p.id, varsler) ? 'treff.dom.ikkeAvgjort' : DOM[p.dom];
            return (
              <li key={p.id} class="tv-rad tv-pastand" data-dom={p.dom}>
                {navn && <h3>{t(navn)}</h3>}
                <p class="tv-dom">{t(nokkel)}</p>
                <p><Fritekst tekst={p.tekst} /></p>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function TreffUkjent() {
  return (
    <section class="tv-del">
      <h2>{t('treff.ukjent.overskrift')}</h2>
      <ul class="tv-punkter">
        <li>{t('treff.ukjent.utvalg')}</li>
        <li>{t('treff.ukjent.henget')}</li>
        <li>{t('treff.ukjent.vaer')}</li>
      </ul>
    </section>
  );
}

/** The whole page below its heading, in the order of the spec. */
export function TrefferVi({ treff }: { treff: Treff }) {
  return (
    <div class="tv">
      <TreffSvar treff={treff} />
      <SagtMotSkjedd bakprove={treff.bakprove} />
      <TreffDagerFrem varsler={treff.varsler} />
      <TreffBom bom={treff.bom} varsler={treff.varsler} />
      <TreffRegioner regioner={treff.regioner} />
      <TreffDommer pastander={treff.pastander} varsler={treff.varsler} />
      <TreffUkjent />
    </div>
  );
}
