// Contrast of the tokens, indoors and in sunlight. Read straight from tokens.css.
// Sunlight assumption (not measured): a 600 cd/m² phone screen with 100 cd/m² of reflected light on top.
import { readFileSync, statSync } from 'node:fs';
import { expect, test } from 'vitest';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

function blokk(start: string): Record<string, string> {
  const fra = css.indexOf('{', css.indexOf(start));
  const innhold = css.slice(fra + 1, css.indexOf('}', fra));
  return Object.fromEntries([...innhold.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1]!, m[2]!]));
}
const lys = blokk(":root,\n[data-tema='lys']");
const morkt = blokk("\n[data-tema='morkt']");
const system = blokk(":root:not([data-tema='lys'])");

function luminans(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function kontrast(a: string, b: string, sol = false): number {
  const [x, y] = [luminans(a), luminans(b)].sort((p, q) => q - p) as [number, number];
  return sol ? (x * 600 + 100) / (y * 600 + 100) : (x + 0.05) / (y + 0.05);
}

test('the two dark blocks in tokens.css are the same', () => {
  expect(system).toEqual(morkt);
  expect(Object.keys(lys).length).toBeGreaterThan(15);
});

test.each([['light', lys], ['dark', morkt]] as const)('%s theme meets AA', (_, f) => {
  for (const tekst of [f.blekk!, f['blekk-svak']!, f.handling!]) {
    expect(kontrast(tekst, f.bunn!)).toBeGreaterThanOrEqual(4.5);
  }
  expect(kontrast(f.blekk!, f.valgt!)).toBeGreaterThanOrEqual(4.5);
  expect(kontrast(f['handling-blekk']!, f.handling!)).toBeGreaterThanOrEqual(4.5);
  expect(kontrast(f['gul-blekk']!, f.gul!)).toBeGreaterThanOrEqual(4.5);
  // Lines and shapes that carry information: 3:1.
  for (const form of [f.strek!, f.skravur!, f['sno-los']!]) expect(kontrast(form, f.bunn!)).toBeGreaterThanOrEqual(3);
  // Textures on their layer.
  expect(kontrast(f['sno-ny-tegn']!, f['sno-ny']!)).toBeGreaterThanOrEqual(3);
});

test('light theme stays readable in sunlight', () => {
  expect(kontrast(lys.blekk!, lys.bunn!, true)).toBeGreaterThanOrEqual(4.5);
  expect(kontrast(lys['blekk-svak']!, lys.bunn!, true)).toBeGreaterThanOrEqual(3);
  expect(kontrast(lys['sno-ny']!, lys.bunn!, true)).toBeGreaterThanOrEqual(3);
});

test('black figures on every official colour', () => {
  for (const farge of ['#ccff66', '#ffff00', '#ff9900', '#ff0000']) {
    expect(css).toContain(farge);
    expect(kontrast('#000000', farge)).toBeGreaterThanOrEqual(4.5);
  }
});

test('the font is at most 60 kB', () => {
  expect(statSync(new URL('./skrift/archivo-snoboms.woff2', import.meta.url)).size).toBeLessThanOrEqual(60_000);
});
