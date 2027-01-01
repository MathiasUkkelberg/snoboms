// A tapped square kilometre (spec phase 2 §4). The order is fixed: official danger, rule 5, reindeer, chance, reasons,
// height and aspects, "one number", nearest place and observation, rule 10. What may be shown comes from celleVisning().
import { useEffect, useRef, useState } from 'preact/hooks';
import {
  CELLE_FOR, CELLE_MOT, RETNINGER, celleSjanse, celleVent, celleVisning,
  type Dato, type Fare, type Ferskhet, type Grunn, type Observasjon, type Tid,
} from '../../contracts.ts';
import { dagerMellom, dagNavn, t, tall, tidspunkt } from '../../i18n/index.ts';
import { Farefelt, type RegionType } from './Faremerke.tsx';
import { FastLinje, Grunner, SjanseTall } from './Smatt.tsx';
import './kart.css';

export interface RutepanelProps {
  /** The cell's two bytes in celler/<dato>.bin: byte i and byte N + i. */
  sjanseByte: number;
  grunnByte: number;
  dato: Dato;
  iDag: Dato;
  /** The region's danger that day; for Sweden kart builds `utenfor-norge`. null = unknown region, shown as "not fetched". */
  fare: Fare | null;
  regionType: RegionType;
  /** ferskhetCeller(meta, celler, now) */
  alt: Ferskhet;
  /** Set when the warnings are old, as for Farefelt. */
  gammeltFra?: Tid | true | null;
  /** The warnings are over 30 h old: no danger level. When not given: `alt` is 'skjul' and the warnings are old too. */
  foreldet?: boolean;
  /** From the index: metres, the aspect bits and VILLREIN. */
  hoyde: number;
  retn: number;
  villrein: boolean;
  sted?: { navn: string; km: number; velg: () => void } | null;
  obs?: { km: number; obs: Pick<Observasjon, 'fore' | 'tid' | 'lenke'> } | null;
  lukk: () => void;
}

const UKJENT: Fare = { status: 'mangler', niva: null, region: 0, publisert: null, lenke: 'https://www.varsom.no/' };

function retninger(bits: number): string {
  const navn = RETNINGER.filter((_, i) => bits & (1 << i)).map((r) => t(`retning.${r}`));
  if (navn.length === 0 || navn.length === RETNINGER.length) return t('kart.alleRetninger');
  const siste = navn.pop()!;
  return t('kart.retninger', { liste: navn.length ? t('kart.og', { a: navn.join(', '), b: siste }) : siste });
}

/** True while there is something below the edge of the scroller. */
function useMer() {
  const ref = useRef<HTMLDivElement>(null);
  const [mer, settMer] = useState(false);
  const mal = () => {
    const e = ref.current;
    if (e) settMer(e.scrollHeight - e.clientHeight - e.scrollTop > 4);
  };
  useEffect(mal);                                   // new content
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined' || !ref.current) return;
    const vakt = new ResizeObserver(mal);
    vakt.observe(ref.current);
    return () => vakt.disconnect();
  }, []);
  return { ref, mer, mal };
}

export function Rutepanel(p: RutepanelProps) {
  const { ref, mer, mal } = useMer();
  const fare = p.fare ?? UKJENT;
  const foreldet = p.foreldet ?? (p.alt === 'skjul' && p.gammeltFra != null);
  const sjanse = celleSjanse(p.sjanseByte);
  const vis = celleVisning(p.sjanseByte, p.fare, p.alt) !== 'ingen';
  const dag = dagNavn(p.dato, p.iDag);
  const grunner: Grunn[] = vis
    ? ([[CELLE_FOR[p.grunnByte & 15], 'for'], [CELLE_MOT[p.grunnByte >> 4], 'mot']] as const)
      .flatMap(([kode, retning]) => (kode ? [{ kode, retning }] : []))
    : [];
  return (
    <section class="rutepanel" aria-label={t('kart.rute')}>
      <div class="rp-rull" ref={ref} onScroll={mal}>
        <div class="rp-topp">
          <div class="rp-fare">
            {!foreldet && fare.niva !== null && fare.niva >= 4 && (
              <p class="kort-ikke">{t(fare.status === 'tendens' ? 'ikke.tendens' : 'ikke.faregrad', { dag, n: fare.niva, navn: t(`fare.niva.${fare.niva}`) })}</p>
            )}
            <Farefelt fare={fare} vent={null} regionType={p.regionType} dagerFrem={dagerMellom(p.iDag, p.dato)} gjelder={p.dato} gammeltFra={p.gammeltFra ?? null} foreldet={foreldet} />
          </div>
          <button type="button" class="rp-lukk" onClick={p.lukk}>{t('kart.lukk')}</button>
        </div>
        {celleVent(p.sjanseByte) && <p class="vent rp-vent"><strong>{t('kart.vent')}</strong></p>}
        {p.villrein && <p class="rp-villrein">{t('kart.villrein')}</p>}
        {/* Level 4–5 and a missing warning have said it all above: no empty heading. */}
        {(vis || p.alt === 'skjul' || sjanse === null) && (
          <div class="rp-sno">
            <h3>{t('kart.snoen', { dag })}</h3>
            {vis ? <SjanseTall sjanse={sjanse} /> : <p>{t(p.alt === 'skjul' ? 'kart.tallSkjult' : 'kart.utenData')}</p>}
          </div>
        )}
        {grunner.length > 0 && <Grunner grunner={grunner} dato={p.dato} />}
        <p class="liten">{`${t('kart.hoyde', { m: p.hoyde })} ${retninger(p.retn)}`}</p>
        <p class="liten">{t('kart.ettTall')}</p>
        {p.sted && (
          <button type="button" class="rp-sted" onClick={p.sted.velg}>{t('kart.naerSted', { navn: p.sted.navn, km: tall(p.sted.km, 1) })}</button>
        )}
        {p.obs && (
          <p class="liten">
            <strong>{p.obs.obs.fore === null ? t('kart.obsUtenFore') : t('kart.obs', { fore: t(`fore.${p.obs.obs.fore}`) })}</strong>
            <br />
            {`${t('kart.obsNaar', { tid: tidspunkt(p.obs.obs.tid), km: tall(p.obs.km, 1) })} `}
            <a href={p.obs.obs.lenke}>{t('kart.obsLes')}</a>
          </p>
        )}
      </div>
      {mer && <p class="rp-mer" aria-hidden="true">{`${t('kart.mer')} ↓`}</p>}
      <FastLinje />
    </section>
  );
}
