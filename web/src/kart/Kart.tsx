// The map. `ui` imports this after the list is drawn, so MapLibre comes with this chunk only.
// What may be coloured is decided in flis.ts by the contract; what is ranked is decided by the list (p.rader).
import {
  AttributionControl, Map as Kartmotor, Marker, NavigationControl, addProtocol, removeProtocol, setWorkerUrl,
  type GeoJSONSource, type MapMouseEvent, type StyleSpecification,
} from 'maplibre-gl';
import arbeider from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import 'maplibre-gl/dist/maplibre-gl.css';
import { Fragment, type ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import {
  SVERIGE, alder, celleRegion, celleVillrein, ferskhet, ferskhetCeller, trinn,
  type Dato, type Fare, type Modus, type Observasjon, type Tid,
} from '../contracts.ts';
import { hentetTid, type Rad } from '../app/utvalg.ts';
import { webLenke, type Data } from '../app/data.ts';
import { dagNavn, dagerMellom, t } from '../i18n/index.ts';
import { Karttegn, Kartmelding, Lagvelger, Regionmerke, Regionstripe, type Kartlag } from '../stil/komponenter/Kartdeler.tsx';
import { Rutepanel } from '../stil/komponenter/Rutepanel.tsx';
import { Farefelt } from '../stil/komponenter/Faremerke.tsx';
import { FastLinje } from '../stil/komponenter/Smatt.tsx';
import { KARTBUNN, SKYGGE, type Tema } from '../stil/skala.ts';
import {
  MASKE_Z, celleDag, celleITrykk, celleSenter, fareFor, flis, harCeller, type CelleDag,
} from './flis.ts';
import { ROT, hentDag, hentMaske, hentObs, hentSkann, hentValgfri, type DagSvar, type Skann } from './last.ts';
import { fraUtm33 } from './utm33.ts';
import { ikkeVurderte, regionVed, skravur, type Region, type Regionfil } from './region.ts';
import { Stedmerke } from './Stedmerke.tsx';
import './kartflate.css';

export interface KartProps {
  data: Data; dato: Dato; iDag: Dato; na: Date;
  /** Exactly what the list shows, same filter and order. verdi null = drawn unranked. */
  rader: Rad[];
  /** The list's mode; Pudder when left out. The terrain is Pudder in every mode. */
  modus?: Modus;
  valgt: string | null; velg: (id: string | null) => void;
}

interface By { navn: string; lat: number; lon: number }
interface Rute { celle: number; lon: number; lat: number }

const UKJENT: Fare = { status: 'mangler', niva: null, region: 0, publisert: null, lenke: 'https://www.varsom.no/' };
const TOPO = 'https://cache.kartverket.no/v1/wmts/1.0.0/topo/default/webmercator/{z}/{y}/{x}.png';
const BRATT = 'https://gis3.nve.no/arcgis/rest/services/wmts/Bratthet_med_utlop_2024/MapServer/tile/{z}/{y}/{x}';
/** The hillshade's extent (pipeline/terreng/fliser.py). */
const SKYGGE_RAMME: [number, number, number, number] = [4.6, 60.85, 15, 66.35];

const harWebgl = (): boolean => {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
};

function useTema(): Tema {
  const les = (): Tema => {
    const valgt = document.documentElement.dataset.tema;
    if (valgt === 'lys' || valgt === 'mork') return valgt;
    return matchMedia('(prefers-color-scheme: dark)').matches ? 'mork' : 'lys';
  };
  const [tema, sett] = useState(les);
  useEffect(() => {
    const medie = matchMedia('(prefers-color-scheme: dark)');
    const bytt = () => sett(les());
    medie.addEventListener('change', bytt);
    return () => medie.removeEventListener('change', bytt);
  }, []);
  return tema;
}

/** An HTML marker with Preact content. No glyphs or sprites from anywhere. */
function Merke({ kart, lon, lat, lag, gjennom = false, children }: {
  kart: Kartmotor; lon: number; lat: number; lag: number; gjennom?: boolean; children: ComponentChildren;
}) {
  const el = useMemo(() => document.createElement('div'), []);
  useEffect(() => {
    const m = new Marker({ element: el }).setLngLat([lon, lat]).addTo(kart);
    // MapLibre labels the wrapper "Map marker"; the content inside has its own name.
    for (const a of ['aria-label', 'tabindex', 'role']) el.removeAttribute(a);
    return () => { m.remove(); };
  }, [kart, el, lon, lat]);
  el.style.zIndex = String(lag);
  el.style.pointerEvents = gjennom ? 'none' : '';              // a town name must not swallow a tap
  return createPortal(<Fragment>{children}</Fragment>, el);
}

const stil = (tema: Tema): StyleSpecification => ({
  version: 8,
  sources: {
    skygge: {
      type: 'raster', tiles: [`${new URL(ROT, location.href).href}terreng/skygge/{z}/{x}/{y}.webp`], tileSize: 256,
      minzoom: 5, maxzoom: 10, bounds: SKYGGE_RAMME,
    },
    regioner: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
  },
  layers: [
    { id: 'bunn', type: 'background', paint: { 'background-color': KARTBUNN[tema] } },
    { id: 'skygge', type: 'raster', source: 'skygge', paint: SKYGGE[tema] },
    // Neutral outlines: official colours stand on the badges only.
    { id: 'regionkant', type: 'line', source: 'regioner', paint: { 'line-color': tema === 'lys' ? '#333333' : '#d8d8d8', 'line-width': 1.2, 'line-opacity': 0.7 } },
  ],
});

/** Great-circle distance in km. */
function km(lon1: number, lat1: number, lon2: number, lat2: number): number {
  const r = Math.PI / 180;
  const a = Math.sin(((lat2 - lat1) * r) / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(((lon2 - lon1) * r) / 2) ** 2;
  return 12_742 * Math.asin(Math.sqrt(a));
}
function naermest<T extends { lon: number; lat: number }>(liste: T[], lon: number, lat: number, maks: number): { km: number; ting: T } | null {
  let best: { km: number; ting: T } | null = null;
  for (const ting of liste) {
    const d = km(lon, lat, ting.lon, ting.lat);
    if (d <= maks && (!best || d < best.km)) best = { km: d, ting };
  }
  return best;
}

/** The words written before the region names in the strip (kartflate.css), as CSS strings. */
const FAREGRAD = (): Record<string, string> =>
  Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`--faregrad-${n}`, JSON.stringify(`${t('kart.stripe.faregrad', { n })} `)]));

