// /stilark.html: every component in every state, light and dark. Dev server only, never in dist/.
// Headings here are for us and are written in place. ?tema=lys|morkt|begge  ?sol=1  ?bare=<section id>
import { render } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import type { Faregrad, GrunnKode, Grunn, Meta, Prognose, Sted, VarsomFil } from '../contracts.ts';
import { rangverdi } from '../contracts.ts';
import { t } from '../i18n/index.ts';
import { fraPrognose } from '../snoprofil/fraPrognose.ts';
import { Snoprofil } from '../snoprofil/Snoprofil.tsx';
import { Tegnforklaring } from '../snoprofil/Tegnforklaring.tsx';
import { Farefelt } from './komponenter/Faremerke.tsx';
import { BratteBryter, Dagvelger, FastLinje, Grunner, Melding, SjanseTall, Visvelger, type Vis } from './komponenter/Smatt.tsx';
import { Stedskort, type Region } from './komponenter/Stedskort.tsx';
import { Del, Prove } from './stilark-del.tsx';
import { Kartdeler } from './stilark-kart.tsx';
import { Sidedeler } from './stilark-side.tsx';
import { Om } from './komponenter/Om.tsx';
import { Treffdeler } from './stilark-treff.tsx';
import { Svar } from './komponenter/Svar.tsx';
import { Fritekst, Sprakvelger } from './komponenter/Sprak.tsx';
import { DAGER, dag, I_DAG, prognose, PROFILER, sted, SVERIGE, uten, VARSEL, varslet } from './eksempler.ts';
import type { Tema } from './skala.ts';
import './index.css';
import './stilark.css';

const sporsmal = new URLSearchParams(location.search);

const NIVAER: Faregrad[] = [1, 2, 3, 4, 5];
const KODER: GrunnKode[] = [
  'NYSNO', 'LOSSNO', 'KALDT_TORT', 'GOD_SALE', 'SOL', 'LITE_VIND', 'I_SKOGEN', 'TINE_FRYSE', 'VINDSKADE', 'SKARE', 'REGN', 'MILDVAER',
  'TYNT_DEKKE', 'LITE_LOSSNO', 'DARLIG_SIKT', 'STERK_KULDE', 'SPRIK',
];
const MED_TALL: Partial<Record<GrunnKode, Omit<Grunn, 'kode' | 'retning'>>> = {
  NYSNO: { tall: 28 }, LOSSNO: { tall: 6, siden: '2026-12-27' }, KALDT_TORT: { tall: -8 }, GOD_SALE: { tall: 110 }, LITE_VIND: { tall: 3 },
  VINDSKADE: { tall: 9, vindFra: 'V', siden: '2026-12-30' }, SKARE: { siden: '2026-12-29' }, REGN: { tall: 9, siden: '2026-12-30' },
  MILDVAER: { tall: 3 }, TYNT_DEKKE: { tall: 20 }, LITE_LOSSNO: { tall: 3 }, STERK_KULDE: { tall: -22 },
};
const region = (type: 'A' | 'B', dager: Region['dager'] = [VARSEL]): Region => ({ id: 9000, navn: 'Eksempelregion', type, hentet: '2026-12-31T15:00:00Z', dager });

const snota = sted('eks-1', 'Eksempeltinden');
const kort = (navn: string, s: Sted, over: Parameters<typeof prognose>[1], r: Region | null = region('A'), ekstra: object = {}) => (
  <Prove navn={navn}>
    <Stedskort
      sted={s} prognose={prognose(PROFILER.dump.dager.map((d) => [d.sale!, d.losSno!, d.nysno24!]), over)}
      dato={I_DAG} iDag={I_DAG} region={r} varsom="fersk" hentet="2026-12-31T15:00:00Z" {...ekstra}
    />
  </Prove>
);

