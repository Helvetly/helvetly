import { TooltipProvider } from '@helvetly/ui/components/tooltip'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'

import { portalKeys } from '@/lib/portal'
import {
  portalDocuments,
  portalEngagementHistory,
  portalEngagements,
  portalHandlers,
  portalSession,
} from '@/mocks/portal'

import { PortalDocuments } from './portal-documents'
import { PortalEngagements } from './portal-engagements'
import { PortalShell } from './portal-shell'

let pathname = '/'
const replace = vi.fn<(to: string) => void>()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push: vi.fn<() => void>() }),
  usePathname: () => pathname,
}))

const server = setupServer(...portalHandlers)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  pathname = '/'
  window.history.replaceState(null, '', '/')
  server.resetHandlers()
  replace.mockClear()
})
afterAll(() => server.close())

const show = (page = <p>Page</p>, client = new QueryClient()) =>
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <PortalShell>{page}</PortalShell>
      </TooltipProvider>
    </QueryClientProvider>,
  )

test('without a session it goes to the portal sign-in', async () => {
  server.use(
    http.get('/api/v1/public/portal/session', () =>
      HttpResponse.json({ error: { code: 'unauthenticated', message: 'x' } }, { status: 401 }),
    ),
  )
  show()
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/login'))
})

test('names the supplier once in the header, and the account button the login with its address', async () => {
  show()
  const header = (await screen.findByRole('navigation', { name: 'Portal' })).closest('header')
  expect(header?.textContent?.split(portalSession.workspace.name)).toHaveLength(2)
  const account = screen.getByRole('button', { name: /^Account menu/ })
  // The name and, as its muted second line, the address it signed in with (shown from lg up).
  expect(account.textContent).toContain(portalSession.client.name)
  expect(account.textContent).toContain(portalSession.email)
})

const openAccountMenu = async () => {
  const trigger = await screen.findByRole('button', { name: /^Account menu/ })
  fireEvent.keyDown(trigger, { key: 'Enter' })
  return screen.findByRole('menu')
}

test('shows the nav with the current page marked, and Profile in the account menu', async () => {
  show()
  expect(await screen.findByText('Page')).toBeTruthy()
  for (const name of ['Overview', 'Invoices', 'Engagements', 'Documents'])
    expect(screen.getByRole('link', { name })).toBeTruthy()
  expect(screen.getByRole('link', { name: 'Overview' }).getAttribute('aria-current')).toBe('page')
  expect(screen.getByRole('link', { name: 'Invoices' }).getAttribute('aria-current')).toBeNull()
  const menu = await openAccountMenu()
  expect(within(menu).getByText(portalSession.email)).toBeTruthy()
  expect(within(menu).getByRole('menuitem', { name: 'Profile' }).getAttribute('href')).toBe(
    '/profile',
  )
  expect(within(menu).getByRole('menuitem', { name: 'Sign out' })).toBeTruthy()
  expect(within(menu).queryByText('Switch client')).toBeNull()
  expect(within(menu).getByRole('group', { name: 'Theme' })).toBeTruthy()
})

test('offers the clients to switch to in the account menu, with a foreign workspace named', async () => {
  server.use(
    http.get('/api/v1/public/portal/session', () =>
      HttpResponse.json({
        ...portalSession,
        clients: [
          ...portalSession.clients,
          { id: 'cli_2', name: 'Other AG', workspace_name: 'Muster GmbH' },
          { id: 'cli_3', name: 'Third AG', workspace_name: 'Beispiel AG' },
        ],
      }),
    ),
  )
  show()
  const menu = await openAccountMenu()
  const theme = within(menu).getByRole('group', { name: 'Theme' })
  const radios = within(menu)
    .getAllByRole('menuitemradio')
    .filter((radio) => !theme.contains(radio))
  expect(radios.map((r) => r.textContent)).toEqual(['Keller AG', 'Other AG', 'Third AGBeispiel AG'])
  expect(radios[0]?.getAttribute('aria-checked')).toBe('true')
})

test('switching client clears the cache and goes to the overview', async () => {
  server.use(
    http.get('/api/v1/public/portal/session', () =>
      HttpResponse.json({
        ...portalSession,
        clients: [
          ...portalSession.clients,
          { id: 'cli_2', name: 'Other AG', workspace_name: 'Muster GmbH' },
        ],
      }),
    ),
  )
  show()
  const menu = await openAccountMenu()
  fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Other AG' }))
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/'))
})

test('after switching client on the overview, the shell shows the new client', async () => {
  let current = portalSession.client
  const other = { id: 'cli_2', name: 'Other AG', workspace_name: 'Muster GmbH' }
  server.use(
    http.get('/api/v1/public/portal/session', () =>
      HttpResponse.json({
        ...portalSession,
        client: current,
        clients: [...portalSession.clients, other],
      }),
    ),
    http.post('/api/v1/public/portal/session/client', () => {
      current = { id: other.id, name: other.name }
      return HttpResponse.json({ csrf_token: 'new' })
    }),
  )
  show()
  const menu = await openAccountMenu()
  fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Other AG' }))
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/'))
  // usePathname stays '/', so nothing re-renders the shell unless the cache tells it to.
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Account menu/ }).textContent).toContain('Other AG'),
  )
})