/** The height kept free for the strip along the top: 25 % of the map, 35 % with more than three statuses (spec §4). */
function stripeReserve(hoyde: number, farer: Fare[]): number {
  // One key per group in Regionstripe: a level, a tendency of a level, "Ikke vurdert" (with Sweden), "not fetched".
  const grupper = new Set(farer.map((f) => (f.status === 'varslet' || f.status === 'tendens' ? `${f.status}-${f.niva}`
    : f.status === 'ikke-vurdert' || f.status === 'utenfor-norge' ? 'ikke-vurdert' : 'mangler')));
  return hoyde * (grupper.size > 3 ? 0.35 : 0.25);
}

export default function Kart(p: KartProps) {
  const tema = useTema();
  const modus = p.modus ?? 'pudder';
  const [webgl, settWebgl] = useState(harWebgl);
  const flate = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  // With the theme it was built for: on a theme change the old map is removed before the new one is ready.
  const [bygd, settBygd] = useState<{ m: Kartmotor; tema: Tema } | null>(null);
  const kart = bygd?.tema === tema ? bygd.m : null;
  const [utsikt, settUtsikt] = useState(0);                       // bumped when the view moves
  const [skann, settSkann] = useState<Skann | null>(null);
  const [svar, settSvar] = useState<(DagSvar & { kjort: Tid }) | null>(null);
  const [regioner, settRegioner] = useState<Regionfil | null | 'feil'>(null);
  const [byer, settByer] = useState<By[]>([]);
  const [obs, settObs] = useState<Observasjon[]>([]);
  const [flisfeil, settFlisfeil] = useState(false);
  const [lag, settLag] = useState({ topo: false, bratthet: false });
  const [rute, settRute] = useState<Rute | null>(null);

  const meta = p.data.meta;
  const [forsok, settForsok] = useState(0);
  useEffect(() => {
    const igjen = () => { settForsok((n) => n + 1); };
    window.addEventListener('online', igjen);
    return () => window.removeEventListener('online', igjen);
  }, []);
  useEffect(() => {
    if (!webgl) return;
    let av = false;
    settSkann(null);
    void hentSkann(meta.kjort).then((s) => { if (!av) settSkann(s); });
    return () => { av = true; };
  }, [meta.kjort, webgl, forsok]);
  useEffect(() => {
    void hentValgfri<Regionfil>('terreng/regioner.json').then((r) => settRegioner(r ?? 'feil'));
    void hentValgfri<By[]>('terreng/byer.json').then((b) => settByer(b ?? []));
    void hentObs().then(settObs);
  }, []);

  // One file per day. Kept, so going back and forth is instant; a late answer for another day is dropped.
  const lager = useRef(new globalThis.Map<string, DagSvar & { kjort: Tid }>());
  useEffect(() => {
    settFlisfeil(false);
    if (skann?.slag !== 'klar') return;
    const nokkel = `${skann.meta.kjort} ${p.dato}`;
    const har = lager.current.get(nokkel);
    if (har) { settSvar(har); return; }
    let av = false;
    void hentDag(skann.meta, p.dato).then((s) => {
      const med = { ...s, kjort: skann.meta.kjort };
      if (med.bytes) lager.current.set(nokkel, med);
      if (!av) settSvar(med);
    });
    return () => { av = true; };
  }, [skann, p.dato]);

  const klar = skann?.slag === 'klar' ? skann : null;
  const rangFersk = ferskhet(meta, p.na);
  const alt = klar ? ferskhetCeller(meta, klar.meta, p.na) : null;
  const varsomFersk = trinn(alder(meta, 'varsom', p.na));
  const foreldet = varsomFersk === 'skjul';                      // SAFETY rule 6: no old level on the map either
  // A day already fetched is there in the same render, so nothing on the map blinks on the way back to it.
  const dagSvar = !klar ? null : lager.current.get(`${klar.meta.kjort} ${p.dato}`)
    ?? (svar && svar.dato === p.dato && svar.kjort === klar.meta.kjort ? svar : null);
  const dag = useMemo<CelleDag | null>(
    () => (klar && dagSvar?.bytes && alt
      ? celleDag(klar.indeks, dagSvar.bytes, (r) => fareFor(p.data.varsom, r, p.dato), alt) : null),
    [klar, dagSvar, alt, p.data.varsom, p.dato],
  );
  // No colours without the badges' names and places (spec §4: always beside them), and none under NVE's steepness layer.
  const visSno = dag !== null && alt !== 'skjul' && !lag.bratthet && regioner !== null && regioner !== 'feil';

  /** lon, lat and region of every cell, once: for the badges in view and the bounds of the scan. */
  const midt = useMemo(() => {
    if (!klar) return null;
    const { indeks } = klar;
    const lon = new Float64Array(indeks.antall), lat = new Float64Array(indeks.antall);
    const ramme: [number, number, number, number] = [180, 90, -180, -90];
    for (let i = 0; i < indeks.antall; i++) {
      const [lo, la] = fraUtm33(...celleSenter(indeks.gts[i]!));
      lon[i] = lo; lat[i] = la;
      ramme[0] = Math.min(ramme[0], lo - 0.03); ramme[1] = Math.min(ramme[1], la - 0.01);
      ramme[2] = Math.max(ramme[2], lo + 0.03); ramme[3] = Math.max(ramme[3], la + 0.01);
    }
    return { lon, lat, ramme };
  }, [klar]);

  // ── The protocol that draws the cells ──
  const tegnes = useRef<{ n: number; dag: CelleDag; tema: Tema } | null>(null);
  const teller = useRef(0);
  useEffect(() => {
    const masker = new globalThis.Map<string, Uint8Array | null>();
    const rot = `${new URL(ROT, location.href).href}terreng/maske/${MASKE_Z}/`;
    addProtocol('celler', async ({ url }, avbryt) => {
      const [n, z, x, y] = url.slice('celler://'.length).split('/').map(Number) as [number, number, number, number];
      const bilde = (i: ImageData) => createImageBitmap(i, { premultiplyAlpha: 'premultiply' });
      const na = tegnes.current;
      if (!na || na.n !== n || (z >= MASKE_Z && !harCeller(na.dag.indeks, z, x, y))) return { data: await bilde(new ImageData(256, 256)) };
      let maske: Uint8Array | null = null;
      if (z >= MASKE_Z) {
        const del = 2 ** (z - MASKE_Z), sti = `${Math.floor(x / del)}/${Math.floor(y / del)}.png`;
        const har = masker.get(sti);
        maske = har !== undefined ? har : await hentMaske(rot + sti, avbryt.signal);
        masker.set(sti, maske);
        if (masker.size > 150) masker.delete(masker.keys().next().value!);
      }
      return { data: await bilde(flis(z, x, y, na.dag, maske, na.tema)) };
    });
    return () => removeProtocol('celler');
  }, []);

  // ── The map itself ──
  const utsnitt = useRef<{ center: [number, number]; zoom: number } | null>(null);
  const trykk = useRef<(e: MapMouseEvent) => void>(() => {});
  useEffect(() => {
    if (!webgl || !flate.current) return;
    setWorkerUrl(new URL(arbeider, location.href).href);
    const valgt = p.rader.find((r) => r.sted.id === p.valgt)?.sted;
    const lons = p.rader.map((r) => r.sted.lon), lats = p.rader.map((r) => r.sted.lat);
    // No symbol may start under the strip: its reserve, and half a symbol, on top of the opening view.
    const farer = [SVERIGE, ...p.data.varsom.regioner.map((r) => r.id)].map((r) => fareFor(p.data.varsom, r, p.dato) ?? UKJENT);
    const padding = { top: Math.round(stripeReserve(flate.current.clientHeight, farer)) + 22, right: 32, bottom: 32, left: 32 };
    let m: Kartmotor;
    try {
      m = new Kartmotor({
        container: flate.current, style: stil(tema), minZoom: 4, maxZoom: 13,
        attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false,
        locale: {
          'NavigationControl.ZoomIn': t('kart.zoomInn'), 'NavigationControl.ZoomOut': t('kart.zoomUt'),
          'AttributionControl.ToggleAttribution': t('kart.visKilder'), 'Map.Title': t('kart.aria', { dag: dagNavn(p.dato, p.iDag) }),
        },
        ...(utsnitt.current ?? (valgt ? { center: [valgt.lon, valgt.lat] as [number, number], zoom: 9 }
          : p.rader.length > 1 ? {
            bounds: [[Math.min(...lons), Math.min(...lats)], [Math.max(...lons), Math.max(...lats)]] as [[number, number], [number, number]],
            fitBoundsOptions: { padding },
          } : { bounds: SKYGGE_RAMME, fitBoundsOptions: { padding } })),
      });
    } catch {
      settWebgl(false);
      return;
    }
    m.touchZoomRotate.disableRotation();
    m.keyboard.disableRotation();
    m.addControl(new NavigationControl({ showCompass: false }), 'top-right');
    m.addControl(new AttributionControl({ compact: true }), 'bottom-right');
    m.once('style.load', () => {
      m.addImage('skravur', skravur(tema), { pixelRatio: 2 });
      m.addLayer({
        id: 'skravur', type: 'fill', source: 'regioner', paint: { 'fill-pattern': 'skravur' },
        filter: ['in', ['get', 'id'], ['literal', []]],
      }, 'regionkant');
      settBygd({ m, tema });
    });
    const flyttet = () => {
      const c = m.getCenter();
      utsnitt.current = { center: [c.lng, c.lat], zoom: m.getZoom() };
      settUtsikt((n) => n + 1);
    };
    m.on('moveend', flyttet);
    m.on('resize', flyttet);
    m.on('click', (e) => trykk.current(e));
    // A hillshade tile that isn't there is nothing to tell. A snow tile that fails is.
    m.on('error', (e) => { if ((e as { sourceId?: string }).sourceId === 'sno') settFlisfeil(true); });
    return () => {
      settBygd(null);
      m.remove();
    };
    // The first view uses the places and the day as they are then; a later change must not rebuild the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tema, webgl]);

  useEffect(() => {
    if (kart && regioner && regioner !== 'feil') kart.getSource<GeoJSONSource>('regioner')?.setData(regioner as never);
  }, [kart, regioner]);

  // SAFETY rule 3: a region nobody has assessed is hatched over its snow colours. Not over NVE's steepness layer.
  useEffect(() => {
    if (!kart || !regioner || regioner === 'feil') return;
    const ider = lag.bratthet ? [] : ikkeVurderte(regioner, p.data.varsom, p.dato);
    kart.setFilter('skravur', ['in', ['get', 'id'], ['literal', ider]]);
  }, [kart, regioner, p.data.varsom, p.dato, lag.bratthet]);

  // Optional layers: nothing is asked of Kartverket or NVE before they are switched on.
  useEffect(() => {
    if (!kart || !lag.topo) return;
    // Levels up to 11 only: Kartverket's deeper levels hold data the open licence may not cover (CREDITS.md).
    kart.addSource('topo', { type: 'raster', tiles: [TOPO], tileSize: 256, maxzoom: 11, attribution: t('kart.lag.topoKilde') });
    kart.addLayer({ id: 'topo', type: 'raster', source: 'topo' }, kart.getLayer('bratt') ? 'bratt' : kart.getLayer('sno') ? 'sno' : 'skravur');
    return () => fjern(kart, 'topo');
  }, [kart, lag.topo]);
  useEffect(() => {
    if (!kart || !lag.bratthet) return;
    kart.addSource('bratt', { type: 'raster', tiles: [BRATT], tileSize: 256, maxzoom: 16, attribution: t('kart.lag.bratthetKilde') });
    kart.addLayer({ id: 'bratt', type: 'raster', source: 'bratt', paint: { 'raster-opacity': 0.75 } }, 'skravur');
    return () => fjern(kart, 'bratt');
  }, [kart, lag.bratthet]);

  // A new day or theme is a new source: MapLibre must never keep yesterday's tiles on screen while it draws.
  useEffect(() => {
    if (!kart || !visSno || !midt) return;
    const n = ++teller.current;
    tegnes.current = { n, dag, tema };
    kart.addSource('sno', { type: 'raster', tiles: [`celler://${n}/{z}/{x}/{y}`], tileSize: 256, maxzoom: MASKE_Z, bounds: midt.ramme });
    kart.addLayer({ id: 'sno', type: 'raster', source: 'sno', paint: { 'raster-resampling': 'nearest', 'raster-fade-duration': 0 } }, 'skravur');
    return () => { tegnes.current = null; fjern(kart, 'sno'); };
  }, [kart, dag, visSno, tema, midt]);

  useEffect(() => {
    kart?.getCanvas().setAttribute('aria-label', t('kart.aria', { dag: dagNavn(p.dato, p.iDag) }));
  }, [kart, p.dato, p.iDag]);

  trykk.current = (e) => {
    if ((e.originalEvent.target as Element).closest('.maplibregl-marker, .maplibregl-ctrl') || !kart || !klar) return;
    const { lng, lat } = e.lngLat;
    const z = Math.min(MASKE_Z, Math.round(kart.getZoom() + 1));                  // the tile zoom on screen
    settRute({ celle: celleITrykk(klar.indeks, lng, lat, z), lon: lng, lat });
    p.velg(null);
  };

  // A place chosen here or in the list: close the cell, and bring the place into view.
  useEffect(() => {
    if (!p.valgt) return;
    settRute(null);
    const s = p.rader.find((r) => r.sted.id === p.valgt)?.sted;
    if (kart && s && !kart.getBounds().contains([s.lon, s.lat])) kart.easeTo({ center: [s.lon, s.lat] });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.valgt, kart]);
  useEffect(() => { if (rute) panelRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [rute]);

  // ── Region badges: one for every region whose cells or label are in view (spec §4) ──
  const medCeller = useMemo(() => {
    const ut = new Set<number>();
    if (!kart || !klar || !midt) return ut;
    const g = kart.getBounds();
    const vest = g.getWest() - 0.015, ost = g.getEast() + 0.015, sor = g.getSouth() - 0.005, nord = g.getNorth() + 0.005;
    for (let i = 0; i < klar.indeks.antall; i++) {
      const lo = midt.lon[i]!, la = midt.lat[i]!;
      if (lo >= vest && lo <= ost && la >= sor && la <= nord) ut.add(celleRegion(klar.indeks.region[i]!));
    }
    return ut;
    // `utsikt` says that the view has moved: the bounds are read from the map.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kart, utsikt, klar, midt]);
  const merker = plasser(kart, regioner === 'feil' ? null : regioner, medCeller, p, varsomFersk !== 'fersk');

  if (!webgl) return <div class="kart"><Kartmelding slag="utenWebgl" /></div>;

  const nivaa = alt ?? rangFersk;
  const hentetListe = hentetTid(meta, p.na);
  const hentet = !klar ? hentetListe
    : hentetListe && (Date.parse(klar.meta.hentet) < Date.parse(hentetListe) ? klar.meta.hentet : hentetListe);
  const melding = skann && skann.slag !== 'klar' ? skann.slag
    : dagSvar && !dagSvar.bytes ? dagSvar.slag
    : regioner === 'feil' || flisfeil ? 'feil'
    : !kart || !skann ? 'laster'                      // not for a day change: it would move the map
    : null;
  const zoom = kart?.getZoom() ?? 0;

  /** A spot we have no numbers for: still the region's danger, when we know the region, and always rule 10. */
  const utenTall = (omrade: Region | null, melding: string) => {
    const r = omrade && p.data.varsom.regioner.find((x) => x.id === omrade.id);
    // Never "not fetched" for a region we don't ask Varsom about.
    const fare = !omrade || (!r && omrade.id !== SVERIGE) ? null : fareFor(p.data.varsom, omrade.id, p.dato) ?? UKJENT;
    return (
      <section class="rutepanel" aria-label={t('kart.rute')}>
        <div class="rp-rull">
          <div class="rp-topp">
            <div class="rp-fare">
              {omrade && <p><strong>{omrade.id === SVERIGE ? t('neste.sverige') : omrade.navn}</strong></p>}
              {!foreldet && fare && fare.niva !== null && fare.niva >= 4 && (
                <p class="kort-ikke">{t(fare.status === 'tendens' ? 'ikke.tendens' : 'ikke.faregrad', { dag: dagNavn(p.dato, p.iDag), n: fare.niva, navn: t(`fare.niva.${fare.niva}`) })}</p>
              )}
              {fare && (
                <Farefelt
                  fare={fare} vent={null} regionType={r?.type ?? null} dagerFrem={dagerMellom(p.iDag, p.dato)}
                  gammeltFra={varsomFersk === 'fersk' ? null : (r?.hentet ?? true)} foreldet={foreldet}
                />
              )}
            </div>
            <button type="button" class="rp-lukk" onClick={() => settRute(null)}>{t('kart.lukk')}</button>
          </div>
          <p role="status">{melding}</p>
        </div>
        <FastLinje />
      </section>
    );
  };

  let panel: ComponentChildren = null;
  if (rute && klar) {
    const i = rute.celle;
    const omrisset = regioner && regioner !== 'feil' ? regioner : null;
    if (i < 0) {
      panel = utenTall(omrisset && regionVed(omrisset, rute.lon, rute.lat), t('kart.utenData'));
    } else if (!dagSvar?.bytes) {
      // The chosen slope stays while another day loads, or can't be had. Nothing of the day before is left in it.
      const id = celleRegion(klar.indeks.region[i]!);
      panel = utenTall(omrisset?.features.find((f) => f.properties.id === id)?.properties ?? null, t(`kart.${dagSvar ? dagSvar.slag : 'laster'}`));
    } else {
      const region = klar.indeks.region[i]!;
      const r = p.data.varsom.regioner.find((x) => x.id === celleRegion(region));
      const sted = naermest(p.rader.map((x) => x.sted), rute.lon, rute.lat, 15);
      const ferske = obs.filter((o) => p.na.getTime() - Date.parse(o.tid) <= 5 * 86_400_000 && webLenke(o.lenke) !== null);
      const sett = naermest(ferske, rute.lon, rute.lat, 10);
      panel = (
        <Rutepanel
          key={`${p.dato}-${i}`}
          sjanseByte={dagSvar.bytes[i]!} grunnByte={dagSvar.bytes[klar.indeks.antall + i]!} dato={p.dato} iDag={p.iDag}
          fare={fareFor(p.data.varsom, region, p.dato)} regionType={r?.type ?? null} alt={alt!}
          gammeltFra={varsomFersk === 'fersk' ? null : (r?.hentet ?? true)} foreldet={foreldet}
          hoyde={klar.indeks.hoyde[i]!} retn={klar.indeks.retn[i]!} villrein={celleVillrein(region)}
          sted={sted && { navn: sted.ting.navn, km: sted.km, velg: () => { settRute(null); p.velg(sted.ting.id); } }}
          obs={sett && { km: sett.km, obs: sett.ting }}
          lukk={() => settRute(null)}
        />
      );
    }
  }

  return (
    <div class="kart" data-snolag={visSno ? p.dato : 'av'}>
      {nivaa !== 'fersk' && <Kartmelding slag={nivaa} hentet={hentet} />}
      {melding && <Kartmelding slag={melding} />}
      {lag.bratthet && merker.sverige && <p class="kart-melding" role="status">{t('kart.lag.bratthetNorge')}</p>}
      <div class="kart-ramme">
        <div class="kart-flate" ref={flate} />
        <div class="kart-stripe" style={FAREGRAD()}>
          <Regionstripe
            merker={merker.stripe.map(({ r, fare }) => ({ region: r.id, navn: r.navn, fare }))}
            dato={p.dato} iDag={p.iDag} gammel={varsomFersk !== 'fersk'} foreldet={foreldet}
          />
        </div>
      </div>
      {kart && (
        <Fragment key={tema}>
          {byer.map((b) => (
            <Merke key={b.navn} kart={kart} lon={b.lon} lat={b.lat} lag={1} gjennom><span class="kart-by">{b.navn}</span></Merke>
          ))}
          {p.rader.map(({ sted, dag: d, verdi }) => {
            const rangert = verdi !== null && rangFersk !== 'skjul';
            const valgt = sted.id === p.valgt;
            return (
              <Merke key={sted.id} kart={kart} lon={sted.lon} lat={sted.lat} lag={valgt ? 4 : rangert ? 3 : 2}>
                <Stedmerke
                  modus={modus} navn={sted.navn} type={sted.type} sjanse={d.sjanse} rangert={rangert} valgt={valgt} visTall={valgt || zoom >= 9}
                  fare={d.fare} gammel={varsomFersk !== 'fersk'} foreldet={foreldet}
                  velg={() => { settRute(null); p.velg(valgt ? null : sted.id); }}
                />
                {valgt && <span class="kart-navn">{sted.navn}</span>}
              </Merke>
            );
          })}
          {merker.kart.map(({ r, fare }) => (
            <Merke key={`r${r.id}`} kart={kart} lon={r.punkt[0]} lat={r.punkt[1]} lag={6}>
              <Regionmerke region={r.id} navn={r.navn} fare={fare} dato={p.dato} iDag={p.iDag} gammel={varsomFersk !== 'fersk'} foreldet={foreldet} />
            </Merke>
          ))}
        </Fragment>
      )}
      {/* NVE's colours are steepness, and its own explanation stands by the switch. */}
      {!lag.bratthet && <p class="liten">{t('kart.tegn.farge')}</p>}
      {modus !== 'pudder' && visSno && <p class="liten">{t('kart.tegn.pudder')}</p>}
      <div class="kart-panel" ref={panelRef}>{panel}</div>
      <Lagvelger topo={lag.topo} bratthet={lag.bratthet} endre={(navn: Kartlag, pa: boolean) => settLag((l) => ({ ...l, [navn]: pa }))} />
      <details class="kart-tegn">
        <summary>{t('kart.tegn')}</summary>
        <Karttegn modus={modus} />
        <p class="liten">{t('kart.tegn.ingenFare')}</p>
      </details>
    </div>
  );
}

type Merket = { r: Region; fare: Fare };
/**
 * A badge stands on its region's own label point or nowhere on the map: moved, it would show one region's level on
 * another. Without room there it goes to the strip along the top, with its name: never dropped.
 */
function plasser(kart: Kartmotor | null, fil: Regionfil | null, medCeller: Set<number>, p: KartProps, gammel: boolean) {
  const ut = { kart: [] as Merket[], stripe: [] as Merket[], sverige: false };
  if (!kart || !fil) return ut;
  const grenser = kart.getBounds(), boks = kart.getContainer();
  const steder = p.rader.map((r) => kart.project([r.sted.lon, r.sted.lat]));
  const alle: (Merket & { iSyne: boolean })[] = [];
  const kjente = new Set<number>();
  for (const { properties: r } of fil.features) {
    kjente.add(r.id);
    // A label in view gets a badge when Varsom was asked about the region: never "not fetched" for one we don't use.
    const iSyne = grenser.contains(r.punkt);
    const brukt = r.id === SVERIGE || p.data.varsom.regioner.some((x) => x.id === r.id);
    if (!medCeller.has(r.id) && !(iSyne && brukt)) continue;
    if (r.id === SVERIGE) ut.sverige = true;
    // The file names Sweden in Norwegian; the other names are Varsom's own region names.
    alle.push({ r: r.id === SVERIGE ? { ...r, navn: t('neste.sverige') } : r, fare: fareFor(p.data.varsom, r.id, p.dato) ?? UKJENT, iSyne });
  }
  // A region in the cells that has no outline still gets its badge.
  for (const id of medCeller) {
    if (kjente.has(id)) continue;
    const navn = p.data.varsom.regioner.find((r) => r.id === id)?.navn ?? String(id);
    const midten = kart.getCenter();
    alle.push({ r: { id, navn, punkt: [midten.lng, midten.lat] }, fare: fareFor(p.data.varsom, id, p.dato) ?? UKJENT, iSyne: false });
  }
  // The strip's share is known only when all statuses in view are: no badge on the map reaches into it.
  const topp = stripeReserve(boks.clientHeight, alle.map((m) => m.fare));
  const tatt: { x: number; y: number; w: number }[] = [];
  for (const { r, fare, iSyne } of alle) {
    const w = fare.niva === null || fare.niva >= 4 || fare.status === 'tendens' || gammel ? 136 : 48;
    const { x, y } = kart.project(r.punkt);
    // Half a badge: up to three lines and a dashed border.
    const plass = iSyne && x - w / 2 > 2 && x + w / 2 < boks.clientWidth - 2 && y > topp + 30 && y < boks.clientHeight - 60
      && !(x + w / 2 > boks.clientWidth - 56 && y < 140)
      && !tatt.some((q) => Math.abs(q.x - x) < (q.w + w) / 2 && Math.abs(q.y - y) < 48)
      && !steder.some((q) => Math.abs(q.x - x) < w / 2 + 14 && Math.abs(q.y - y) < 38);
    if (plass) tatt.push({ x, y, w });
    ut[plass ? 'kart' : 'stripe'].push({ r, fare });
  }
  return ut;
}

/** Also runs while the map is being removed, when there is nothing left to take away. */
function fjern(kart: Kartmotor, id: string): void {
  try {
    if (kart.getLayer(id)) kart.removeLayer(id);
    if (kart.getSource(id)) kart.removeSource(id);
  } catch {
    // the map is gone
  }
}
