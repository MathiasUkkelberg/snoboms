import { expect, test } from 'vitest';
import { rangverdi, type Fare, type Sted } from '../contracts.ts';
import { dag, prognose, sted, VARSEL, varslet } from '../stil/eksempler.ts';
import { BlandetFeil, hentData, rens, webLenke, type Data, type Hent } from './data.ts';

const KJORT = '2026-12-31T11:00:00Z';
const TREFF: Data['treff'] = { oppdatert: KJORT, modell: 'x', bakprove: [], regioner: [], varsler: [], bom: [], pastander: [] };
function filer(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    'meta.json': { kontrakt: 1, kjort: KJORT, modell: 'x', kilder: [] },
    'steder.json': [] as Sted[],
    'prognose.json': { kjort: KJORT, modell: 'x', dager: [], steder: {} },
    'varsom.json': { kjort: KJORT, kreditering: 'k', regioner: [] },
    'treff.json': { pastander: [] },
    ...over,
  };
}
/** A server whose answers depend on whether the browser cache was bypassed. */
const tjener = (forst: Record<string, unknown>, etter = forst, kall: string[] = []): Hent => async (url, valg) => {
  const fil = url.split('/').at(-1)!;
  kall.push(`${valg.cache} ${fil}`);
  const innhold = (valg.cache === 'reload' ? etter : forst)[fil];
  return innhold === undefined ? new Response('', { status: 404 }) : Response.json(innhold);
};
const gammelPrognose = { 'prognose.json': { kjort: '2026-12-30T11:00:00Z', modell: 'x', dager: [], steder: {} } };

test('mixed runs are fetched once more, past the cache', async () => {
  const kall: string[] = [];
  const data = await hentData(tjener(filer(gammelPrognose), filer(), kall));
  expect(data.prognose.kjort).toBe(KJORT);
  expect(kall.filter((k) => k.startsWith('reload'))).toHaveLength(5);
});

test('still mixed, or an unknown contract: an error and no data', async () => {
  await expect(hentData(tjener(filer(gammelPrognose)))).rejects.toBeInstanceOf(BlandetFeil);
  await expect(hentData(tjener(filer({ 'meta.json': { kontrakt: 2, kjort: KJORT, kilder: [] } })))).rejects.toBeInstanceOf(BlandetFeil);
  await expect(hentData(tjener(filer({ 'steder.json': {} })))).rejects.toBeInstanceOf(BlandetFeil);
});

test('a missing file is a load error, also the one with what is not proven', async () => {
  for (const fil of ['varsom.json', 'treff.json']) {
    await expect(hentData(tjener(filer({ [fil]: undefined })))).rejects.toThrow(`${fil}: 404`);
  }
});

test('an unknown status or level is "mangler" and takes the place off the list', () => {
  const rart = [
    { status: 'noe-nytt', niva: null, region: 1, publisert: null, lenke: 'https://www.varsom.no/' },
    { ...varslet(2), niva: 0 },
  ] as unknown as Fare[];
  for (const fare of rart) {
    const inn: Data = {
      meta: { kontrakt: 1, kjort: KJORT, modell: 'x', kilder: [] },
      steder: [],
      prognose: { kjort: KJORT, modell: 'x', dager: [], steder: { a: prognose([[90, 20, 5]], () => ({ fare })) } },
      varsom: { kjort: KJORT, kreditering: 'k', regioner: [{ id: 1, navn: 'r', type: 'A', hentet: null, dager: [{ ...VARSEL, fare }] }] },
      treff: TREFF,
    };
    const ut = rens(inn);
    const d = ut.prognose.steder.a!.dager[0]!;
    expect(d.fare.status).toBe('mangler');
    expect(d.rangering).toEqual({ rangert: false, hvorforIkke: 'mangler-varsel' });
    expect(rangverdi('tur', d, 'pudder', 'fersk')).toBeNull();
    expect(ut.varsom.regioner[0]!.dager[0]!.fare.status).toBe('mangler');
  }
});

test('only web addresses become links', () => {
  expect(webLenke('https://ut.no/x')).toBe('https://ut.no/x');
  for (const ond of ['javascript:alert(1)', 'data:text/html,x', '/x', '', null]) expect(webLenke(ond)).toBeNull();
  const s = sted('a', 'A', 'heis', {
    anlegg: 'javascript:alert(1)', kilder: [{ hva: 'navn', url: 'ikke en adresse' }],
    hensyn: [{ tekst: { nb: 'h', en: null }, url: 'javascript:x' }],
  });
  const ut = rens({
    meta: { kontrakt: 1, kjort: KJORT, modell: 'x', kilder: [] }, steder: [s],
    prognose: { kjort: KJORT, modell: 'x', dager: [], steder: { a: { hoyde: 1, dager: [dag(0)] } } },
    varsom: { kjort: KJORT, kreditering: 'k', regioner: [] }, treff: TREFF,
  }).steder[0]!;
  expect([ut.anlegg, ut.kilder, ut.hensyn[0]!.url]).toEqual([null, [], '#']);
});

test('a miss keeps its row when its address is not one to follow', () => {
  const bom = { dato: '2026-12-31', varsletDato: '2026-12-31', sted: 's', sagt: 80, fore: 1 as const, forklaring: null };
  const inn: Data = {
    meta: { kontrakt: 1, kjort: KJORT, modell: 'x', kilder: [] }, steder: [],
    prognose: { kjort: KJORT, modell: 'x', dager: [], steder: {} }, varsom: { kjort: KJORT, kreditering: 'k', regioner: [] },
    treff: { ...TREFF, bom: [{ ...bom, lenke: 'javascript:alert(1)' }, { ...bom, lenke: 'https://www.regobs.no/Registration/1' }] },
  };
  expect(rens(inn).treff.bom.map((b) => b.lenke)).toEqual(['https://www.regobs.no/', 'https://www.regobs.no/Registration/1']);
});
