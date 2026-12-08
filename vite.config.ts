import { defineConfig } from 'vite';
import basicSsl from '@vitejs/plugin-basic-ssl';

export default defineConfig(({ command, isPreview }) => ({
  base: command === 'build' || isPreview ? '/ps1-ar/' : '/',
  plugins: [basicSsl()],
  server: { host: true, https: {} },
  preview: { host: true, port: 4173 },
  test: { include: ['src/**/*.test.ts'], environment: 'node' },
}));
