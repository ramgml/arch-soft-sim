import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // slow boxes run the suite under heavy parallel load — the API tests
    // boot a real HTTP server and round-trip fetches, so they take seconds of
    // wall clock there and the vitest default (5s) flakes. 60s is the
    // heavy-test convention (see packages/ui/vite.config.ts): a real hang is
    // still caught.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
