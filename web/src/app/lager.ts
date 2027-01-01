// The last data, kept on the device for when there is no network. One entry per key, so a set is never half old, half new.
// The age rules are the same as for fresh data: they read `hentet` in what was saved, and nothing here restamps it.

/** The prefix is ours on a host other sites share. public/sw.js deletes by it. */
export const LAGER = 'snoboms-data';
const adresse = (nokkel: string): string => `${import.meta.env.BASE_URL}lagret/${nokkel}`;

/** Storage can be missing, switched off or full. The page works the same without it. */
export async function lagre(nokkel: string, verdi: unknown): Promise<void> {
  try {
    await (await caches.open(LAGER)).put(adresse(nokkel), new Response(JSON.stringify(verdi)));
  } catch { /* not kept */ }
}

export async function hentLagret<T>(nokkel: string): Promise<T | null> {
  try {
    const svar = await (await caches.open(LAGER)).match(adresse(nokkel), { ignoreVary: true });
    return svar ? ((await svar.json()) as T) : null;
  } catch {
    return null;
  }
}
