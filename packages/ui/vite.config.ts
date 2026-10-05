import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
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
});
