// State of the whole page: the data, the clock, and the day and view in the URL. Loading and load errors live here.
import { Component, render, type ComponentChildren } from 'preact';
import { useCallback, useEffect, useState } from 'preact/hooks';
import type { Dato } from '../contracts.ts';
import { t } from '../i18n/index.ts';
import { Melding, type Vis } from '../stil/komponenter/Smatt.tsx';
import { Forside } from '../sider/Forside.tsx';
import { Kilder } from '../sider/Kilder.tsx';
import { BlandetFeil, hentData, type Data } from './data.ts';

type Tilstand = { slag: 'laster' } | { slag: 'feil'; feil: 'lasting' | 'blandet' } | { slag: 'klar'; data: Data };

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
    hentData().then(
      (data) => sett({ slag: 'klar', data }),
      (e: unknown) => sett({ slag: 'feil', feil: e instanceof BlandetFeil ? 'blandet' : 'lasting' }),
    );
  }, []);
  useEffect(hent, [hent]);
  // Poor coverage in a car is normal: try again by itself when the network is back.
  useEffect(() => {
    if (tilstand.slag !== 'feil') return;
    window.addEventListener('online', hent);
    return () => window.removeEventListener('online', hent);
  }, [tilstand.slag, hent]);
  return [tilstand, hent];
}

const lesUrl = (): { dag: string | null; vis: Vis } => {
  const q = new URLSearchParams(location.search);
  return { dag: q.get('dag'), vis: q.get('vis') === 'kart' ? 'kart' : 'liste' };
};

/** The chosen day and view live in the URL, so a link can be sent. Nothing is stored in the browser. */
function useUrl() {
  const [url, sett] = useState(lesUrl);
  useEffect(() => {
    const les = () => sett(lesUrl());
    window.addEventListener('popstate', les);
    return () => window.removeEventListener('popstate', les);
  }, []);
  const skriv = useCallback((navn: 'dag' | 'vis', verdi: string | null) => {
    const ny = new URL(location.href);
    if (verdi === null) ny.searchParams.delete(navn);
    else ny.searchParams.set(navn, verdi);
    history.replaceState(history.state, '', ny);
    sett(lesUrl());
  }, []);
  const velg = useCallback((d: Dato) => skriv('dag', d), [skriv]);
  // The list is the default, and is not written.
  const velgVis = useCallback((v: Vis) => skriv('vis', v === 'kart' ? v : null), [skriv]);
  return { ...url, velg, velgVis };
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
class Vern extends Component<{ children: ComponentChildren }, { krasj: boolean }> {
  state = { krasj: false };
  static getDerivedStateFromError() {
    return { krasj: true };
  }
  render() {
    return this.state.krasj ? <Feil feil="blandet" igjen={() => location.reload()} /> : this.props.children;
  }
}

export function App({ kildeRot }: { kildeRot: HTMLElement }) {
  const [tilstand, hent] = useData();
  const na = useNa();
  const { dag: onske, vis, velg, velgVis } = useUrl();
  const data = tilstand.slag === 'klar' ? tilstand.data : null;

  // The footer stands outside this tree. Preact may run an effect in the middle of the next render, and a render() inside
  // a render breaks the hooks, so the footer is drawn one microtask later.
  useEffect(() => {
    queueMicrotask(() => render(data ? <Kilder meta={data.meta} kreditering={data.varsom.kreditering} /> : null, kildeRot));
  }, [data, kildeRot]);

  // A shared link to a place: the card doesn't exist until the data has arrived.
  useEffect(() => {
    if (!data || !location.hash) return;
    const kortet = document.getElementById(location.hash.slice(1));
    // The map's sheet is on screen already, and scrolling inside it would hide its close button.
    if (kortet && !kortet.closest('.kartark')) kortet.scrollIntoView();
  }, [data]);

  if (tilstand.slag === 'feil') {
    // A new page load also picks up a newer version of the site, which mixed files can call for.
    return <Feil feil={tilstand.feil} igjen={tilstand.feil === 'blandet' ? () => location.reload() : hent} />;
  }
  if (!data) {
    return (
      <>
        <h1 class="bare-skjermleser">{t('app.undertittel')}</h1>
        <p class="laster" role="status">{t('laster')}</p>
      </>
    );
  }
  return (
    <Vern>
      <Forside data={data} na={na} onske={onske} velg={velg} vis={vis} velgVis={velgVis} />
    </Vern>
  );
}
