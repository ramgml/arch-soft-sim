import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      // engine packages import the schema package by name (@praxis/schema)
      '@praxis/schema': path.resolve(import.meta.dirname, 'src/index.ts'),
    },
  },
  test: {
    include: ['tests/**/*.test.ts', 'packages/engine/test/**/*.test.ts'],
    globals: false,
  },
});
