// Heidi's client actions: what her answer's button does in this browser, without an API write. The pages she may open
// and the query keys each reads equal the API's apps/api/internal/heidi/ui_actions.json (heidi-ui.test.ts).

export const HEIDI_PAGES: Readonly<Record<string, readonly string[]>> = {
  '/': [],
  '/invoices': [
    'q',
    'status',
    'kind',
    'client',
    'from',
    'to',
    'min',
    'max',
    'sort',
    'id',
    'compose',
    'import',
  ],
  '/invoices/new': ['client'],
  '/quotes': ['q', 'status', 'client', 'from', 'to', 'min', 'max', 'sort', 'id', 'new', 'import'],
  '/clients': ['q', 'status', 'type', 'city', 'sort', 'id', 'new', 'import'],
  '/engagements': ['q', 'sort', 'id', 'new', 'import'],
  '/expenses': [
    'q',
    'category',
    'from',
    'to',
    'min',
    'max',
    'receipt',
    'view',
    'sort',
    'id',
    'new',
    'import',
  ],
  '/products': ['q', 'status', 'type', 'sort', 'id', 'new', 'import'],
  '/documents': [
    'q',
    'view',
    'folder',
    'group',
    'client',
    'kind',
    'type',
    'from',
    'to',
    'year',
    'sort',
    'file',
  ],
  '/scheduling': ['view', 'date', 'session'],
  '/books': [],
  '/books/vat-return': [],
  '/books/ledger': [],
  '/statistics': [],
  '/members': ['q', 'role', 'view'],
  '/employees': ['q', 'status', 'department', 'id', 'new'],
  '/employees/payroll': ['month'],
  '/notifications': [],
  '/developers': [],
  '/account': [],
  '/settings/workspace': [],
  '/settings/company': [],
  '/settings/emails': [],
  '/settings/notifications': [],
  '/settings/documents': [],
  '/settings/approvals': [],
  '/settings/employment': [],
  '/settings/scheduling': [],
  '/settings/billing': [],
  '/settings/billing/plans': [],
  '/settings/audit-log': [],
}

export const HEIDI_THEMES = ['light', 'dark', 'system'] as const
export type HeidiTheme = (typeof HEIDI_THEMES)[number]

export const isHeidiTheme = (value: unknown): value is HeidiTheme =>
  HEIDI_THEMES.some((theme) => theme === value)

/** The in-app address an open_page action may go to, or null: a known page, only its own query keys, no other origin. */
export function heidiHref(href: string): string | null {
  if (!href.startsWith('/') || href.startsWith('//')) return null
  const url = new URL(href, 'http://local')
  const keys = HEIDI_PAGES[url.pathname]
  if (url.origin !== 'http://local' || url.hash || !keys) return null
  if ([...url.searchParams.keys()].some((key) => !keys.includes(key))) return null
  return url.pathname + url.search
}
