import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

// Isolated config for the face-tracking e2e (tests/e2e/tracking.spec.ts): own port and own build output, so it can
// run next to `npm run test:e2e` (which also picks the spec up through playwright.config.ts) without the two
// fighting over port 4173 or dist/. The spec sets the fake-video-file camera flags itself.
// TODO: fold into playwright.config.ts (a `tracking` project) once that file is free to edit.
const PORT = 4174;
const OUT = 'node_modules/.tmp/tracking-dist';
const URL = `https://localhost:${PORT}/ps1-ar/`;

export default defineConfig({
  testDir: '.',
  testMatch: 'tracking.spec.ts',
  outputDir: 'node_modules/.tmp/tracking-results',
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: URL,
    ignoreHTTPSErrors: true,
    trace: 'off',
  },
  webServer: {
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..'),
    command: `npm run assets && npx tsc --noEmit && npx vite build --outDir ${OUT} && npx vite preview --outDir ${OUT} --port ${PORT} --strictPort --bypass-lock`,
    url: URL,
    ignoreHTTPSErrors: true,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
