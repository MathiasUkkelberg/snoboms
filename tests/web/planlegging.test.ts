// The schedule in publiser.yml: daylight saving must not move the afternoon run before the avalanche warnings (16:00),
// the data must not turn old between runs, and only the two archive runs may write to the repository.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { GAMMEL_TIMER } from '../../web/src/contracts.ts';

const sti = (f: string) => fileURLToPath(new URL(`../../${f}`, import.meta.url));
const yml = readFileSync(sti('.github/workflows/publiser.yml'), 'utf8');
const crons = [...yml.matchAll(/- cron: '(\d+) (\d+) \* \* \*'/g)].map((m) => ({ min: Number(m[1]), time: Number(m[2]) }));

/** Hour and minute in Norway for this UTC time on this day. */
const oslo = (dag: number, time: number, min: number): number => {
  const [h, m] = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Oslo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .format(new Date(Date.UTC(2027, 0, 1 + dag, time, min))).split(':').map(Number);
  return h! + m! / 60;
};

describe('publiser.yml', () => {
  test('the five runs of the spec, none on a full hour', () => {
    expect(crons.map((c) => `${c.time}:${c.min}`)).toEqual(['4:40', '7:40', '10:40', '15:20', '19:40']);
    expect(crons.every((c) => c.min !== 0)).toBe(true);
  });

  test('the afternoon run is after 16:00 in Norway every day of two years, leap day included', () => {
    // The fourth run, whatever time it has been given.
    const sent = crons[3]!;
    const tider = Array.from({ length: 731 }, (_, dag) => oslo(dag, sent.time, sent.min));
    expect(Math.min(...tider)).toBeGreaterThanOrEqual(16);
    // Both winter and summer time occur, so the sweep really crossed the changes.
    expect(new Set(tider.map((t) => Math.floor(t)))).toEqual(new Set([16, 17]));
  });

  test('no gap between runs is long enough to make the data old', () => {
    const minutter = crons.map((c) => c.time * 60 + c.min);
    const hull = minutter.map((m, i) => (minutter[(i + 1) % minutter.length]! - m + 1440) % 1440);
    expect(Math.max(...hull) / 60).toBeLessThan(GAMMEL_TIMER);
  });

  test('the archive is written by the 07:40 and 15:20 runs, and by a manual run on main', () => {
    const nevnt = new Set([...yml.matchAll(/github\.event\.schedule == '([^']+)'/g)].map((m) => m[1]));
    expect(nevnt).toEqual(new Set(['40 7 * * *', '20 15 * * *']));
    expect(yml.match(/contents: write/g)).toHaveLength(1);
    expect(existsSync(sti('.github/workflows/arkiv.yml')), 'two writers of the archive').toBe(false);
  });

  test('scheduled runs skip the browser checks, and every deploy passes the data gates first', () => {
    expect(yml).toMatch(/if: github\.event_name != 'schedule'\s+run: npm run check/);
    const porter = yml.indexOf('node scripts/check-sikkerhet.mjs --data data');
    expect(porter).toBeGreaterThan(yml.indexOf('python -m pipeline.kjor --ut data'));
    expect(porter).toBeLessThan(yml.indexOf('npm run build'));
    expect(porter).toBeLessThan(yml.indexOf('upload-pages-artifact'));
  });
});
