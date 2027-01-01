// @vitest-environment happy-dom
// The map's colours, on the terrain they are drawn on, and the map pieces' safety behaviour.
import { readFileSync } from 'node:fs';
import { h, render, type VNode } from 'preact';
import { expect, test } from 'vitest';
import { Karttegn, Regionmerke, Regionstripe, Stedsymbol } from './komponenter/Kartdeler.tsx';
import { Rutepanel, type RutepanelProps } from './komponenter/Rutepanel.tsx';
import { svarNokkel } from './komponenter/Svar.tsx';
import { DAGER, I_DAG, SVERIGE, uten, varslet } from './eksempler.ts';
import { dempet, hullfarge, SKYGGE, SNO_DEKK, SNOGRENSER, snofarge, snotrinn, type Rgb, type Tema } from './skala.ts';

const tegn = <P>(v: VNode<P>): HTMLElement => {
  const e = document.createElement('div');
  render(v, e);
  return e;
};
const TEMA: Tema[] = ['lys', 'mork'];
const sjanser = [0, ...SNOGRENSER];

test('the CSS variables are the same colours as the scale', () => {
  const css = readFileSync(new URL('./tokens.css', `file://${process.cwd()}/web/src/stil/skala.test.ts`), 'utf8');
  const hex = (c: Rgb) => `#${c.map((x) => x.toString(16).padStart(2, '0')).join('')}`;
  for (const [tema, start] of [['lys', ":root,\n[data-tema='lys']"], ['mork', "\n[data-tema='morkt']"]] as const) {
    const blokk = css.slice(css.indexOf(start), css.indexOf('}', css.indexOf(start)));
    sjanser.forEach((s, i) => expect(blokk).toContain(`--kart-${i + 1}: ${hex(snofarge(s, tema))};`));
    expect(blokk).toContain(`--kart-hull: ${hex(hullfarge(tema))};`);
  }
});

test('the map changes colour where the front page changes its words', () => {
  for (let s = 1; s <= 95; s++) {
    if (svarNokkel(s) !== svarNokkel(s - 1)) expect(snotrinn(s)).toBeGreaterThan(snotrinn(s - 1));
  }
});

// Colour blindness: Machado et al. 2009, full severity, on linear RGB.
const SYN: Record<string, number[] | null> = {
  vanlig: null,
  prot: [0.152286, 1.052583, -0.204868, 0.114503, 0.786281, 0.099216, -0.003882, -0.048116, 1.051998],
  deut: [0.367322, 0.860646, -0.227968, 0.280085, 0.672501, 0.047413, -0.01182, 0.04294, 0.968881],
  trit: [1.255528, -0.076749, -0.178779, -0.078411, 0.930809, 0.147602, 0.004733, 0.691367, 0.3039],
};
/** CIE Lab, optionally colour blind, optionally in sun (the same flare as kontrast.test.ts). */
function lab(rgb: number[], m: number[] | null, sol: boolean): number[] {
  let c = rgb.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4));
  if (m) c = [0, 3, 6].map((i) => Math.min(1, Math.max(0, m[i]! * c[0]! + m[i + 1]! * c[1]! + m[i + 2]! * c[2]!)));
  if (sol) c = c.map((x) => (x * 600 + 100) / 700);
  const [r, g, b] = c as [number, number, number];
  const f = (x: number) => (x > 0.008856 ? Math.cbrt(x) : 7.787 * x + 16 / 116);
  const X = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const Y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const Z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * Y - 16, 500 * (X - Y), 200 * (Y - Z)];
}
const dE = (a: number[], b: number[]) => Math.hypot(...a.map((x, i) => x - b[i]!));

