// The style sheet's map part: the colours on our real hillshade tiles, drawn with the same functions as the map.
import { useEffect, useRef } from 'preact/hooks';
import type { Fare } from '../contracts.ts';
import { dempet, hullfarge, SKYGGE, SNO_DEKK, snofarge, SNOGRENSER, type Tema } from './skala.ts';
import { Karttegn, Kartmelding, Lagvelger, Regionmerke, Regionstripe, Stedsymbol, trinnTekst } from './komponenter/Kartdeler.tsx';
import { Rutepanel, type RutepanelProps } from './komponenter/Rutepanel.tsx';
import { DAGER, I_DAG, SVERIGE, uten, varslet } from './eksempler.ts';
import { Del, Prove } from './stilark-del.tsx';

const bilde = (sti: string) => new Promise<HTMLImageElement>((ok, feil) => {
  const b = new Image();
  b.onload = () => ok(b);
  b.onerror = feil;
  b.src = `${import.meta.env.BASE_URL}terreng/${sti}`;
});

/**
 * Six bands: no colour, then the five steps. Upper half plain, lower half dempet.
 * z8: whole cells, all coloured, on a real tile. z11: the real slope mask, on a z10 tile blown up.
 */
function Kartprove({ tema, z }: { tema: Tema; z: 8 | 11 }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current?.getContext('2d', { willReadFrequently: true });
    if (!c) return;
    const [x, y] = z === 8 ? [135, 69] : [1066, 569];
    const skygge = z === 8 ? `skygge/8/${x}/${y}.webp` : `skygge/10/${x >> 1}/${y >> 1}.webp`;
    void Promise.all([bilde(skygge), z === 11 ? bilde(`maske/11/${x}/${y}.png`) : null]).then(([s, maske]) => {
      let bits: Uint8ClampedArray | null = null;
      if (maske) {
        c.drawImage(maske, 0, 0);
        bits = c.getImageData(0, 0, 256, 256).data;
      }
      c.imageSmoothingEnabled = false;
      if (z === 8) c.drawImage(s, 0, 0);
      else c.drawImage(s, (x & 1) * 128, (y & 1) * 128, 128, 128, 0, 0, 256, 256);
      const ut = c.getImageData(0, 0, 256, 256);
      const { 'raster-brightness-min': a, 'raster-brightness-max': b } = SKYGGE[tema];
      for (let py = 0; py < 256; py++) {
        for (let px = 0; px < 256; px++) {
          const i = (py * 256 + px) * 4;
          for (let k = 0; k < 3; k++) ut.data[i + k] = 255 * a + (b - a) * ut.data[i + k]!;
          const band = Math.floor((px * 6) / 256);
          const malt = z === 8 || bits![i]! > 127;
          if (band === 0 || !malt) continue;
          const hull = py >= 128 && dempet(px, py, z);
          const farge = hull ? hullfarge(tema) : snofarge([0, ...SNOGRENSER][band - 1]!, tema);
          const dekk = hull ? 1 : SNO_DEKK;
          for (let k = 0; k < 3; k++) ut.data[i + k] = dekk * farge[k]! + (1 - dekk) * ut.data[i + k]!;
        }
      }
      c.putImageData(ut, 0, 0);
    });
  }, [tema, z]);
  return <canvas ref={ref} width={256} height={256} style={{ width: '100%', imageRendering: 'pixelated' }} />;
}

const panel = (navn: string, over: Partial<RutepanelProps>) => (
  <Prove navn={navn}>
    <Rutepanel
      sjanseByte={68} grunnByte={0x11} dato={I_DAG} iDag={I_DAG} fare={varslet(2)} regionType="A" alt="fersk"
      hoyde={1080} retn={0b10000111} villrein={false} lukk={() => {}} {...over}
    />
  </Prove>
);

const MERKER: [string, Fare, boolean?][] = [
  ['1', varslet(1)], ['2', varslet(2)], ['3', varslet(3)], ['4', varslet(4)], ['5', varslet(5)],
  ['tendens 2', varslet(2, 'tendens')], ['tendens 4', varslet(4, 'tendens')], ['ikke vurdert', uten('ikke-vurdert')],
  ['Sverige', SVERIGE], ['mangler', uten('mangler')], ['gammelt', varslet(2), true],
];

const OMRADER: [number, string][] = [
  [3018, 'Helgeland'], [3019, 'Nord-Trøndelag'], [3020, 'Sør-Trøndelag'], [3021, 'Ytre Nordmøre'], [3022, 'Trollheimen'],
  [3023, 'Romsdal'], [3024, 'Sunnmøre'], [3025, 'Nord-Gudbrandsdalen'], [3028, 'Jotunheimen'], [3043, 'Hedmark'], [9001, 'Sverige'],
];
/** All eleven regions on the map with made-up statuses, in a frame as wide and tall as the map on a phone. */
function Stripeprove({ navn, farer, gammel = false, dato = I_DAG }: { navn: string; farer: Fare[]; gammel?: boolean; dato?: string }) {
  const merker = OMRADER.map(([region, omrade], i) => ({
    region, navn: omrade, fare: region === 9001 ? SVERIGE : farer[i % farer.length]!,
  }));
  return (
    <Prove navn={navn}>
      <div class="stripe-ramme" style={{ position: 'relative', height: '60vh', minHeight: '20rem', background: 'var(--bunn-2)' }}>
        <div class="kart-stripe" style={{ position: 'absolute', top: '0.25rem', left: '0.25rem', right: '3.75rem' }}>
          <Regionstripe merker={merker} dato={dato} iDag={I_DAG} gammel={gammel} />
        </div>
      </div>
    </Prove>
  );
}
const TRE = [varslet(1), varslet(2), uten('ikke-vurdert')];
const FEM = [varslet(4), varslet(3), varslet(2), varslet(2, 'tendens'), uten('mangler'), uten('ikke-vurdert')];