function Komponenter({ tema }: { tema: Tema }) {
  const [vis, settVis] = useState<Vis>('liste');
  const [valgt, velg] = useState(DAGER[2]!);
  const [pa, settPa] = useState(false);
  return (
    <>
      <Del id="stripe" navn="Snøprofil: stripe (lista)">
        <Prove navn="Dump og så vind, fredag valgt"><Snoprofil data={fraPrognose(PROFILER.dump, I_DAG)} iDag={I_DAG} valgt={DAGER[2]!} /></Prove>
        <Prove navn="Tynt dekke"><Snoprofil data={fraPrognose(PROFILER.tynt, I_DAG)} iDag={I_DAG} valgt={I_DAG} /></Prove>
        <Prove navn="Over 50 cm løssnø, 3 m på bakken"><Snoprofil data={fraPrognose(PROFILER.dyp, I_DAG)} iDag={I_DAG} valgt={I_DAG} /></Prove>
        <Prove navn="Ingen snø"><Snoprofil data={fraPrognose(PROFILER.bart, I_DAG)} iDag={I_DAG} valgt={I_DAG} /></Prove>
        <Prove navn="Hull i dataene"><Snoprofil data={fraPrognose(PROFILER.hull, I_DAG)} iDag={I_DAG} valgt={DAGER[2]!} /></Prove>
        <Prove navn="Alt mangler"><Snoprofil data={fraPrognose(PROFILER.tomt, I_DAG)} iDag={I_DAG} valgt={I_DAG} /></Prove>
        <Prove navn="Bytt dag (laget flytter markøren)">
          <Dagvelger dager={DAGER} valgt={valgt} iDag={I_DAG} velg={velg} />
          <Snoprofil data={fraPrognose(PROFILER.dump, I_DAG)} iDag={I_DAG} valgt={valgt} />
        </Prove>
      </Del>

      <Del id="stor" navn="Snøprofil: kort (utvidet)">
        <Prove navn="Dump og så vind"><Snoprofil data={fraPrognose(PROFILER.dump, I_DAG)} iDag={I_DAG} valgt={DAGER[2]!} storrelse="kort" /></Prove>
        <Prove navn="Tynt dekke"><Snoprofil data={fraPrognose(PROFILER.tynt, I_DAG)} iDag={I_DAG} valgt={I_DAG} storrelse="kort" /></Prove>
        <Prove navn="Dypt, kuttet ved 50 cm"><Snoprofil data={fraPrognose(PROFILER.dyp, I_DAG)} iDag={I_DAG} valgt={I_DAG} storrelse="kort" /></Prove>
        <Prove navn="Hull i dataene"><Snoprofil data={fraPrognose(PROFILER.hull, I_DAG)} iDag={I_DAG} valgt={I_DAG} storrelse="kort" /></Prove>
        <Prove navn="Tegnforklaring"><Tegnforklaring /></Prove>
        <Prove navn="Tegnforklaring med alle lag (fase 2b)"><Tegnforklaring alle /></Prove>
      </Del>

      <Del id="fare" navn="Faremerket">
        {NIVAER.map((n) => (
          <Prove key={n} navn={`varslet ${n}`}><Farefelt fare={varslet(n)} vent={null} regionType="A" dagerFrem={0} /></Prove>
        ))}
        {NIVAER.map((n) => (
          <Prove key={`t${n}`} navn={`tendens ${n}`}><Farefelt fare={varslet(n, 'tendens')} vent={null} regionType="A" dagerFrem={2} /></Prove>
        ))}
        <Prove navn="ikke vurdert, B-region"><Farefelt fare={uten('ikke-vurdert')} vent={null} regionType="B" dagerFrem={0} /></Prove>
        <Prove navn="ikke vurdert, A-region, senere dag"><Farefelt fare={uten('ikke-vurdert')} vent={null} regionType="A" dagerFrem={4} /></Prove>
        <Prove navn="ikke vurdert, A-region, i dag"><Farefelt fare={uten('ikke-vurdert')} vent={null} regionType="A" dagerFrem={0} /></Prove>
        <Prove navn="mangler"><Farefelt fare={uten('mangler')} vent={null} regionType="A" dagerFrem={0} /></Prove>
        <Prove navn="Sverige"><Farefelt fare={SVERIGE} vent={null} regionType={null} dagerFrem={0} /></Prove>
        <Prove navn="gammelt varsel"><Farefelt fare={varslet(2)} vent={null} regionType="A" dagerFrem={0} gammeltFra="2026-12-30T05:00:00Z" /></Prove>
        <Prove navn="gammelt varsel, ukjent tidspunkt"><Farefelt fare={varslet(2)} vent={null} regionType="A" dagerFrem={0} gammeltFra /></Prove>
        {([['1', varslet(1)], ['3', varslet(3)], ['tendens 1', varslet(1, 'tendens')]] as const).map(([navn, fare]) => (
          <Prove key={`f${navn}`} navn={`eldre enn 30 t, var ${navn}`}><Farefelt fare={fare} vent={null} regionType="A" dagerFrem={0} foreldet /></Prove>
        ))}
      </Del>

      <Del id="vent" navn="Vent på skredvarselet">
        <Prove navn="mye nysnø, varslet 2"><Farefelt fare={varslet(2)} vent="mye-nysno" regionType="A" dagerFrem={0} /></Prove>
        <Prove navn="nysnø og vind, B-region"><Farefelt fare={uten('ikke-vurdert')} vent="nysno-og-vind" regionType="B" dagerFrem={1} /></Prove>
        <Prove navn="regn på snø, Sverige"><Farefelt fare={SVERIGE} vent="regn-pa-sno" regionType={null} dagerFrem={1} /></Prove>
        <Prove navn="nysnø og vind, ikke publisert ennå"><Farefelt fare={uten('ikke-vurdert')} vent="nysno-og-vind" regionType="A" dagerFrem={5} /></Prove>
      </Del>

      <Del id="tall" navn="Tallet">
        <Prove navn="95 / 53 / 4 / 0"><div class="rad">{[95, 53, 4, 0].map((n) => <SjanseTall key={n} sjanse={n} />)}</div></Prove>
        <Prove navn="mangler / gammelt / gammelt, ukjent tid"><div class="rad"><SjanseTall sjanse={null} /><SjanseTall sjanse={66} gammel="2026-12-29T15:00:00Z" /><SjanseTall sjanse={66} gammel /></div></Prove>
      </Del>

      <Del id="grunner" navn="Grunner">
        <Prove navn="med tall"><Grunner dato={I_DAG} grunner={KODER.map((kode, i) => ({ kode, retning: i < 8 ? 'for' : 'mot', ...MED_TALL[kode] }))} /></Prove>
        <Prove navn="uten tall"><Grunner dato={I_DAG} grunner={KODER.map((kode, i) => ({ kode, retning: i < 8 ? 'for' : 'mot' }))} /></Prove>
        <Prove navn="null cm"><Grunner dato={I_DAG} grunner={[{ kode: 'TYNT_DEKKE', retning: 'mot', tall: 0 }, { kode: 'LITE_LOSSNO', retning: 'mot', tall: 0 }]} /></Prove>
      </Del>

      <Del id="smatt" navn="Dagvelger, bryter, meldinger, fast linje">
        <Prove navn="dagvelger"><Dagvelger dager={DAGER} valgt={valgt} iDag={I_DAG} velg={velg} /></Prove>
        <Prove navn="bryter av / på"><BratteBryter antall={28} pa={pa} endre={settPa} /><BratteBryter antall={28} pa={!pa} endre={() => settPa(!pa)} /></Prove>
        <Prove navn="gamle data (over 12 t)"><Melding slag="gammel" hentet="2026-12-31T02:00:00Z" /></Prove>
        <Prove navn="skjul (over 30 t)"><Melding slag="skjul" hentet="2026-12-29T02:00:00Z" /></Prove>
        <Prove navn="aldri hentet"><Melding slag="skjul" hentet={null} /></Prove>
        <Prove navn="lastefeil / blandet"><Melding slag="lasting" /><Melding slag="blandet" /></Prove>
        <Prove navn="regel 10"><FastLinje /><p class="nodnummer" data-tekst="sikkerhet.nodnummer">{t('sikkerhet.nodnummer')}</p></Prove>
      </Del>

      <Del id="vis" navn="Liste eller kart (skjult fra 1000 px)">
        <Prove navn="Liste | Kart"><Visvelger vis={vis} velg={settVis} /></Prove>
        <Prove navn="språkbytte og tekst uten engelsk (se siden med ?lang=en)">
          <Sprakvelger />
          <p><Fritekst tekst={{ nb: 'Parkering ved skolen', en: null }} /></p>
        </Prove>
      </Del>

      <Kartdeler tema={tema} />

      <Del id="svar" navn="Svaret på forsiden">
        {[87, 77, 76, 55, 31].map((sjanse) => (
          <Prove key={sjanse} navn={`sjanse ${sjanse}`}>
            <Svar dato={DAGER[2]!} iDag={I_DAG} topp={{ sted: snota, dag: dag(2, { sjanse }) as never, regionType: 'A' }} />
          </Prove>
        ))}
        <Prove navn="faregrad 3 kommer først">
          <Svar dato={I_DAG} iDag={I_DAG} topp={{ sted: snota, dag: dag(0, { fare: varslet(3), sjanse: 95 }) as never, regionType: 'A' }} />
        </Prove>
        <Prove navn="vent + ikke vurdert, om en uke">
          <Svar dato={DAGER[7]!} iDag={I_DAG} topp={{ sted: sted('eks-2', 'Østre Blåbærhøa'), dag: dag(7, { fare: uten('ikke-vurdert'), vent: 'mye-nysno', sjanse: 58 }) as never, regionType: 'B' }} />
        </Prove>
        {(['faregrad', 'mangler-varsel', 'mangler-data', 'blandet', 'gammel'] as const).map((grunn) => (
          <Prove key={grunn} navn={`ingen rangert: ${grunn}`}><Svar dato={DAGER[1]!} iDag={I_DAG} topp={null} grunn={grunn} /></Prove>
        ))}
      </Del>

      <Del id="kort" navn="Stedskort">
        {kort('vanlig', snota, () => ({}))}
        {kort('faregrad 3 (flyttet ned)', sted('eks-3', 'Trerommen', 'heis', { anlegg: 'https://www.kartverket.no/' }), () => ({ fare: varslet(3), rangering: { rangert: true, faktor: 0.7 } }))}
        {kort('vent, B-region, ikke vurdert', sted('eks-4', 'Ærøskåla og Østre Åsnøse med et svært langt navn'), () => ({ fare: uten('ikke-vurdert'), vent: 'nysno-og-vind', rangering: { rangert: true, faktor: 0.9 } }), region('B', []))}
        {kort('bratt, rangert: skredproblemet synlig', sted('eks-9', 'Bratthammaren', 'bratt'), () => ({ fare: varslet(2) }))}
        {kort('bratt, rangert, uten varseltekst', sted('eks-10', 'Bratthammaren', 'bratt'), () => ({ fare: varslet(1) }), region('A', []))}
        {kort('tendens 4: ikke rangert', snota, () => ({ fare: varslet(4, 'tendens'), rangering: { rangert: false, hvorforIkke: 'faregrad' } }))}
        {kort('tendens', snota, () => ({ fare: varslet(2, 'tendens'), rangering: { rangert: true, faktor: 0.9 } }))}
        {kort('Sverige', sted('eks-5', 'Gränsfjället', 'tur', { land: 'SE', varsomRegion: null, kjoretid: null }), () => ({ fare: SVERIGE, rangering: { rangert: true, faktor: 0.9 } }), null)}
        {kort('faregrad 4: ikke i dag', snota, () => ({ fare: varslet(4), rangering: { rangert: false, hvorforIkke: 'faregrad' } }))}
        {kort('bratt ved faregrad 3', sted('eks-6', 'Bratthammaren', 'bratt'), () => ({ fare: varslet(3), rangering: { rangert: false, hvorforIkke: 'faregrad' } }))}
        {kort('bratt uten varsel', sted('eks-7', 'Bratthammaren', 'bratt'), () => ({ fare: uten('ikke-vurdert'), rangering: { rangert: false, hvorforIkke: 'bratt-uten-varsel' } }))}
        {kort('varselet mangler', snota, () => ({ fare: uten('mangler'), rangering: { rangert: false, hvorforIkke: 'mangler-varsel' } }), region('A', []))}
        {kort('bratt, ikke rangert under tendens 2: ingen prosent', sted('eks-11', 'Bratthammaren', 'bratt'), () => ({ fare: varslet(2, 'tendens'), rangering: { rangert: false, hvorforIkke: 'bratt-uten-varsel' } }))}
        {kort('stengt', sted('eks-8', 'Reinhøa', 'tur', { stengt: [{ fra: '12-01', til: '06-15', grunn: { nb: 'Eksempeltekst: stengt for villrein.', en: null }, url: 'https://www.miljodirektoratet.no/' }] }), () => ({ rangering: { rangert: false, hvorforIkke: 'stengt' } }))}
        {kort('mangler data', snota, () => ({ sjanse: null, losSno: null, sale: null, nysno24: null, nysno72: null, nysnoDag: null, temp: null, vind: null, vindFra: null, sky: null, sprik: null, grunner: [], modus: { pudder: null, blatur: null, stormdag: null, varfore: null }, rangering: { rangert: false, hvorforIkke: 'mangler-data' } }))}
        {kort('eldre enn 30 t', snota, () => ({}), region('A'), { skjult: true, varsom: 'skjul', hentet: '2026-12-29T05:00:00Z' })}
      </Del>
    </>
  );
}

