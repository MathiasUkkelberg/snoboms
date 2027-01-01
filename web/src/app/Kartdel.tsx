// The map is fetched when it is first shown, never with the list. A map that fails to load, or breaks, leaves the list alone.
import { Component, type ComponentChildren, type ComponentType } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { KartProps } from '../kart/Kart.tsx';
import { t } from '../i18n/index.ts';
import { Kartmelding } from '../stil/komponenter/Kartdeler.tsx';

// A new page load: a failed module import can stay failed, and a new version of the site may have replaced the file.
const Feilet = () => (
  <div>
    <Kartmelding slag="feil" />
    <button type="button" class="knapp" onClick={() => location.reload()}>{t('knapp.lastPaNytt')}</button>
  </div>
);

class Kartvern extends Component<{ children: ComponentChildren }, { krasj: boolean }> {
  state = { krasj: false };
  static getDerivedStateFromError() {
    return { krasj: true };
  }
  render() {
    return this.state.krasj ? <Feilet /> : this.props.children;
  }
}

export function Kartdel(props: KartProps) {
  // In an object: a bare component given to a state setter would be called as an updater.
  const [modul, sett] = useState<{ Kart: ComponentType<KartProps> } | 'feil' | null>(null);
  useEffect(() => {
    import('../kart/Kart.tsx').then((m) => sett({ Kart: m.default }), () => sett('feil'));
  }, []);
  if (modul === null) return <Kartmelding slag="laster" />;
  if (modul === 'feil') return <Feilet />;
  return <Kartvern><modul.Kart {...props} /></Kartvern>;
}
