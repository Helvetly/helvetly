import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { HEIDI_PAGES, HEIDI_THEMES, heidiHref } from './heidi-ui'

type Catalog = { themes: string[]; pages: Record<string, { params: string[] }> }

test('the pages and keys equal the API allowlist', () => {
  const path = resolve(import.meta.dirname, '../../../api/internal/heidi/ui_actions.json')
  const catalog: Catalog = JSON.parse(readFileSync(path, 'utf8'))
  expect(
    Object.fromEntries(Object.entries(HEIDI_PAGES).map(([p, keys]) => [p, [...keys]])),
  ).toEqual(Object.fromEntries(Object.entries(catalog.pages).map(([p, page]) => [p, page.params])))
  expect([...HEIDI_THEMES]).toEqual(catalog.themes)
})

test.each([
  ['/invoices?status=overdue&kind=invoice', '/invoices?status=overdue&kind=invoice'],
  ['/clients?id=cli_1', '/clients?id=cli_1'],
  ['/invoices/new', '/invoices/new'],
  ['/', '/'],
  ['/invoices?next=https://evil.test', null],
  ['//evil.test/invoices', null],
  ['https://evil.test/invoices', null],
  ['javascript:alert(1)', null],
  ['/admin', null],
  ['/invoices#x', null],
])('heidiHref(%s)', (href, want) => {
  expect(heidiHref(href)).toBe(want)
})
