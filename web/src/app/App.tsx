// State of the whole page: the data, the clock, what the address says, and which page is shown. Loading and load errors live
// here, and so does the focus when a page over the front page opens and closes.
import { Component, render, type ComponentChildren } from 'preact';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { alder, ferskhet, trinn } from '../contracts.ts';
import { t } from '../i18n/index.ts';
import { Melding } from '../stil/komponenter/Smatt.tsx';
import { Om } from '../stil/komponenter/Om.tsx';
import { TrefferVi } from '../stil/komponenter/Treff.tsx';
import { moduserFor } from '../stil/komponenter/Valg.tsx';
import { Forside } from '../sider/Forside.tsx';
import { Kilder } from '../sider/Kilder.tsx';
import { Stedet } from '../sider/Stedet.tsx';
import { Tekstside } from '../sider/Tekstside.tsx';
import { BlandetFeil, hentData, nettForst, type Data } from './data.ts';
import { OM, TREFFER_VI, useSide, useUrl, type Apner } from './url.ts';
import { dagValg, helgeDager, hentetTid, sideValg } from './utvalg.ts';

type Tilstand = { slag: 'laster' } | { slag: 'feil'; feil: 'lasting' | 'blandet' } | { slag: 'klar'; data: Data; lagret: boolean };

/** Now, again every minute and when the page is shown again, so data can't look fresh because the tab slept. */
function useNa(): Date {
  const [na, sett] = useState(() => new Date());
  useEffect(() => {
    const tikk = () => sett(new Date());
    const klokke = setInterval(tikk, 60_000);
    document.addEventListener('visibilitychange', tikk);
    window.addEventListener('pageshow', tikk);
    return () => {
      clearInterval(klokke);
      document.removeEventListener('visibilitychange', tikk);
      window.removeEventListener('pageshow', tikk);
    };
  }, []);
  return na;
}

function useData(): [Tilstand, () => void] {
  const [tilstand, sett] = useState<Tilstand>({ slag: 'laster' });
  const hent = useCallback(() => {
    sett({ slag: 'laster' });
    nettForst((data, lagret) => sett({ slag: 'klar', data, lagret }))
      .catch((e: unknown) => sett({ slag: 'feil', feil: e instanceof BlandetFeil ? 'blandet' : 'lasting' }));
  }, []);
  useEffect(hent, [hent]);
  // Poor coverage in a car is normal: try again by itself when the network is back.
  useEffect(() => {
    if (tilstand.slag !== 'feil') return;
    window.addEventListener('online', hent);
    return () => window.removeEventListener('online', hent);
  }, [tilstand.slag, hent]);
  // Saved data is on show: fetch again when there may be a network, and leave the page as it is until something arrives.
  const lagret = tilstand.slag === 'klar' && tilstand.lagret;
  useEffect(() => {
    if (!lagret) return;
    const igjen = () => {
      if (!document.hidden) hentData().then((data) => sett({ slag: 'klar', data, lagret: false }), () => {});
    };
    window.addEventListener('online', igjen);
    document.addEventListener('visibilitychange', igjen);
    return () => {
      window.removeEventListener('online', igjen);
      document.removeEventListener('visibilitychange', igjen);
    };
  }, [lagret]);
  return [tilstand, hent];
}

/**
 * A page starts at the top with the focus on its heading. Closing it puts the reader back where they were, on what they
 * used to get there; a place page opened from a link of its own ends on that place's card.
 */
function useSideFokus(id: string | null, navn: string | null, apner: { current: Apner | null }): void {
  const forrige = useRef<string | null>(null);
  useLayoutEffect(() => {
    const fra = forrige.current;
    forrige.current = id;
    document.title = navn === null ? `${t('app.navn')} · ${t('app.undertittel')}` : `${navn} · ${t('app.navn')}`;
    if (id !== null) {
      window.scrollTo(0, 0);
      document.getElementById('side-navn')?.focus({ preventScroll: true });
      return;
    }
    if (fra === null) return;
    const vei = apner.current;
    apner.current = null;
    // The same link element may now point somewhere else, or be gone.
    const lenke = vei?.lenke.isConnected && vei.lenke.getAttribute('href') === `#${fra}` ? vei.lenke : null;
    const mal = lenke ?? document.getElementById(fra)?.querySelector<HTMLElement>('.kort-mer');
    if (vei) window.scrollTo(0, vei.y);
    if (!mal) {
      // With no day left there is neither: the front page's own link to "Treffer vi?" is always there.
      const reserve = document.getElementById('lista') ?? document.querySelector<HTMLElement>('.visvelger [aria-pressed="true"]')
        ?? document.querySelector<HTMLElement>('.forside .treff-lenke a');
      // A page of text has no card: the front page stays where it is, at the answer when the page had a link of its own.
      // No card for a place: a steep line with the switch off, or the map is what is shown.
      return reserve?.focus({ preventScroll: fra === TREFFER_VI || fra === OM });
    }
    mal.focus({ preventScroll: true });
    const { top, bottom } = mal.getBoundingClientRect();
    if (top < 0 || bottom > window.innerHeight) mal.scrollIntoView({ block: 'center' });
  }, [id, navn, apner]);
}