/** Whatever the dev server has in SNOBOMS_DATA, drawn with the same components. */
function Data() {
  const [d, sett] = useState<{ m: Meta; p: Prognose; s: Sted[]; v: VarsomFil } | string>('henter');
  useEffect(() => {
    const hent = async <T,>(f: string) => {
      const r = await fetch(`data/${f}`);
      if (!r.ok) throw new Error(`${f}: ${r.status}`);
      return (await r.json()) as T;
    };
    Promise.all([hent<Meta>('meta.json'), hent<Prognose>('prognose.json'), hent<Sted[]>('steder.json'), hent<VarsomFil>('varsom.json')])
      .then(([m, p, s, v]) => sett({ m, p, s, v }))
      .catch((e: unknown) => sett(String(e)));
  }, []);
  if (typeof d === 'string') return <p>Ingen data ({d}). Start med SNOBOMS_DATA=tests/fixtures/web/normal.</p>;
  const iDag = d.p.dager[0]!;
  const rader = d.s
    .flatMap((s) => {
      const p = d.p.steder[s.id];
      const dg = p?.dager.find((x) => x.dato === iDag);
      const v = dg ? rangverdi(s.type, dg, 'pudder', 'fersk') : null;
      return p && dg && v !== null && s.type !== 'bratt' ? [{ s, p, dg, v }] : [];
    })
    .sort((a, b) => b.v - a.v);
  const regionFor = (s: Sted) => d.v.regioner.find((r) => r.id === s.varsomRegion) ?? null;
  const topp = rader[0];
  return (
    <>
      {topp && topp.dg.sjanse !== null && (
        <Svar dato={iDag} iDag={iDag} topp={{ sted: topp.s, dag: topp.dg, regionType: regionFor(topp.s)?.type ?? null }} />
      )}
      {rader.slice(0, 5).map(({ s, p }) => (
        <Stedskort key={s.id} sted={s} prognose={p} dato={iDag} iDag={iDag} region={regionFor(s)} varsom="fersk" hentet={d.m.kjort} />
      ))}
    </>
  );
}

