import { fileURLToPath } from 'node:url'

import { defineConfig, devices } from '@playwright/test'

// e2e/scripts/e2e-server.mjs; HELVETLY_E2E_PORT_OFFSET moves them all, so two checkouts can run side by side.
const offset = Number(process.env.HELVETLY_E2E_PORT_OFFSET ?? 0)
const port = String(8008 + offset)
const portalPort = String(8009 + offset)
const gracefulShutdown = { signal: 'SIGTERM', timeout: 15_000 } as const
// Like the platform's (scripts/e2e-server.mjs), the portal's dev server keeps idle connections open past every test.
const keepAlive = `--require=${fileURLToPath(new URL('scripts/keep-alive.cjs', import.meta.url))}`

export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://localhost:${port}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    serviceWorkers: 'block',
    // A language without a region: numbers and dates keep the app's default format (de-CH), not the browser's region.
    locale: 'en',
    // The browser's day is Zurich's, as the sign-in's time zone and `today()` (tests/fixtures.ts), not the runner's UTC.
    timezoneId: 'Europe/Zurich',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'node scripts/e2e-server.mjs',
      url: `http://localhost:${port}/api/v1/auth/config`,
      timeout: 180_000,
      reuseExistingServer: false,
      gracefulShutdown,
    },
    {
      command: `pnpm exec next dev --port ${portalPort}`,
      cwd: '../apps/portal',
      env: {
        API_URL: `http://127.0.0.1:${3338 + offset}`,
        HELVETLY_E2E_NEXT_DIST: 'true',
        NEXT_TELEMETRY_DISABLED: '1',
        NODE_OPTIONS: keepAlive,
      },
      url: `http://localhost:${portalPort}/robots.txt`,
      reuseExistingServer: false,
      gracefulShutdown,
    },
  ],
})