function Feil({ feil, igjen }: { feil: 'lasting' | 'blandet'; igjen: () => void }) {
  return (
    <div class="feil">
      <h1 class="bare-skjermleser">{t('app.undertittel')}</h1>
      <Melding slag={feil} />
      <button type="button" class="knapp" onClick={igjen}>{t('knapp.lastPaNytt')}</button>
    </div>
  );
}

/** Files that fetch fine but can't be drawn must not leave a blank page, or half of one. */
class Vern extends Component<{ children: ComponentChildren; reserve?: ComponentChildren }, { krasj: boolean }> {
  state = { krasj: false };
  static getDerivedStateFromError() {
    return { krasj: true };
  }
  render() {
    return this.state.krasj ? (this.props.reserve ?? <Feil feil="blandet" igjen={() => location.reload()} />) : this.props.children;
  }
}

export function App({ kildeRot }: { kildeRot: HTMLElement }) {
  const [tilstand, hent] = useData();
  const na = useNa();
  const url = useUrl();
  const data = tilstand.slag === 'klar' ? tilstand.data : null;
  const lagret = tilstand.slag === 'klar' && tilstand.lagret;
  const side = useSide((id) => id === TREFFER_VI || id === OM || (data?.steder.some((s) => s.id === id) ?? false));

  // Only once something is on the screen, so it never competes with the first load.
  const harData = data !== null;
  useEffect(() => {
    if (!harData || !import.meta.env.PROD) return;
    navigator.serviceWorker?.register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' }).catch(() => {});
  }, [harData]);

  // The footer stands outside this tree. Preact may run an effect in the middle of the next render, and a render() inside
  // a render breaks the hooks, so the footer is drawn one microtask later.
  useEffect(() => {
    queueMicrotask(() => render(data ? <Kilder meta={data.meta} kreditering={data.varsom.kreditering} /> : null, kildeRot));
  }, [data, kildeRot]);

  const dager = data ? dagValg(data.prognose.dager, na, url.dag === 'helg' ? null : url.dag) : null;
  // A mode out of season, or one we don't have, is Pudder.
  const modus = (data && dager && moduserFor(dager.iDag, data.treff.pastander).find((m) => m === url.modus)) || 'pudder';
  let stedet = null;
  if (data && dager) {
    const helg = url.dag === 'helg' ? helgeDager(dager.dager, dager.iDag) : [];
    const varsom = trinn(alder(data.meta, 'varsom', na));
    // With no day left there is nothing to show about a place that isn't from the past.
    if (dager.dager.length > 0) {
      stedet = sideValg(
        data.steder, data.prognose, side.id, helg.length > 0 ? helg : dager.valgt, varsom, ferskhet(data.meta, na) === 'skjul', modus,
      );
    }
  }
  // Nothing on it depends on the days or the age of the data: it is there also when nothing is ranked.
  const treffApen = data !== null && side.id === TREFFER_VI;
  // Needs no data at all: 112 and the way to the warning are there also when nothing could be fetched.
  const omApen = side.id === OM;
  useSideFokus(
    omApen ? OM : treffApen ? TREFFER_VI : (stedet?.sted.id ?? null),
    omApen ? t('om.tittel') : treffApen ? t('treff.tittel') : (stedet?.sted.navn ?? null),
    side.apner,
  );

  // First among its siblings in every state, so it isn't built anew, and the focus lost, when the data arrives.
  const om = omApen && (
    <Tekstside tittel={t('om.tittel')} tilbake={side.lukk}>
      <Vern reserve={<Melding slag="blandet" />}>
        <Om />
      </Vern>
    </Tekstside>
  );
  if (tilstand.slag === 'feil') {
    // A new page load also picks up a newer version of the site, which mixed files can call for.
    return <>{om}{!omApen && <Feil feil={tilstand.feil} igjen={tilstand.feil === 'blandet' ? () => location.reload() : hent} />}</>;
  }
  if (!data) {
    return (
      <>
        {om}
        {!omApen && (
          <>
            <h1 class="bare-skjermleser">{t('app.undertittel')}</h1>
            <p class="laster" role="status">{t('laster')}</p>
          </>
        )}
      </>
    );
  }
  return (
    <>
    {om}
    <Vern>
      {treffApen && (
        <Tekstside tittel={t('treff.tittel')} tilbake={side.lukk}>
          {(lagret || ferskhet(data.meta, na) !== 'fersk') && <Melding slag="gammel" hentet={hentetTid(data.meta, na)} />}
          {/* Its own: a broken treff.json must not take the front page, or the way back, with it. */}
          <Vern reserve={<Melding slag="blandet" />}>
            <TrefferVi treff={data.treff} />
          </Vern>
        </Tekstside>
      )}
      {stedet && <Stedet data={data} lagret={lagret} na={na} valg={stedet} modus={modus} velg={url.velgDag} tilbake={side.lukk} />}
      <Forside
        data={data} lagret={lagret} na={na} onske={url.dag} velg={url.velgDag} vis={url.vis} velgVis={url.velgVis} modus={modus}
        velgModus={url.velgModus} filter={url.filter} velgFilter={url.velgFilter} skjules={stedet !== null || treffApen || omApen}
      />
    </Vern>
    </>
  );
}
