import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { storybookTest } from '@storybook/addon-vitest/vitest-plugin'
import { playwright } from '@vitest/browser-playwright'
import { defineConfig } from 'vitest/config'

const directory = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  resolve: {
    alias: { '@': resolve(directory, 'src') },
    dedupe: ['vitest', '@vitest/runner', '@vitest/expect', '@vitest/spy', '@vitest/utils'],
  },
  optimizeDeps: {
    include: [
      'msw',
      'msw/browser',
      'recharts',
      '@helvetly/ui > react-day-picker',
      'react-markdown',
      'remark-gfm',
    ],
  },
  plugins: [storybookTest({ configDir: resolve(directory, '.storybook') })],
  test: {
    name: 'storybook',
    // Keep browser and service-worker resources bounded as the screen suite grows.
    fileParallelism: false,
    maxWorkers: 1,
    browser: {
      enabled: true,
      headless: true,
      provider: playwright({
        launchOptions: { channel: 'chromium' },
        // A language without a region: numbers and dates keep the app's default format, not the browser's region.
        // Zurich's time zone, as in the visual suite, whatever the machine's (UTC on CI): see story-clock.ts.
        contextOptions: { locale: 'en', timezoneId: 'Europe/Zurich' },
      }),
      instances: [{ browser: 'chromium' }],
    },
    testTimeout: 20000,
  },
})
