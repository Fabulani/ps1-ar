import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  // public/mediapipe holds fetched third-party binaries/loaders (see scripts/fetch-mediapipe-assets.mjs).
  { ignores: ['dist', 'node_modules', 'test-results', 'playwright-report', 'public/mediapipe'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    // Node scripts (run with Node 22: fetch is global).
    files: ['scripts/**/*.mjs'],
    languageOptions: {
      globals: { process: 'readonly', console: 'readonly', fetch: 'readonly', Buffer: 'readonly', setTimeout: 'readonly' },
    },
  },
);
