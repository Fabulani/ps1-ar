// Re-takes the face screenshots in docs/assets/screens/ (face-128.png, face-256.png, face-off.png) from a production build.
// Usage: npm run build && npm run screens   (needs the Chromium that Playwright already has installed)
//
// The face is the looped fixture tests/fixtures/face.y4m played by Chromium's fake camera, tracked on the CPU delegate
// (same flags as tests/e2e/face.spec.ts). Phone-like viewport at deviceScaleFactor 2; the control panel is hidden.
import path from 'node:path';
import { fileURLToPath, URL } from 'node:url';
import { chromium } from '@playwright/test';
import { preview } from 'vite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs/assets/screens');
const FIXTURE = path.join(ROOT, 'tests/fixtures/face.y4m');

const SHOTS = [
  { name: 'face-128', face: { atlasSize: 128 } },
  { name: 'face-256', face: { atlasSize: 256 } },
  { name: 'face-off', face: { showMesh: false } },
];

const server = await preview({ root: ROOT, preview: { port: 4192, strictPort: true, open: false } });
const url = new URL('/ps1-ar/', server.resolvedUrls?.local[0] ?? 'https://localhost:4192/').href;
const browser = await chromium.launch({
  args: [
    '--use-fake-ui-for-media-stream',
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${FIXTURE}`,
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
  ],
});
try {
  for (const shot of SHOTS) {
    const context = await browser.newContext({ viewport: { width: 390, height: 540 }, deviceScaleFactor: 2, ignoreHTTPSErrors: true });
    const page = await context.newPage();
    await page.goto(`${url}?delegate=cpu`);
    await page.waitForFunction(() => globalThis.__ps1?.face?.visible === true || !!globalThis.__ps1?.face?.error, undefined, { timeout: 90_000 });
    if (await page.evaluate(() => globalThis.__ps1.face.error)) throw new Error('face tracking failed to start');
    await page.evaluate((o) => globalThis.__ps1.face.set(o), shot.face);
    const bakes = await page.evaluate(() => globalThis.__ps1.face.bakes);
    await page.waitForFunction((n) => globalThis.__ps1.face.bakes > n + 1, bakes, { timeout: 30_000 });
    await page.addStyleTag({ content: '.lil-gui { display: none !important }' });
    await page.screenshot({ path: path.join(OUT, `${shot.name}.png`) });
    console.log(`wrote docs/assets/screens/${shot.name}.png`);
    await context.close();
  }
} finally {
  await browser.close();
  await server.close();
}