// Greys of the land in our hillshade tiles: about the 2nd, 10th, 50th, 90th and 98th percentile.
const SKYGGEGRA = [117, 165, 200, 220, 244];
const terreng = (tema: Tema, g: number) => {
  const { 'raster-brightness-min': a, 'raster-brightness-max': b } = SKYGGE[tema];
  return 255 * (a + (b - a) * (g / 255));
};
const paa = (farge: Rgb, bunn: number) => farge.map((x) => SNO_DEKK * x + (1 - SNO_DEKK) * bunn);

test.each(TEMA)('%s: the steps stay apart on the terrain, and from bare terrain, for every kind of sight', (tema) => {
  for (const [navn, m] of Object.entries(SYN)) {
    for (const sol of [false, true]) {
      for (const g of SKYGGEGRA) {
        const bunn = terreng(tema, g);
        const farger = sjanser.map((s) => lab(paa(snofarge(s, tema), bunn), m, sol));
        for (let i = 1; i < farger.length; i++) expect(dE(farger[i - 1]!, farger[i]!), `${navn} ${sol} ${g} ${i}`).toBeGreaterThan(sol ? 6.5 : 10);
        // No colour means level 4–5, missing warning or missing data: the lowest step must not pass for it.
        for (const bar of SKYGGEGRA) {
          const grå = terreng(tema, bar);
          expect(dE(farger[0]!, lab([grå, grå, grå], m, sol)), `${navn} ${sol} ${g}/${bar}`).toBeGreaterThan(sol ? 4.5 : 8.5);
        }
        // The dempet holes are seen against every step.
        for (const f of farger) expect(dE(f, lab(hullfarge(tema), m, sol))).toBeGreaterThan(sol ? 9 : 20);
      }
    }
  }
});

test('dempet: every 4 x 4 window has both, and tiles join', () => {
  for (const z of [5, 7, 8, 11]) {
    for (let x = 0; x < 12; x++) {
      for (let y = 0; y < 12; y++) {
        const hull = Array.from({ length: 16 }, (_, i) => dempet(x + (i % 4), y + Math.floor(i / 4), z)).filter(Boolean).length;
        expect(hull).toBe(8);
        expect(dempet(x + 256, y, z)).toBe(dempet(x, y, z));
      }
    }
  }
});

const panel = (over: Partial<RutepanelProps> = {}) => tegn(h(Rutepanel, {
  sjanseByte: 72, grunnByte: 0x11, dato: I_DAG, iDag: I_DAG, fare: varslet(2), regionType: 'A', alt: 'fersk',
  hoyde: 1100, retn: 0b101, villrein: false, lukk: () => {}, ...over,
}));