test('switching clients leaves an open engagement before refreshing the portal queries', async () => {
  const other = { id: 'cli_2', name: 'Other AG', workspace_name: 'Muster GmbH' }
  let switched = false
  const historyRequests: string[] = []
  server.use(
    http.get('/api/v1/public/portal/session', () =>
      HttpResponse.json({
        ...portalSession,
        client: switched ? other : portalSession.client,
        clients: [portalSession.client, other],
      }),
    ),
    http.post('/api/v1/public/portal/session/client', () => {
      switched = true
      return HttpResponse.json({ csrf_token: 'new' }, { status: 201 })
    }),
    http.get('/api/v1/public/portal/engagements/:id/entries', () => {
      historyRequests.push(switched ? other.id : portalSession.client.id)
      return HttpResponse.json({ data: portalEngagementHistory })
    }),
  )
  show(<PortalEngagements />)
  fireEvent.click((await screen.findAllByRole('button', { name: /^Show activity/ }))[0]!)
  // Each card reads its history for the activity count; every read is the first client's.
  await waitFor(() => expect(historyRequests).toContain(portalSession.client.id))
  const menu = await openAccountMenu()
  fireEvent.click(within(menu).getByRole('menuitemradio', { name: 'Other AG' }))
  await waitFor(() =>
    expect(screen.getByRole('button', { name: /^Account menu/ })).toHaveTextContent(other.name),
  )
  expect(replace).toHaveBeenCalledWith('/')
  expect(historyRequests).not.toContain(other.id)
})

test('the header shows its shadow only while the page is scrolled', async () => {
  show()
  const header = (await screen.findByRole('navigation', { name: 'Portal' })).closest('header')
  expect(header?.hasAttribute('data-scrolled')).toBe(false)
  window.scrollY = 120
  fireEvent.scroll(window)
  expect(header?.hasAttribute('data-scrolled')).toBe(true)
  window.scrollY = 0
  fireEvent.scroll(window)
  expect(header?.hasAttribute('data-scrolled')).toBe(false)
})

test('a company-mode participant sees shared documents without attempting signatures or booking', async () => {
  const denied = vi.fn<() => Response>(() => HttpResponse.json({}, { status: 404 }))
  server.use(
    http.get('/api/v1/public/portal/session', () =>
      HttpResponse.json({
        ...portalSession,
        participant: { id: 'p1', name: 'Pat', documents: false },
      }),
    ),
    http.get('/api/v1/public/portal/signatures', denied),
    http.get('/api/v1/public/portal/scheduling/booking', denied),
  )
  show(<PortalDocuments />)
  expect(await screen.findByText('Contract.pdf')).toBeVisible()
  expect(screen.queryByText(/couldn’t be loaded/)).toBeNull()
  expect(denied).not.toHaveBeenCalled()
})

test('sharing fewer than seven documents leaves the remaining files visible when search disappears', async () => {
  const client = new QueryClient()
  const many = Array.from({ length: 7 }, (_, i) => ({
    ...portalDocuments[0]!,
    id: String(i),
    name: 'File ' + i,
  }))
  server.use(http.get('/api/v1/public/portal/documents', () => HttpResponse.json({ data: many })))
  show(<PortalDocuments />, client)
  fireEvent.change(await screen.findByRole('searchbox'), { target: { value: 'File 6' } })
  expect(screen.queryByText('File 0')).toBeNull()
  act(() => {
    client.setQueryData(portalKeys.documents, many.slice(0, 6))
  })
  expect(await screen.findByText('File 0')).toBeVisible()
  expect(screen.queryByRole('searchbox')).toBeNull()
})

test('the history stays readable if the selected period loses its last entry', async () => {
  const client = new QueryClient()
  window.history.replaceState(null, '', '/engagements#%')
  show(<PortalEngagements />, client)
  fireEvent.click((await screen.findAllByRole('button', { name: /^Show activity/ }))[0]!)
  fireEvent.click(await screen.findByRole('button', { name: 'Earlier period' }))
  expect(await screen.findByText('Onboarding of two new staff')).toBeVisible()
  act(() => {
    client.setQueryData(
      portalKeys.engagementHistory(portalEngagements[0]!.id),
      portalEngagementHistory.slice(0, 1),
    )
  })
  expect(await screen.findByText('Server updates and backup check')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Earlier period' })).toBeNull()
})

test.each(['/engagements', '/invoices', '/profile', '/book'])(
  'a direct participant visit to %s never mounts the restricted view',
  async (route) => {
    pathname = route
    server.use(
      http.get('/api/v1/public/portal/session', () =>
        HttpResponse.json({
          ...portalSession,
          participant: { id: 'p1', name: 'Pat', documents: false },
        }),
      ),
    )
    show()
    expect(
      await screen.findByRole('heading', { name: 'This portal address doesn’t exist' }),
    ).toBeVisible()
    expect(screen.queryByText('Page')).toBeNull()
  },
)

describe('the login’s saved portal language', () => {
  const assign = vi.fn<Location['assign']>()
  const visit = (search: string, session: Partial<typeof portalSession>) => {
    vi.stubGlobal('location', { ...window.location, pathname: '/', search, hash: '', assign })
    server.use(
      http.get('/api/v1/public/portal/session', () =>
        HttpResponse.json({ ...portalSession, ...session }),
      ),
    )
    show()
  }
  afterEach(() => {
    vi.unstubAllGlobals()
    assign.mockClear()
  })

  test('switches to it after sign-in', async () => {
    visit('', { language: 'de' })
    await waitFor(() => expect(assign).toHaveBeenCalledWith(expect.stringContaining('de')))
  })

  test.each([
    ['a link names a language', '?lang=fr', { language: 'de' }],
    ['it is the current one', '', { language: 'en' }],
    ['none is saved', '', { language: '' }],
    ['a member previews', '', { language: 'de', preview: { started_by: 'Mia' } }],
  ])('stays when %s', async (_, search, session) => {
    visit(search, session)
    expect(await screen.findByText('Page')).toBeTruthy()
    expect(assign).not.toHaveBeenCalled()
  })
})
