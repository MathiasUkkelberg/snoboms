// A made-up terrain scan over the REAL cell index that is built into dist/: full size, for the map budget and the
// screenshots. The chances are invented and say nothing about any snow.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface FulltSkann { filer: Record<string, unknown>; antall: number; regioner: number[] }

export function fulltSkann(dist: string, kjort: string, dager: string[]): FulltSkann {
  const navn = readdirSync(join(dist, 'terreng')).filter((f) => /^celler-index\.[0-9a-f]{8}\.bin$/.test(f));
  if (navn.length !== 1) throw new Error(`expected one cell index in dist/terreng, found ${navn.length}`);
  const ix = readFileSync(join(dist, 'terreng', navn[0]!));
  const antall = ix.length / 9;
  const regioner = new Set<number>();
  const dag = Buffer.alloc(2 * antall);
  for (let i = 0; i < antall; i++) {
    const gts = ix.readUInt32LE(4 * i);
    regioner.add(ix.readUInt16LE(6 * antall + 2 * i) & 0x7fff);
    // Smooth over the map, so all five colour steps show in patches.
    dag[i] = Math.round(58 + 30 * Math.sin((gts % 1195) / 37) * Math.cos(Math.floor(gts / 1195) / 53));
    // One reason for and one against in every cell (new snow, wind damage): a tapped cell then has its full panel.
    dag[antall + i] = 1 | (1 << 4);
  }
  const filer: Record<string, unknown> = { 'celler.json': { kjort, hentet: kjort, versjon: navn[0]!.split('.')[1], antall, dager } };
  for (const d of dager) filer[`celler/${d}.bin`] = dag;
  return { filer, antall, regioner: [...regioner] };
}

/** varsom.json with every region of the cells: a region it doesn't have gets a copy of the days of the first one. */
export function medRegioner<T extends { regioner: { id: number }[] }>(varsom: T, ider: number[]): T {
  const har = new Set(varsom.regioner.map((r) => r.id));
  const mal = varsom.regioner[0]!;
  // A deep copy each: a test that gives one region a warning must not give it to the others.
  const nye = ider.filter((id) => id !== 9001 && !har.has(id)).map((id) => ({ ...structuredClone(mal), id }));
  return { ...varsom, regioner: [...varsom.regioner, ...nye] };
}