test('tap panel: the fixed order', () => {
  const e = panel({ sjanseByte: 128 | 72, villrein: true, sted: { navn: 'Eksempel', km: 2.34, velg: () => {} } });
  const deler = ['.farefelt', '.rp-vent', '.rp-sno .sjanse', '.grunner', '.rp-villrein', '.rp-sted', '.fast-linje'].map((s) => e.querySelector(s)!);
  deler.slice(1).forEach((d, i) => expect(deler[i]!.compareDocumentPosition(d) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy());
  expect(e.textContent).toContain('Ett tall for hele kilometerruta.');
  expect(e.textContent).toContain('De vender blant annet mot nord og øst.');
  expect(e.textContent).toContain('2,3 km unna');
});

test('tap panel: no number and no reasons where there is no colour', () => {
  for (const over of [
    { fare: varslet(4) }, { fare: varslet(5) }, { fare: varslet(4, 'tendens') }, { fare: uten('mangler') }, { fare: null },
    { alt: 'skjul' as const }, { sjanseByte: 127 },
  ]) {
    const e = panel(over);
    expect(e.querySelector('.sjanse-tall'), JSON.stringify(over)).toBeNull();
    expect(e.querySelector('.grunner')).toBeNull();
  }
  expect(panel({ fare: varslet(4) }).textContent).toContain('Ikke i dag: faregrad 4 Stor.');
  expect(panel({ fare: null }).textContent).toContain('Varselet kunne ikke hentes');
  expect(panel({ sjanseByte: 128 | 127 }).textContent).toContain('vent på skredvarselet');
  expect(panel({ fare: varslet(3), dato: DAGER[2]! }).querySelector('.farefelt-alvor')).not.toBeNull();
});

test('grouped badges: one per status, highest first, every region named once with its own status', () => {
  const merker = [varslet(2), varslet(2, 'tendens'), uten('ikke-vurdert'), SVERIGE, varslet(4), uten('mangler'), varslet(2)]
    .map((fare, i) => ({ region: i + 1, navn: `R${i + 1}`, fare }));
  const e = tegn(h(Regionstripe, { merker, dato: I_DAG, iDag: I_DAG, gammel: true }));
  expect([...e.querySelectorAll('[data-gruppe]')].map((g) => g.getAttribute('data-gruppe')))
    .toEqual(['varslet-4', 'varslet-2', 'tendens-2', 'mangler', 'ikke-vurdert']);
  expect([...e.querySelectorAll('[data-region]')].map((n) => [n.textContent, n.getAttribute('data-fare'), n.getAttribute('data-niva')]))
    .toEqual([
      ['R5', 'varslet', '4'], ['R1', 'varslet', '2'], ['R7', 'varslet', '2'], ['R2', 'tendens', '2'], ['R6', 'mangler', null],
      ['R3', 'ikke-vurdert', null], ['R4', 'utenfor-norge', null],
    ]);
  expect(e.textContent!.match(/Gammelt varsel/g)).toHaveLength(1);
  expect(e.textContent).toContain('Ikke i dag:');
  expect(e.querySelector('button, a')).toBeNull();
  for (const g of e.querySelectorAll('[data-gruppe="ikke-vurdert"], [data-gruppe="mangler"]')) expect(g.querySelector('[class*="fm-niva"]')).toBeNull();
});

test('badges and symbols: official colours only for a level, snow colours only when ranked', () => {
  const merke = (fare: ReturnType<typeof uten>) => tegn(h(Regionmerke, { region: 1, navn: 'R', fare, dato: I_DAG, iDag: I_DAG }));
  for (const fare of [uten('ikke-vurdert'), uten('mangler'), SVERIGE]) expect(merke(fare).querySelector('[class*="fm-niva"]')).toBeNull();
  expect(merke(uten('ikke-vurdert')).textContent).toContain('Ikke vurdert');
  expect(merke(SVERIGE).textContent).toContain('Ikke vurdert');
  expect(merke(uten('mangler')).textContent).toContain('Varselet kunne ikke hentes');
  expect(merke(varslet(4)).textContent).toContain('Ikke i dag');
  expect(merke(varslet(2, 'tendens')).textContent).toContain('Tendens 2');
  // The button's name starts with the words on it.
  for (const fare of [varslet(2), varslet(4, 'tendens'), uten('ikke-vurdert'), uten('mangler'), SVERIGE]) {
    for (const gammel of [false, true]) {
      const knapp = tegn(h(Regionmerke, { region: 1, navn: 'Trollheimen', fare, dato: I_DAG, iDag: I_DAG, visNavn: true, gammel, velg: () => {} })).querySelector('button')!;
      expect(knapp.getAttribute('aria-label')!.startsWith(knapp.textContent!.replace(/\s+/g, ' ').trim())).toBe(true);
    }
  }
  const urangert = tegn(h(Stedsymbol, { navn: 'A', type: 'bratt', sjanse: 90, rangert: false, visTall: true, velg: () => {} }));
  expect(urangert.innerHTML).not.toContain('sym-trinn');
  expect(urangert.textContent).toBe('');
  expect(urangert.querySelector('button')!.getAttribute('aria-label')).toBe('A, Bratt linje, ikke rangert');
  expect(tegn(h(Karttegn, { modus: 'blatur' })).textContent).toContain('Terrenget viser Pudder.');
});
