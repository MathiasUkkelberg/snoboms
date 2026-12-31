// What may be published. Used by the publish build (vite.config.ts) and tested by check:publisering.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { alleFiler } from './filer.ts';

/** Returns the reasons the data folder must not be published. Empty list = fine. A missing or empty folder is fine (Phase 0). */
export function sjekkPublisering(mappe: string): string[] {
  if (!existsSync(mappe)) return [];
  if (!statSync(mappe).isDirectory()) return [`${mappe} is not a folder`];
  const filer = alleFiler(mappe);
  if (filer.length === 0) return [];

  const feil: string[] = [];
  const data = new Map<string, unknown>();
  for (const fil of filer.filter((f) => f.endsWith('.json'))) {
    try {
      const innhold: unknown = JSON.parse(readFileSync(join(mappe, fil), 'utf8'));
      data.set(fil, innhold);
      if (typeof innhold === 'object' && innhold !== null && 'fixture' in innhold) feil.push(`${fil}: has "fixture", test data`);
    } catch (e) {
      feil.push(`${fil}: unreadable (${e instanceof Error ? e.message : String(e)})`);
    }
  }
  if (!filer.includes('meta.json')) feil.push('meta.json is missing');

  const steder = data.get('steder.json');
  const ider = new Set<string>();
  if (steder !== undefined) {
    if (!Array.isArray(steder)) feil.push('steder.json: not a list');
    else {
      for (const s of steder as { id?: string; status?: string }[]) {
        if (s?.status !== 'godkjent') feil.push(`steder.json: ${s?.id ?? '?'} has status "${s?.status}", not "godkjent"`);
        if (s?.id) ider.add(s.id);
      }
    }
  }
  const prognose = data.get('prognose.json') as { steder?: Record<string, unknown> } | undefined;
  for (const id of Object.keys(prognose?.steder ?? {})) {
    if (!ider.has(id)) feil.push(`prognose.json: ${id} is not an approved place in steder.json`);
  }
  return feil;
}