export function Kartdeler({ tema }: { tema: Tema }) {
  return (
    <>
      <Del id="kartfarger" navn="Snøfargene på terrenget">
        <p class="liten">{`Fra venstre: ingen farge, ${[0, 1, 2, 3, 4].map(trinnTekst).join(', ')}. Nedre halvdel: dempet.`}</p>
        <Prove navn="zoom 8, hele kilometerruter på ekte skyggekart"><Kartprove tema={tema} z={8} /></Prove>
        <Prove navn="zoom 11, ekte bratthetsmaske"><Kartprove tema={tema} z={11} /></Prove>
      </Del>

      <Del id="karttegn" navn="Tegnforklaring for kartet">
        <Prove navn="Pudder"><Karttegn /></Prove>
        <Prove navn="annen modus (fase 2b)"><Karttegn modus="blatur" /></Prove>
      </Del>

      <Del id="merke" navn="Regionmerket">
        <div class="stilark-rad">
          {MERKER.map(([navn, fare, gammel]) => (
            <Prove key={navn} navn={navn}>
              <Regionmerke region={1} navn="Eksempelregion" fare={fare} dato={I_DAG} iDag={I_DAG} gammel={gammel ?? false} velg={() => {}} />
            </Prove>
          ))}
        </div>
        <Prove navn="med navn, zoomet inn"><Regionmerke region={1} navn="Nord-Gudbrandsdalen" fare={varslet(3)} dato={I_DAG} iDag={I_DAG} visNavn /></Prove>
      </Del>

      <Del id="stripe" navn="Regionstripa">
        <Stripeprove navn="tre statuser" farer={TRE} />
        <Stripeprove navn="tre statuser, gammelt varsel" farer={TRE} gammel />
        <Stripeprove navn="mange statuser" farer={FEM} />
        <Stripeprove navn="mange statuser, gammelt varsel" farer={FEM} gammel />
        <Stripeprove navn="tre statuser med lange merker, gammelt" farer={[varslet(2, 'tendens'), varslet(3, 'tendens'), uten('ikke-vurdert')]} dato={DAGER[2]!} gammel />
      </Del>

      <Del id="symbol" navn="Stedsymboler">
        {(['tur', 'heis', 'bratt'] as const).map((type) => (
          <Prove key={type} navn={`${type}: fem trinn, ikke rangert, valgt`}>
            <div class="stilark-rad">
              {[20, 45, 55, 68, 85].map((s) => <Stedsymbol key={s} navn="Eksempel" type={type} sjanse={s} rangert visTall velg={() => {}} />)}
              <Stedsymbol navn="Eksempel" type={type} sjanse={85} rangert={false} velg={() => {}} />
              <Stedsymbol navn="Eksempel" type={type} sjanse={68} rangert valgt visTall velg={() => {}} />
            </div>
          </Prove>
        ))}
      </Del>

      <Del id="panel" navn="Trykk på ei rute">
        {panel('faregrad 2, villrein, sted og observasjon', {
          villrein: true, sted: { navn: 'Eksempeltinden', km: 2.3, velg: () => {} },
          obs: { km: 1.4, obs: { fore: 4, tid: '2026-12-30T12:00:00Z', lenke: 'https://www.regobs.no/' } },
        })}
        {panel('faregrad 2 og villrein', { villrein: true, sted: { navn: 'Eksempeltinden', km: 2.3, velg: () => {} } })}
        {panel('regel 5, villrein og gammelt varsel', { sjanseByte: 128 | 72, villrein: true, gammeltFra: '2026-12-29T15:00:00Z' })}
        {panel('faregrad 3 og regel 5', { fare: varslet(3), sjanseByte: 128 | 82, grunnByte: 0x52 })}
        {panel('faregrad 4: ikke noe tall', { fare: varslet(4), sjanseByte: 128 | 90 })}
        {panel('tendens 4, lørdag', { fare: varslet(4, 'tendens'), dato: DAGER[2]! })}
        {panel('varselet mangler', { fare: uten('mangler') })}
        {panel('ukjent region', { fare: null, regionType: null })}
        {panel('Sverige, regel 5, mangler data', { fare: SVERIGE, regionType: null, sjanseByte: 128 | 127, grunnByte: 0, retn: 0 })}
        {panel('B-region', { fare: uten('ikke-vurdert'), regionType: 'B', obs: { km: 0.8, obs: { fore: null, tid: '2026-12-29T12:00:00Z', lenke: 'https://www.regobs.no/' } } })}
        {panel('for gamle data', { alt: 'skjul', gammeltFra: '2026-12-29T15:00:00Z' })}
      </Del>

      <Del id="lag" navn="Kartlag og meldinger">
        <Prove navn="begge av"><Lagvelger topo={false} bratthet={false} endre={() => {}} /></Prove>
        <Prove navn="begge på"><Lagvelger topo bratthet endre={() => {}} /></Prove>
        <Prove navn="gamle data"><Kartmelding slag="gammel" hentet="2026-12-31T02:00:00Z" /></Prove>
        <Prove navn="skjult"><Kartmelding slag="skjul" hentet="2026-12-29T02:00:00Z" /><Kartmelding slag="skjul" hentet={null} /></Prove>
        <Prove navn="andre">{(['ikkeKlar', 'utenWebgl', 'blandet', 'feil', 'laster'] as const).map((s) => <Kartmelding key={s} slag={s} />)}</Prove>
      </Del>
    </>
  );
}
