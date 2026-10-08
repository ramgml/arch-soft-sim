import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // slow boxes run the suite under heavy parallel load — content-tree-heavy
    // tests (round-trip dump/load over the real content/) take seconds of
    // wall clock there and the vitest default (5s) flakes. 60s is the
    // heavy-test convention (see packages/ui/vite.config.ts): a real hang is
    // still caught.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
