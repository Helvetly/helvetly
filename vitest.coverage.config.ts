import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'
import { BaseSequencer, type TestSpecification } from 'vitest/node'

import { balancedShards } from './scripts/test-shards.mjs'

// Median seconds for the slowest platform suites in the November PR sample. New files use their suite's typical cost.
const slow = new Map(
  Object.entries({
    'pages/quotes.stories.tsx': 156,
    'pages/documents.stories.tsx': 133,
    'pages/engagements.stories.tsx': 84,
    'pages/employees.stories.tsx': 66,
    'pages/invoices.stories.tsx': 60,
    'pages/approvals.stories.tsx': 54,
    'pages/clients.stories.tsx': 47,
    'components/onboarding/onboarding.test.tsx': 41,
    'pages/scheduling.stories.tsx': 39,
    'books-settings.stories.tsx': 38,
    'domain-screens.stories.tsx': 36,
  }),
)
function seconds(file: string) {
  const path = file
    .split('/apps/platform/src/')
    .at(1)
    ?.replace(/^stories\//, '')
  return (path && slow.get(path)) || (file.includes('.stories.') ? 9 : 2)
}
class CoverageSequencer extends BaseSequencer {
  override async shard(files: TestSpecification[]) {
    const shard = this.ctx.config.shard
    if (!shard) return files
    const selected = new Set(
      balancedShards(
        files.map((file) => file.moduleId),
        shard.count,
        seconds,
      )[shard.index - 1],
    )
    return files.filter((file) => selected.has(file.moduleId))
  }
}

export default defineConfig({
  test: {
    sequence: { sequencer: CoverageSequencer },
    projects: [
      'packages/i18n/vitest.config.ts',
      'apps/platform/vitest.config.ts',
      'apps/platform/vitest.storybook.config.ts',
      {
        extends: './apps/portal/vitest.config.ts',
        root: fileURLToPath(new URL('apps/portal', import.meta.url)),
        test: { name: 'portal-unit' },
      },
      'apps/portal/vitest.storybook.config.ts',
      {
        extends: './packages/ui/vitest.config.ts',
        root: fileURLToPath(new URL('packages/ui', import.meta.url)),
        test: { name: 'ui-unit' },
      },
      {
        extends: './packages/vitest-config/src/index.ts',
        root: fileURLToPath(new URL('packages/vitest-config', import.meta.url)),
        test: { name: 'vitest-config-unit' },
      },
      {
        extends: './apps/web/vitest.config.ts',
        root: fileURLToPath(new URL('apps/web', import.meta.url)),
        test: { name: 'web-unit' },
      },
    ],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'json-summary', 'html'],
      reportsDirectory: './coverage',
      include: [
        'apps/platform/src/**/*.{ts,tsx}',
        'apps/portal/src/**/*.{ts,tsx}',
        'packages/ui/src/**/*.{ts,tsx}',
        'packages/i18n/src/**/*.ts',
        'apps/web/src/**/*.{ts,tsx}',
      ],
      exclude: [
        '**/*.test.*',
        '**/*.stories.*',
        '**/stories/**',
        '**/mocks/**',
        '**/test/**',
        '**/*.d.ts',
      ],
    },
  },
})
