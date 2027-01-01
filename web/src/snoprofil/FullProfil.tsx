// The full snow profile of the place page: 6 days back, today and 8 ahead, from profil/<id>.json, with the pit for one day under it.
import { useId, useState } from 'preact/hooks';
import type { Dato, Lag, Profil, ProfilDag } from '../contracts.ts';
import { dagNavn, t, tall } from '../i18n/index.ts';
import { dybde, FULL, TAK_CM } from './geometri.ts';
import { Monstre, Snoprofil } from './Snoprofil.tsx';
import { Tegnforklaring } from './Tegnforklaring.tsx';
import './snoprofil.css';

const cmAv = (d: ProfilDag, type: Lag): number => d.lag?.reduce((s, l) => s + (l.type === type ? l.cm : 0), 0) ?? 0;

/** Pixels per cm of soft snow in the pit. Same scale rules as the drawing: soft snow is linear and cut, the old base squeezed. */
const PX = 3;

/** One day as a dug wall: the layers top down, each as tall as it is, and their numbers beside it. */
export function Sjakt({ dag, iDag }: { dag: ProfilDag; iDag: Dato }) {
  const id = `sj${useId()}`;
  // The day's own order: crust can lie over or under the wind slab. Every layer is always there, some with no height,
  // so a change of day grows and shrinks them.
  const ovenfra = (dag.lag ?? []).filter((l) => l.type !== 'gammel' && l.cm > 0).map((l) => l.type).reverse();
  const alle: Lag[] = [...new Set<Lag>([...ovenfra, 'nysno', 'los', 'vindpakket', 'skare', 'gammel'])].sort((a, b) => Number(a === 'gammel') - Number(b === 'gammel'));
  const hoyde = (type: Lag): number => {
    const cm = cmAv(dag, type);
    if (cm <= 0) return 0;
    if (type === 'gammel') return dybde(FULL, cm);
    return type === 'skare' ? Math.max(4, cm * PX) : Math.min(cm, TAK_CM) * PX;
  };
  const lag = alle.filter((type) => cmAv(dag, type) >= 0.5);
  const sum = alle.reduce((s, type) => s + cmAv(dag, type), 0);
  return (
    <div class="sjakt">
      <h4>{t('profil.sjakt', { dag: dagNavn(dag.dato, iDag) })}</h4>
      <svg width="0" height="0" aria-hidden="true" class="sp"><defs><Monstre id={id} /></defs></svg>
      {dag.lag === null ? (
        <p class="profil-melding">{t('profil.dagMangler')}</p>
      ) : (
        <div class="sjakt-rad">
          <div class="sjakt-vegg" aria-hidden="true">
            {alle.map((type) => (
              <div key={type} class={`sjakt-lag${type !== 'gammel' && hoyde(type) > 0 ? ' sjakt-flate' : ''}`} data-lag={type} style={{ height: `${hoyde(type).toFixed(1)}px` }}>
                <svg class="sp">
                  <rect class={`sp-lag sp-${type}`} width="100%" height="100%" />
                  <rect width="100%" height="100%" fill={`url(#${id}-${type})`} />
                </svg>
              </div>
            ))}
          </div>
          <ul class="sjakt-tall">
            {lag.map((type) => (
              <li key={type}><span>{t(`stripe.${type}`)}</span><b>{t('enhet.cm', { n: tall(cmAv(dag, type)) })}</b></li>
            ))}
          </ul>
        </div>
      )}
      {dag.lag !== null && (
        <p class="sjakt-sum">{sum < 0.5 ? t('profil.bar') : t('profil.sale', { cm: tall(sum) })}</p>
      )}
      {/* A range whose ends round to the same number says nothing ("between 130 and 130"): no sentence then. */}
      {dag.lag !== null && dag.prognose && (!dag.spenn ? <p class="liten">{t('profil.ukjentSpenn')}</p> : tall(dag.spenn[0]) !== tall(dag.spenn[1]) && (
        <p class="liten">{t('profil.spenn', { lav: tall(dag.spenn[0]), hoy: tall(dag.spenn[1]) })}</p>
      ))}
    </div>
  );
}

export interface FullProfilProps {
  /** undefined = still loading, null = there is none (or it could not be fetched). */
  profil: Profil | null | undefined;
  iDag: Dato;
  /** The page's day. The reader can leaf through the other days, past ones too, without changing it. */
  valgt: Dato;
  /** SAFETY rule 6: old data is greyed. */
  gammel?: boolean;
}

export function FullProfil({ profil, iDag, valgt, gammel = false }: FullProfilProps) {
  // The leafed day holds only as long as the page's day and place stay the same.
  const nokkel = `${profil?.id}:${valgt}`;
  const [blad, settBlad] = useState<{ nokkel: string; dato: Dato } | null>(null);
  if (profil === undefined) return <p class="profil-melding" role="status">{t('profil.laster')}</p>;
  if (profil === null || profil.dager.length === 0) return <p class="profil-melding">{t('profil.mangler')}</p>;
  const { dager } = profil;
  const onsket = blad?.nokkel === nokkel ? blad.dato : valgt;
  const funnet = dager.findIndex((d) => d.dato === onsket);
  const nr = funnet >= 0 ? funnet : dager.length - 1;
  const dag = dager[nr]!;
  const velg = (dato: Dato) => settBlad({ nokkel, dato });
  return (
    <figure class={`profil-full${gammel ? ' er-gammel' : ''}`}>
      <Snoprofil data={{ dager, sprik: [] }} iDag={iDag} valgt={dag.dato} storrelse="full" velg={velg} />
      <figcaption class="profil-merke">{t('profil.merke')}</figcaption>
      <input
        type="range" class="profil-bla" min="0" max={dager.length - 1} step="1" value={nr}
        aria-label={t('profil.bla')} aria-valuetext={dagNavn(dag.dato, iDag)}
        onInput={(e) => velg(dager[Number(e.currentTarget.value)]!.dato)}
      />
      <Sjakt dag={dag} iDag={iDag} />
      <Tegnforklaring alle />
      <p class="liten">{t('profil.antatt')}</p>
    </figure>
  );
}
