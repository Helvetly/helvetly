import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { SETTINGS_PAGES } from '@/components/settings/settings-tabs'
import { CREATE_ACTIONS, NAV } from '@/components/shell/nav'
import { SHORTCUTS } from '@/lib/shortcuts'

// Heidi's inventory (apps/api/internal/heidi/coverage.json) names every entry point of the app's menus: a new menu
// item, create action, shortcut or settings tab fails here until the inventory says how Heidi covers it.
type Coverage = { capabilities: { guide?: string; status: string; ui?: string[] }[] }

const path = resolve(import.meta.dirname, '../../../api/internal/heidi/coverage.json')
const coverage: Coverage = JSON.parse(readFileSync(path, 'utf8'))
const listed = new Set(coverage.capabilities.flatMap((capability) => capability.ui ?? []))

const entryPoints = [
  ...NAV.flatMap((group) => group.items).map((item) =>
    item.heidi ? 'nav:heidi' : `nav:${item.href ?? item.label}`,
  ),
  ...CREATE_ACTIONS.map((action) => `create:${action.need}`),
  ...Object.keys(SHORTCUTS).map((id) => `shortcut:${id}`),
  ...SETTINGS_PAGES.map((page) => `settings:${page.href}`),
]

test.each(entryPoints)('%s is in Heidi’s inventory', (entry) => {
  expect(listed).toContain(entry)
})

test('the inventory lists no entry point the app no longer has', () => {
  expect([...listed].filter((entry) => !entryPoints.includes(entry))).toEqual([])
})
