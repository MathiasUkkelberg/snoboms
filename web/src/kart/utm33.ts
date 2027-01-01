// WGS84/ETRS89 <-> EPSG:25833 (UTM 33), Krüger series to n³: millimetres also 10° west of the central meridian.
// Pure. The cells are squares in this system (contracts.ts), the map is Web Mercator.

const A0 = 6_378_137;
const F = 1 / 298.257222101;                                  // GRS80
const K0 = 0.9996, LON0 = 15, OST0 = 500_000;
const n = F / (2 - F);
const A = (A0 / (1 + n)) * (1 + n ** 2 / 4 + n ** 4 / 64);
const ALFA = [n / 2 - (2 * n ** 2) / 3 + (5 * n ** 3) / 16, (13 * n ** 2) / 48 - (3 * n ** 3) / 5, (61 * n ** 3) / 240] as const;
const BETA = [n / 2 - (2 * n ** 2) / 3 + (37 * n ** 3) / 96, n ** 2 / 48 + n ** 3 / 15, (17 * n ** 3) / 480] as const;
const DELTA = [2 * n - (2 * n ** 2) / 3 - 2 * n ** 3, (7 * n ** 2) / 3 - (8 * n ** 3) / 5, (56 * n ** 3) / 15] as const;
const E = (2 * Math.sqrt(n)) / (1 + n);
const RAD = Math.PI / 180;

export function tilUtm33(lon: number, lat: number): [x: number, y: number] {
  const s = Math.sin(lat * RAD), l = (lon - LON0) * RAD;
  const t = Math.sinh(Math.atanh(s) - E * Math.atanh(E * s));
  const xi = Math.atan2(t, Math.cos(l)), eta = Math.atanh(Math.sin(l) / Math.sqrt(1 + t * t));
  let x = eta, y = xi;
  ALFA.forEach((a, i) => {
    const j = 2 * (i + 1);
    x += a * Math.cos(j * xi) * Math.sinh(j * eta);
    y += a * Math.sin(j * xi) * Math.cosh(j * eta);
  });
  return [OST0 + K0 * A * x, K0 * A * y];
}

export function fraUtm33(x: number, y: number): [lon: number, lat: number] {
  const xi = y / (K0 * A), eta = (x - OST0) / (K0 * A);
  let xi2 = xi, eta2 = eta;
  BETA.forEach((b, i) => {
    const j = 2 * (i + 1);
    xi2 -= b * Math.sin(j * xi) * Math.cosh(j * eta);
    eta2 -= b * Math.cos(j * xi) * Math.sinh(j * eta);
  });
  const chi = Math.asin(Math.sin(xi2) / Math.cosh(eta2));
  let lat = chi;
  DELTA.forEach((d, i) => { lat += d * Math.sin(2 * (i + 1) * chi); });
  return [LON0 + Math.atan2(Math.sinh(eta2), Math.cos(xi2)) / RAD, lat / RAD];
}

// ── Web Mercator tiles of 256 px ──

/** Global pixel coordinates at tile zoom z -> lon, lat. */
export function fraPiksel(px: number, py: number, z: number): [lon: number, lat: number] {
  const s = 256 * 2 ** z;
  return [(px / s) * 360 - 180, Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / s))) / RAD];
}
export function tilPiksel(lon: number, lat: number, z: number): [px: number, py: number] {
  const s = 256 * 2 ** z;
  return [((lon + 180) / 360) * s, ((1 - Math.asinh(Math.tan(lat * RAD)) / Math.PI) / 2) * s];
}

/** 17 × 17 exact points per tile; pixels between them are interpolated. */
const RUTER = 16, SIDE = RUTER + 1, STEG = 256 / RUTER;
export interface Nett { x: Float64Array; y: Float64Array }

export function nett(z: number, x: number, y: number): Nett {
  const ut: Nett = { x: new Float64Array(SIDE * SIDE), y: new Float64Array(SIDE * SIDE) };
  for (let j = 0; j < SIDE; j++) {
    for (let i = 0; i < SIDE; i++) {
      const [e, no] = tilUtm33(...fraPiksel(x * 256 + i * STEG, y * 256 + j * STEG, z));
      ut.x[j * SIDE + i] = e;
      ut.y[j * SIDE + i] = no;
    }
  }
  return ut;
}

/** EPSG:25833 of the point (px, py) inside the tile, 0–256. */
export function iNett(g: Nett, px: number, py: number): [x: number, y: number] {
  const i = Math.min(RUTER - 1, Math.floor(px / STEG)), j = Math.min(RUTER - 1, Math.floor(py / STEG));
  const u = px / STEG - i, v = py / STEG - j, k = j * SIDE + i;
  const blend = (a: Float64Array): number =>
    (a[k]! * (1 - u) + a[k + 1]! * u) * (1 - v) + (a[k + SIDE]! * (1 - u) + a[k + SIDE + 1]! * u) * v;
  return [blend(g.x), blend(g.y)];
}
