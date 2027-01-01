// The page as big as it gets: every approved place and every region on the map. For the map gates, the budgets and the
// screenshots. Forecasts, warnings and chances are invented and say nothing about any snow.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Datasett, StedData } from './forventet.ts';
import { fulltSkann, medRegioner, type FulltSkann } from './skann.ts';

const fil = <T>(navn: string): T => JSON.parse(readFileSync(new URL(`../../data-static/${navn}.json`, import.meta.url), 'utf8')) as T;

/** Every approved place as it is published, with a forecast borrowed from a fixture place of the same type. */
export function alleSteder(d: Datasett): Datasett {
  const terreng = new Map(fil<{ id: string }[]>('steder-terreng').map((r) => [r.id, r]));
  const godkjente = fil<(StedData & { status: string })[]>('steder').filter((s) => s.status === 'godkjent');
  const felt = Object.keys(d.steder[0]!);
  const ut: Datasett = { ...d, steder: [], prognose: { ...d.prognose, steder: {} } };
  for (const s of godkjente) {
    const alt: Record<string, unknown> = { ...s, ...terreng.get(s.id) };
    const mal = d.steder.find((x) => x.type === s.type) ?? d.steder[0]!;
    ut.steder.push(Object.fromEntries(Object.entries(alt).filter(([k]) => felt.includes(k))) as unknown as StedData);
    ut.prognose.steder[s.id] = d.prognose.steder[mal.id]!;
  }
  return ut;
}

export type Region = Datasett['varsom']['regioner'][number];
export type Fareverdi = Pick<Region['dager'][number]['fare'], 'status' | 'niva' | 'publisert'>;

/**
 * All approved places, every region that has an outline or cells, and the full-size scan over the built cell index.
 * `fare` gives each region its warning on every day.
 */
export function fulltSett(dist: string, d: Datasett, fare?: (region: Region) => Fareverdi): { data: Datasett; skann: FulltSkann; omrader: { id: number; navn: string }[] } {
  const skann = fulltSkann(dist, d.meta.kjort, d.prognose.dager);
  const omrader = (JSON.parse(readFileSync(join(dist, 'terreng', 'regioner.json'), 'utf8')) as {
    features: { properties: { id: number; navn: string } }[];
  }).features.map((f) => f.properties);
  const varsom = structuredClone(medRegioner(d.varsom, [...new Set([...skann.regioner, ...omrader.map((o) => o.id)])]));
  const har = new Set(d.varsom.regioner.map((r) => r.id));
  for (const r of varsom.regioner) {
    if (!har.has(r.id)) Object.assign(r, { navn: omrader.find((o) => o.id === r.id)?.navn ?? String(r.id) });
    const verdi = fare?.(r);
    for (const dag of r.dager) Object.assign(dag.fare, { region: r.id }, verdi);
  }
  return { data: { ...alleSteder(d), varsom }, skann, omrader };
}
