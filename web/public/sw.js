// Keeps the page itself for when there is no network: index.html and the script, style and font files. Data is not handled
// here (src/app/lager.ts keeps the last complete set), so /data/ and /terreng/ always go straight to the network.
//
// TO REMOVE THIS SERVICE WORKER FROM EVERY PHONE: set FJERN to true and publish. Keep the file under the same name.
const FJERN = false;

const FORAN = 'snoboms-'; // Cache Storage is shared by every site on this host: only our own is ever deleted.
const SKALL = `${FORAN}skall`;
const ROT = new URL('./', self.location.href).pathname;
const FILER = new RegExp(`${ROT}assets/[\\w.-]+`, 'g');
/** With a copy at hand, a network this slow is not waited for. */
const VENT_MS = 4000;

/** A real file, and not an error page in its place. */
const heil = (svar) => svar.ok && !(svar.headers.get('content-type') ?? '').startsWith('text/html');

/** The page is saved only when every file it names is saved: half a page offline would be a blank one. */
async function lagreSide(svar) {
  if (!svar.ok || svar.redirected || !(svar.headers.get('content-type') ?? '').startsWith('text/html')) return;
  const html = await svar.text();
  const cache = await caches.open(SKALL);
  const filer = new Set(html.match(FILER));
  // A Set grows while it is walked: the font a style sheet names is fetched too.
  for (const sti of filer) {
    let fil = await cache.match(sti, { ignoreVary: true });
    if (!fil) {
      fil = await fetch(sti);
      if (!heil(fil)) return;
      await cache.put(sti, fil.clone());
    }
    if (sti.endsWith('.css')) for (const navn of (await fil.text()).match(FILER) ?? []) filer.add(navn);
  }
  const forrige = await cache.match(ROT, { ignoreVary: true });
  const ny = forrige !== undefined && (await forrige.text()) !== html;
  await cache.put(ROT, new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
  if (!ny) return;
  // A new version of the site: the old one's files are no longer needed.
  for (const nokkel of await cache.keys()) {
    const sti = new URL(nokkel.url).pathname;
    if (sti !== ROT && !filer.has(sti)) await cache.delete(nokkel);
  }
}

/** Network first, so a new version and a fixed one arrive at once. */
async function side(hendelse) {
  const nett = fetch(hendelse.request);
  hendelse.waitUntil(nett.then((svar) => lagreSide(svar.clone())).catch(() => {}));
  // One copy for every address of the front page: day, mode and language are read from the address by the page itself.
  const lagret = await caches.open(SKALL)
    .then((c) => c.match(ROT, { ignoreSearch: true, ignoreVary: true }))
    .catch(() => undefined);
  if (!lagret) return nett;
  const sent = new Promise((ferdig) => setTimeout(ferdig, VENT_MS));
  try {
    const svar = await Promise.race([nett, sent]);
    return svar?.ok ? svar : lagret;
  } catch {
    return lagret;
  }
}

/** Files under assets/ have their content in their name, so a saved one is never out of date. */
async function asset(request) {
  const cache = await caches.open(SKALL).catch(() => null);
  const lagret = await cache?.match(request, { ignoreVary: true }).catch(() => undefined);
  if (lagret) return lagret;
  const svar = await fetch(request);
  if (cache && heil(svar)) cache.put(request, svar.clone()).catch(() => {});
  return svar;
}

/** Everything of ours, the saved data too, and then the worker itself. No reload: the page would register it again. */
async function fjern() {
  for (const navn of await caches.keys()) if (navn.startsWith(FORAN)) await caches.delete(navn);
  await self.registration.unregister();
}

self.addEventListener('install', (hendelse) => {
  self.skipWaiting();
  // The first visit loaded its files before there was a worker to see them.
  if (!FJERN) hendelse.waitUntil(fetch(ROT, { cache: 'no-cache' }).then(lagreSide).catch(() => {}));
});

if (FJERN) {
  self.addEventListener('activate', (hendelse) => hendelse.waitUntil(fjern()));
} else {
  self.addEventListener('fetch', (hendelse) => {
    const { request } = hendelse;
    const url = new URL(request.url);
    if (request.method !== 'GET' || url.origin !== self.location.origin) return;
    if (request.mode === 'navigate') {
      if (url.pathname === ROT || url.pathname === `${ROT}index.html`) hendelse.respondWith(side(hendelse));
    } else if (url.pathname.startsWith(`${ROT}assets/`)) {
      hendelse.respondWith(asset(request));
    }
  });
}
