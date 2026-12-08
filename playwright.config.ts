import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: 'tests/e2e',
  reporter: 'list',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: 'https://localhost:4173/ps1-ar/',
    ignoreHTTPSErrors: true,
    trace: 'off',
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        '--use-gl=angle',
        '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader',
      ],
    },
  },
  webServer: {
    command: 'npm run build && npm run preview -- --strictPort',
    url: 'https://localhost:4173/ps1-ar/',
    ignoreHTTPSErrors: true,
    reuseExistingServer: false, // always serve a fresh build
    timeout: 120_000,
  },
});
