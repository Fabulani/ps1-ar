import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' || isPreview ? '/ps1-ar/' : '/',
  plugins: [basicSsl()],
  server: { host: true, https: {} },
  preview: { host: true, port: 4173 },
  build: {
    rollupOptions: {
      // Extra page: tracking debug harness (also used by tests/e2e/tracking.spec.ts).
      input: { main: 'index.html', trackingDebug: 'debug/tracking.html' },
    },
  },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
}));
