import { defineConfig } from '@playwright/test';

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
    },
  ],
});
