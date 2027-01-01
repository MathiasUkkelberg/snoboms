import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fraUtm33, iNett, nett, tilPiksel, tilUtm33 } from './utm33.ts';

const punkter = JSON.parse(readFileSync(new URL('../../../pipeline/terreng/fixtures/utm33.json', import.meta.url), 'utf8')) as
  { lon: number; lat: number; x: number; y: number }[];

describe('EPSG:25833', () => {
  it('matches pyproj within 5 m, exactly and through the tile grid', () => {
    expect(punkter.length).toBeGreaterThanOrEqual(30);
    for (const q of punkter) {
      const [x, y] = tilUtm33(q.lon, q.lat);
      expect(Math.hypot(x - q.x, y - q.y)).toBeLessThan(0.05);
      for (const z of [9, 11]) {
        const [px, py] = tilPiksel(q.lon, q.lat, z);
        const tx = Math.floor(px / 256), ty = Math.floor(py / 256);
        const [gx, gy] = iNett(nett(z, tx, ty), px - tx * 256, py - ty * 256);
        expect(Math.hypot(gx - q.x, gy - q.y)).toBeLessThan(5);
      }
    }
  });
  it('goes back again', () => {
    for (const q of punkter) {
      const [lon, lat] = fraUtm33(q.x, q.y);
      expect(Math.abs(lon - q.lon)).toBeLessThan(1e-5);
      expect(Math.abs(lat - q.lat)).toBeLessThan(1e-5);
    }
  });
});
