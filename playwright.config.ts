import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';

// Fresh community data dir per playwright invocation (mc-46): the server's
// anonymous device quota (community-backend.md § Limits) is per persisted
// data dir, so the default persistent .data burns the 100/24h quota across
// repeated local full-suite runs and ratings-progress specs start failing
// while CI (fresh checkout) stays green.
const communityData = mkdtempSync(join(tmpdir(), 'praxis-e2e-'));

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://localhost:4173',
    // palette (180) + scene (1280) + right panel (340) fit side by side,
    // nothing overlays the canvas (Task 23)
    viewport: { width: 1800, height: 800 },
  },
  webServer: [
    {
      command: 'pnpm -F @praxis/ui run build && pnpm -F @praxis/ui exec vite preview --port 4173 --strictPort',
      url: 'http://localhost:4173',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      // community service (community-backend.md) — publishes/reads live here
      command: 'pnpm -F @praxis/server run start',
      url: 'http://localhost:4174/api/v1/items',
      reuseExistingServer: !process.env.CI,
      timeout: 60_000,
      env: { ...process.env, PRAXIS_COMMUNITY_DATA: communityData },
    },
  ],
});
