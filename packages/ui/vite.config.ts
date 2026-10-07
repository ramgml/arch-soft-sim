import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  worker: { format: 'es' },
  build: { target: 'es2022' },
  resolve: {
    alias: {
      // docs-yaml.ts (node-only) is unreachable in the browser; see schema-browser.ts
      '@praxis/schema': fileURLToPath(new URL('./src/schema-browser.ts', import.meta.url)),
    },
  },
  test: {
    // slow boxes run the suite under heavy parallel load — content-tree-heavy
    // tests take seconds of wall clock there and the vitest default (5s)
    // flakes. 60s is the engine/server heavy-test convention: a real hang is
    // still caught.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
