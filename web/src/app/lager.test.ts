// The saved copy: kept as one set, used only when the network fails or is silent, and never in place of mixed files.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BlandetFeil, hentData, hentLagretData, nettForst, type Data, type Hent } from './data.ts';
import { hentOmrader } from './ekstra.ts';

const les = <T>(navn: string): T =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../../../tests/fixtures/web/normal/${navn}.json`, import.meta.url)), 'utf8')) as T;
const filer = (): Record<string, unknown> =>
  Object.fromEntries(['meta', 'steder', 'prognose', 'varsom', 'treff', 'omrader'].map((n) => [`${n}.json`, les(n)]));

const nett = (innhold: Record<string, unknown>): Hent => async (url) => {
  const verdi = innhold[url.split('/data/')[1]!];
  return new Response(verdi === undefined ? '' : JSON.stringify(verdi), { status: verdi === undefined ? 404 : 200 });
};
const uteAvNett: Hent = async () => { throw new TypeError('offline'); };

let lagret: Map<string, string>;
beforeEach(() => {
  lagret = new Map();
  vi.stubGlobal('caches', {
    open: async () => ({
      put: async (k: string, svar: Response) => { lagret.set(k, await svar.text()); },
      match: async (k: string) => (lagret.has(k) ? new Response(lagret.get(k)) : undefined),
    }),
  });
});
afterEach(() => { vi.unstubAllGlobals(); });

const vist = () => {
  const alt: [Data, boolean][] = [];
  return { alt, vis: (d: Data, fra: boolean) => { alt.push([d, fra]); } };
};
const lagretFerdig = () => vi.waitFor(() => expect(lagret.size).toBeGreaterThan(0));

describe('the saved set', () => {
  it('is what is shown without a network, with the times it was fetched with', async () => {
    const ferske = await hentData(nett(filer()));
    await lagretFerdig();
    const v = vist();
    await nettForst(v.vis, uteAvNett);
    expect(v.alt).toEqual([[ferske, true]]);
    expect(v.alt[0]![0].meta.kilder).toEqual(les<Data['meta']>('meta').kilder);
  });

  it('is kept whole when one file fails while the others are new', async () => {
    await hentData(nett(filer()));
    await lagretFerdig();
    const for_ = [...lagret.values()];
    const nye = filer();
    const meta = { ...les<Data['meta']>('meta'), kjort: '2027-01-02T00:00:00Z' };
    const v = vist();
    await nettForst(v.vis, nett({ ...nye, 'meta.json': meta, 'prognose.json': undefined }));
    expect(v.alt.map(([d, fra]) => [d.meta.kjort, fra])).toEqual([[les<Data['meta']>('meta').kjort, true]]);
    expect([...lagret.values()]).toEqual(for_);
  });

  it('never stands in for files that do not belong together', async () => {
    await hentData(nett(filer()));
    await lagretFerdig();
    const meta = { ...les<Data['meta']>('meta'), kjort: '2027-01-02T00:00:00Z' };
    const v = vist();
    await expect(nettForst(v.vis, nett({ ...filer(), 'meta.json': meta }))).rejects.toBeInstanceOf(BlandetFeil);
    expect(v.alt).toEqual([]);
  });

  it('of another contract is not used', async () => {
    await hentData(nett(filer()));
    await lagretFerdig();
    for (const [k, verdi] of lagret) {
      const d = JSON.parse(verdi) as Data;
      lagret.set(k, JSON.stringify({ ...d, meta: { ...d.meta, kontrakt: -1 } }));
    }
    expect(await hentLagretData()).toBeNull();
    await expect(nettForst(vist().vis, uteAvNett)).rejects.toThrow('offline');
  });

  it('is shown while a silent network is waited for, and replaced by the answer', async () => {
    await hentData(nett(filer()));
    await lagretFerdig();
    const v = vist();
    const sen: Hent = async (url, valg) => { await new Promise((ferdig) => setTimeout(ferdig, 60)); return nett(filer())(url, valg); };
    await nettForst(v.vis, sen, 5);
    expect(v.alt.map(([, fra]) => fra)).toEqual([true, false]);
  });

  it('gives an error, as before, when there is nothing saved or no storage', async () => {
    await expect(nettForst(vist().vis, uteAvNett)).rejects.toThrow('offline');
    vi.stubGlobal('caches', undefined);
    await expect(nettForst(vist().vis, uteAvNett)).rejects.toThrow('offline');
    expect((await hentData(nett(filer()))).meta.kjort).toBeTruthy();
  });

  it('keeps an extra file for the same run only', async () => {
    const { kjort } = les<Data['meta']>('meta');
    const omrader = await hentOmrader(kjort, nett(filer()));
    expect(omrader).not.toBeNull();
    await lagretFerdig();
    expect(await hentOmrader(kjort, uteAvNett)).toEqual(omrader);
    expect(await hentOmrader('2027-01-02T00:00:00Z', uteAvNett)).toBeNull();
  });
});
