import { pageOf } from './heidi-provider'

test.each([
  ['/', 'dashboard'],
  ['/clients', 'clients'],
  ['/products', 'products'],
  ['/settings/billing', 'billing'],
  ['/settings/billing/plans', 'billing'],
  ['/settings/documents', 'settings'],
  ['/books/ledger', 'books'],
  ['/scheduling', 'scheduling'],
  ['/quotes', 'quotes'],
  ['/nowhere', 'dashboard'],
])('%s asks Heidi from %s', (path, page) => {
  expect(pageOf(path).page).toBe(page)
})
