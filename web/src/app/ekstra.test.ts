import { expect, test } from 'vitest';
import { hentObservasjoner, hentOmrader, hentProfil } from './ekstra.ts';
import type { Hent } from './data.ts';

const KJORT = '2026-12-31T15:00:00Z';
const svarer = (...filer: unknown[]): Hent & { cache: (RequestCache | undefined)[] } => {
  const cache: (RequestCache | undefined)[] = [];
  const hent = async (_: string, valg: RequestInit) => {
    cache.push(valg.cache);
    const fil = filer[Math.min(cache.length, filer.length) - 1];
    return fil === null ? new Response('', { status: 404 }) : new Response(JSON.stringify(fil));
  };
  return Object.assign(hent, { cache });
};
const profil = (over: object = {}) => ({ id: 'a', kjort: KJORT, dager: [{ dato: '2026-12-31', prognose: false, lag: [{ type: 'los', cm: 4 }], spenn: null }], ...over });

test('a profile must be of this run and this place, and drawable', async () => {
  expect(await hentProfil('a', KJORT, svarer(profil()))).not.toBeNull();
  const gammel = svarer(profil({ kjort: '2026-12-30T15:00:00Z' }));
  expect(await hentProfil('a', KJORT, gammel)).toBeNull();
  expect(gammel.cache).toEqual(['no-cache', 'reload']);
  expect(await hentProfil('a', KJORT, svarer(profil({ kjort: 'x' }), profil()))).not.toBeNull();
  for (const galt of [
    null, profil({ id: 'b' }), profil({ dager: 'x' }),
    profil({ dager: [{ dato: '2026-12-31', lag: [{ type: 'is', cm: 1 }], spenn: null }] }),
  ]) expect(await hentProfil('a', KJORT, svarer(galt))).toBeNull();
});

test('observations: only web links, unknown ratings are none, and a missing file is null and not an empty list', async () => {
  const obs = (over: object) => ({ id: 1, tid: KJORT, fore: 4, lenke: 'https://www.regobs.no/Registration/1', naer: [], ...over });
  const fil = { kjort: KJORT, observasjoner: [obs({}), obs({ id: 2, lenke: 'javascript:alert(1)' }), obs({ id: 3, fore: 9 }), obs({ id: 4, tid: 'i går' })] };
  expect((await hentObservasjoner(KJORT, svarer(fil)))?.map((o) => [o.id, o.fore])).toEqual([[1, 4], [3, null]]);
  expect(await hentObservasjoner(KJORT, svarer(null))).toBeNull();
  expect(await hentOmrader(KJORT, svarer({ kjort: KJORT, omrader: [{ navn: 'x' }] }))).toBeNull();
  expect(await hentOmrader(KJORT, svarer({ kjort: KJORT, omrader: [] }))).toEqual([]);
});