const Alt = ({ tema }: { tema: Tema }) => (
  <>
    <Komponenter tema={tema} />
    <Sidedeler />
    <Treffdeler />
    <Del id="om" navn="Om og sikkerhet"><Prove navn="Hele siden under overskriften"><Om /></Prove></Del>
    <Del id="data" navn="Fra datamappa"><Data /></Del>
  </>
);

const SYN = {
  prot: '0.152286 1.052583 -0.204868 0 0  0.114503 0.786281 0.099216 0 0  -0.003882 -0.048116 1.051998 0 0  0 0 0 1 0',
  deut: '0.367322 0.860646 -0.227968 0 0  0.280085 0.672501 0.047413 0 0  -0.011820 0.042940 0.968881 0 0  0 0 0 1 0',
  trit: '1.255528 -0.076749 -0.178779 0 0  -0.078411 0.930809 0.147602 0 0  0.004733 0.691367 0.303900 0 0  0 0 0 1 0',
};

function Stilark() {
  const tema = sporsmal.get('tema') ?? 'begge';
  const syn = sporsmal.get('syn');
  return (
    <main class={`stilark${sporsmal.has('sol') ? ' sol' : ''}`} style={syn && syn in SYN ? { filter: `url(#syn-${syn})` } : undefined}>
      <nav class="stilark-valg">
        <a href="?tema=begge">begge</a> <a href="?tema=lys">lys</a> <a href="?tema=morkt">mørk</a> <a href="?tema=lys&sol=1">i sola</a>
        {['prot', 'deut', 'trit'].map((s) => <a key={s} href={`?tema=lys&syn=${s}`}>{s}</a>)}
      </nav>
      {/* Colour blindness as the browser draws it: Machado et al. 2009, on linear RGB. */}
      <svg width="0" height="0" aria-hidden="true">
        {Object.entries(SYN).map(([navn, m]) => (
          <filter key={navn} id={`syn-${navn}`} color-interpolation-filters="linearRGB">
            <feColorMatrix type="matrix" values={m} />
          </filter>
        ))}
      </svg>
      <div class={`stilark-kolonner${tema === 'begge' ? ' to' : ''}`}>
        {(tema === 'begge' ? ['lys', 'morkt'] : [tema]).map((x) => (
          <div key={x} data-tema={x} class="stilark-tema"><Alt tema={x === 'morkt' ? 'mork' : 'lys'} /></div>
        ))}
      </div>
    </main>
  );
}

render(<Stilark />, document.getElementById('stilark')!);
