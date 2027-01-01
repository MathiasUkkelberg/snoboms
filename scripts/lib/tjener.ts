// A small static server for dist/ that compresses like GitHub Pages. The data files come from the caller, so fixtures
// never have to be built into dist/. Used by the budget test, the screenshots and to try check:live locally.
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';

const TYPER: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.ico': 'image/x-icon', '.webp': 'image/webp', '.bin': 'application/octet-stream',
};
const PAKKES = ['.html', '.js', '.mjs', '.css', '.json', '.svg'];

export interface Tjener { url: string; sendt: { sti: string; byte: number }[]; lukk: () => Promise<void> }

/** `data`: file name under data/ → content (bytes are sent as they are). With null, data/ is read from dist/ like everything else. */
export async function tjener(dist: string, data: Record<string, unknown> | null): Promise<Tjener> {
  const rot = resolve(dist);
  const sendt: Tjener['sendt'] = [];
  const s: Server = createServer((req, res) => {
    const sti = new URL(req.url ?? '/', 'http://x').pathname;
    const svar = (status: number, type: string, innhold: Buffer, pakk: boolean) => {
      const kropp = pakk ? gzipSync(innhold) : innhold;
      res.writeHead(status, { 'Content-Type': type, 'Content-Length': kropp.length, ...(pakk ? { 'Content-Encoding': 'gzip' } : {}) });
      sendt.push({ sti, byte: kropp.length });
      res.end(kropp);
    };
    if (!sti.startsWith('/snoboms/')) return svar(404, 'text/plain', Buffer.from('not here'), false);
    const navn = sti.slice('/snoboms/'.length) || 'index.html';
    if (data && navn.startsWith('data/')) {
      const innhold = data[navn.slice('data/'.length)];
      if (innhold === undefined) return svar(404, 'text/plain', Buffer.from('no such file'), false);
      if (innhold instanceof Uint8Array) return svar(200, TYPER['.bin']!, Buffer.from(innhold), false);
      return svar(200, TYPER['.json']!, Buffer.from(JSON.stringify(innhold)), true);
    }
    const fil = resolve(rot, navn);
    if (!fil.startsWith(rot + sep) || !existsSync(fil) || !statSync(fil).isFile()) return svar(404, 'text/plain', Buffer.from('no such file'), false);
    const type = TYPER[extname(fil)];
    if (!type) { createReadStream(fil).pipe(res); return; }
    svar(200, type, readFileSync(fil), PAKKES.includes(extname(fil)));
  });
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const adresse = s.address();
  if (adresse === null || typeof adresse === 'string') throw new Error('no port');
  return {
    url: `http://127.0.0.1:${adresse.port}/snoboms/`,
    sendt,
    lukk: () => new Promise((ok) => { s.closeAllConnections(); s.close(() => ok()); }),
  };
}
