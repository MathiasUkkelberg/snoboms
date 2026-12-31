import { cpSync, createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import preact from '@preact/preset-vite';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { sjekkPublisering } from './scripts/lib/publisering.ts';

const rot = fileURLToPath(new URL('.', import.meta.url));
const datamappe = resolve(rot, process.env.SNOBOMS_DATA || 'data');
/** `npm run build:test` may hold fixtures. It goes to dist-test/, so test data can never sit in dist/. */
const testbygg = process.env.SNOBOMS_TEST === '1';

function utmappe(): string {
  const onsket = process.env.SNOBOMS_UT;
  if (!onsket) return resolve(rot, testbygg ? 'dist-test' : 'dist');
  const full = resolve(rot, onsket);
  if (!full.startsWith(resolve(rot, '.check') + sep)) throw new Error('SNOBOMS_UT must be inside .check/');
  return full;
}

/** Puts texts from nb.json into index.html, so the page reads without JavaScript. */
function tekster(): Plugin {
  return {
    name: 'snoboms-tekster',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const nb = JSON.parse(readFileSync(resolve(rot, 'web/src/i18n/nb.json'), 'utf8')) as Record<string, string>;
        return html.replace(/%t:([\w.]+)%/g, (_, nokkel: string) => {
          const tekst = nb[nokkel];
          if (tekst === undefined) throw new Error(`index.html uses unknown text key ${nokkel}`);
          const escapet = tekst.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
          return nokkel === 'sikkerhet.fast'
            ? escapet.replace('varsom.no', '<a href="https://www.varsom.no/">varsom.no</a>')
            : escapet;
        });
      },
    },
  };
}

/** Copies SNOBOMS_DATA to <out>/data/, after checking that it may be published. */
function data(): Plugin {
  let ut = '';
  return {
    name: 'snoboms-data',
    configResolved(c) {
      ut = resolve(c.root, c.build.outDir);
    },
    buildStart() {
      if (this.meta.watchMode || testbygg || process.env.VITEST) return;
      const feil = sjekkPublisering(datamappe);
      if (feil.length) this.error(`PUBLISH BLOCKED (${datamappe}):\n  ${feil.join('\n  ')}`);
    },
    writeBundle() {
      if (existsSync(datamappe)) cpSync(datamappe, resolve(ut, 'data'), { recursive: true });
    },
    configureServer(server) {
      server.middlewares.use('/snoboms/data', (req, res, next) => {
        const fil = resolve(datamappe, `.${new URL(req.url ?? '/', 'http://x').pathname}`);
        if (!fil.startsWith(datamappe + sep) || !existsSync(fil) || !statSync(fil).isFile()) return next();
        if (fil.endsWith('.json')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
        createReadStream(fil).pipe(res);
      });
    },
  };
}

export default defineConfig(({ command }) => ({
  root: resolve(rot, 'web'),
  base: '/snoboms/',
  plugins: [preact(), tekster(), data()],
  build: { outDir: command === 'build' ? utmappe() : resolve(rot, 'dist'), emptyOutDir: true },
  test: {
    root: rot,
    include: ['tests/web/**/*.test.{ts,tsx}', 'web/src/**/*.test.{ts,tsx}'],
    environment: 'node',
    allowOnly: false,
  },
}));
