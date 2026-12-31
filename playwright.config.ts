import { defineConfig } from '@playwright/test';

// The stack keeps its data in memory and the tests build on each other, so they run in order in one worker.
export default defineConfig({
  testDir: 'e2e',
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 20_000 },
  forbidOnly: !!process.env.CI,
  use: { baseURL: 'http://localhost:3000', actionTimeout: 8_000, trace: 'retain-on-failure', ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}) },
  webServer: { command: 'pnpm --filter @patch/web build && pnpm dev:stack', url: 'http://localhost:3000/api/status', timeout: 180_000, reuseExistingServer: !process.env.CI, env: { WEB_MODE: 'start' }, gracefulShutdown: { signal: 'SIGTERM', timeout: 15_000 } },
});
