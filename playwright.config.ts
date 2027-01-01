import { defineConfig, devices } from '@playwright/test';

const PORT = 5189;
const url = `http://localhost:${PORT}/snoboms/`;
const storrelser = [
  { width: 375, height: 667 },
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];
const nettlesere = [
  { navn: 'chromium', enhet: devices['Desktop Chrome'] },
  { navn: 'webkit', enhet: devices['Desktop Safari'] },
];

export default defineConfig({
  testDir: 'tests/e2e',
  forbidOnly: true,
  retries: 0,
  fullyParallel: true,
  workers: process.env.CI ? 2 : 3,
  // A shared runner is slow at times: wait longer there. No retries, so what never shows still fails. Load time has its
  // own budget gates.
  expect: { timeout: process.env.CI ? 15_000 : 5_000 },
  // With the service worker on, WebKit answers from it and page.route never sees the request, so the fixtures would be
  // passed by. frakoblet.spec.ts is the one that switches it on, against a server of its own.
  use: { baseURL: url, locale: 'nb-NO', timezoneId: 'Europe/Oslo', serviceWorkers: 'block' },
  projects: nettlesere.flatMap((n) =>
    storrelser.map((v) => ({ name: `${n.navn}-${v.width}x${v.height}`, use: { ...n.enhet, viewport: v } })),
  ),
  // Serves what would be published (dist/). Never reuses a server somebody else started.
  // --bypass-lock: Vite refuses a second preview of one project, also on another port. --strictPort keeps this one its own.
  webServer: { command: `npx vite preview --port ${PORT} --strictPort --bypass-lock`, url, reuseExistingServer: false, timeout: 60_000 },
});
