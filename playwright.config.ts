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
    // Layout contract (Task 23): palette (180) + scene + right panel (340) fit
    // side by side and nothing overlays the canvas — the canvas column is
    // exactly window width − 520 (styles.css .workspace). 2440×800 gives the
    // scene 1920×800: wider and taller than every authored scenario's block
    // bbox (≤ 1880×768 — anti-corruption-layer reaches x 1880, bounded-contexts
    // y 768), so the fit-on-open camera (task 76) resolves to the IDENTITY
    // camera here and coordinate-based clicks (screen px == world px) keep
    // working without a reset preamble (e2e/canvas-fit.spec.ts pins this).
    // On narrower viewports the camera fits the scene instead — the same spec
    // covers 1280×800. canvas-view.spec.ts pins the canonical 1800×800 layout
    // (scene column exactly the 1280px world) its coordinate math is written
    // against.
    viewport: { width: 2440, height: 800 },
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
