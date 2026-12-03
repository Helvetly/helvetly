import { SidebarProvider } from '@helvetly/ui/components/sidebar'
import { TooltipProvider } from '@helvetly/ui/components/tooltip'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'

import { billingFixture } from '@/components/billing/billing-fixture'
import type { Session } from '@/lib/api'

import { AppSidebar, isCurrent, onPage } from './app-sidebar'

const replace = vi.fn<(href: string) => void>()
const push = vi.fn<(href: string) => void>()
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace, push }),
  usePathname: () => '/',
}))

const session: Session = {
  user: { id: 'u1', email: 'anna@example.com', name: 'Anna', avatar_url: null },
  workspace: { id: 'w1', name: 'Muster GmbH' },
  role: 'owner',
  onboarded: true,
  csrf_token: 't',
}

let switchedTo: unknown
let created: unknown
const server = setupServer(
  http.get('/api/v1/session/workspaces', () =>
    HttpResponse.json({
      data: [
        { id: 'w1', name: 'Muster GmbH', role: 'owner', current: true, plan: 'business' },
        { id: 'w2', name: 'Other AG', role: 'member', current: false, plan: 'pro' },
        { id: 'w3', name: 'Frozen AG', role: 'admin', current: false, plan: '' },
        { id: 'w4', name: 'Unbilled AG', role: 'owner', current: false, plan: null },
      ],
    }),
  ),
  http.post('/api/v1/session/workspace', async ({ request }) => {
    switchedTo = await request.json()
    return HttpResponse.json({ csrf_token: 'n' })
  }),
  http.post('/api/v1/workspaces', async ({ request }) => {
    created = await request.json()
    return HttpResponse.json({ csrf_token: 'c' })
  }),
  http.all('*', () => new HttpResponse(null, { status: 404 })),
)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const renderSidebar = (current: Session = session) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TooltipProvider>
        <SidebarProvider keyboardShortcut={false}>
          <AppSidebar session={current} />
        </SidebarProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  )

test('choosing another workspace switches the session and goes to the dashboard', async () => {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TooltipProvider>
        <SidebarProvider>
          <AppSidebar session={session} />
        </SidebarProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  )
  await userEvent.click(screen.getByRole('button', { name: /Muster GmbH/ }))
  await userEvent.click(await screen.findByRole('menuitem', { name: /Other AG/ }))
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/'))
  expect(switchedTo).toEqual({ workspace_id: 'w2' })
})

test('the workspace menu adds a workspace and lands on its welcome', async () => {
  renderSidebar()
  await userEvent.click(screen.getByRole('button', { name: /Muster GmbH/ }))
  expect(screen.queryByRole('menuitem', { name: /Members/ })).not.toBeInTheDocument()
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Add workspace' }))
  const dialog = await screen.findByRole('dialog', { name: 'Add workspace' })
  await userEvent.click(screen.getByRole('button', { name: 'Create workspace' }))
  expect(dialog).toHaveTextContent('Give the workspace a name')
  await userEvent.type(screen.getByLabelText(/^Name/), '  Side AG ')
  await userEvent.click(screen.getByRole('button', { name: 'Create workspace' }))
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/welcome'))
  expect(created).toMatchObject({ name: 'Side AG' })
})

test('Help & feedback lives in the user menu only, and opens its dialog', async () => {
  renderSidebar()
  expect(screen.queryByRole('button', { name: 'Help & feedback' })).toBeNull()
  expect(screen.queryByRole('link', { name: 'Account settings' })).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: /Anna/ }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Help & feedback' }))
  expect(await screen.findByRole('dialog', { name: 'Help & feedback' })).toBeInTheDocument()
})

test('the user menu shows no role badge and no workspace name', async () => {
  renderSidebar()
  await userEvent.click(screen.getByRole('button', { name: /Anna/ }))
  const menu = await screen.findByRole('menu')
  expect(within(menu).queryByText('Owner')).toBeNull()
  expect(menu).not.toHaveTextContent('Muster GmbH')
  expect(within(menu).getAllByRole('separator')).toHaveLength(3)
})

test('a truncated name or email stays readable in full on hover', async () => {
  renderSidebar()
  await userEvent.click(screen.getByRole('button', { name: /Anna/ }))
  const menu = await screen.findByRole('menu')
  const names = screen.getAllByTitle(session.user.name)
  expect(names).toHaveLength(2)
  expect(names.some((name) => menu.contains(name))).toBe(true)
  expect(within(menu).getByTitle(session.user.email)).toBeInTheDocument()
})

test('a long name wraps to two lines and a long email stays on one line', async () => {
  renderSidebar({
    ...session,
    user: {
      ...session.user,
      name: 'Renata Giannini-Oberholzer von Hohenstein',
      email: 'info@deindeutschcoach.ch',
    },
  })
  await userEvent.click(screen.getByRole('button', { name: /Renata/ }))
  const menu = await screen.findByRole('menu')
  expect(within(menu).getByTitle('info@deindeutschcoach.ch')).toHaveClass('text-xs', 'truncate')
  expect(within(menu).getByTitle('Renata Giannini-Oberholzer von Hohenstein')).toHaveClass(
    'line-clamp-2',
    'break-words',
  )
})

test('the user menu lists Keyboard shortcuts with its key, and opens the dialog', async () => {
  renderSidebar()
  await userEvent.click(screen.getByRole('button', { name: /Anna/ }))
  const item = await screen.findByRole('menuitem', { name: 'Keyboard shortcuts' })
  expect(item).toHaveTextContent('?')
  expect(await screen.findByRole('menuitem', { name: 'Help & feedback' })).toHaveTextContent('H')
  await userEvent.click(item)
  expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
})

test('? opens the shortcuts dialog and H opens Help & feedback', async () => {
  renderSidebar()
  await userEvent.keyboard('?')
  expect(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })).toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await userEvent.keyboard('h')
  expect(await screen.findByRole('dialog', { name: 'Help & feedback' })).toBeInTheDocument()
})

test('⌘B / Ctrl+B toggles the sidebar and G then N goes to Notifications', async () => {
  const { container } = renderSidebar()
  const sidebar = () => container.querySelector('[data-slot="sidebar"][data-state]')
  expect(sidebar()).toHaveAttribute('data-state', 'expanded')
  await userEvent.keyboard('{Control>}b{/Control}')
  expect(sidebar()).toHaveAttribute('data-state', 'collapsed')
  await userEvent.keyboard('gn')
  expect(push).toHaveBeenCalledWith('/notifications')
})

test('the workspace switcher shows the plan, not the role, and the trial card sits above the user', async () => {
  server.use(
    http.get('/api/v1/billing', () =>
      HttpResponse.json({
        data: billingFixture({
          locked: false,
          plan: 'basic',
          status: 'trialing',
          can_manage: true,
          trial_end: new Date(Date.now() + 2.5 * 86_400_000).toISOString(),
        }),
      }),
    ),
  )
  renderSidebar()
  await waitFor(() => expect(screen.getByTestId('workspace-plan').textContent).toBe('Basic'))
  expect(screen.getByRole('region', { name: 'Plan' })).toHaveTextContent('Trial · 3 days left')
  expect(screen.getByRole('button', { name: /Anna/ })).toHaveTextContent(session.user.email)
})

test('without billing the switcher shows no plan and never the role', () => {
  renderSidebar()
  expect(screen.queryByTestId('workspace-plan')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: /Muster GmbH/ })).not.toHaveTextContent('Owner')
  expect(screen.queryByRole('region', { name: 'Plan' })).not.toBeInTheDocument()
})

const rowOf = async (name: RegExp) => within(await screen.findByRole('menuitem', { name }))

test('each workspace row shows its own plan, never a role', async () => {
  server.use(
    http.get('/api/v1/billing', () =>
      HttpResponse.json({ data: billingFixture({ enabled: true, locked: false }) }),
    ),
  )
  renderSidebar()
  await waitFor(() => expect(screen.getByTestId('workspace-plan')).toBeInTheDocument())
  await userEvent.click(screen.getByRole('button', { name: /Muster GmbH/ }))
  expect((await rowOf(/Muster GmbH/)).getByText('Business')).toBeInTheDocument()
  expect((await rowOf(/Other AG/)).getByText('Pro')).toBeInTheDocument()
  expect((await rowOf(/Frozen AG/)).getByText('Free')).toBeInTheDocument()
  const unbilled = await screen.findByRole('menuitem', { name: /Unbilled AG/ })
  expect(unbilled.textContent).toBe('UUnbilled AG') // the mark's initial and the name, no plan line
  const menu = await screen.findByRole('menu')
  for (const role of ['Owner', 'Admin', 'Member']) expect(menu).not.toHaveTextContent(role)
})

test('with billing off, rows show no plan even when the list carries one', async () => {
  server.use(
    http.get('/api/v1/billing', () =>
      HttpResponse.json({ data: billingFixture({ enabled: false }) }),
    ),
  )
  renderSidebar()
  await userEvent.click(screen.getByRole('button', { name: /Muster GmbH/ }))
  const menu = await screen.findByRole('menu')
  await screen.findByRole('menuitem', { name: /Other AG/ })
  for (const text of ['Business', 'Pro', 'No plan'])
    expect(within(menu).queryByText(new RegExp(text))).not.toBeInTheDocument()
})

test('the page already open is marked current and is not a link; other pages are', () => {
  renderSidebar()
  expect(screen.queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument()
  expect(screen.getByText('Dashboard').closest('[aria-current="page"]')).not.toBeNull()
  expect(screen.getByRole('link', { name: 'Documents' })).toBeInTheDocument()
})

test.each([
  ['/invoices', '/invoices', true],
  ['/invoices/', '/invoices', true],
  ['/invoices/abc', '/invoices', false],
  ['/', '/', true],
  ['/clients', '/', false],
])('onPage(%s, %s) is %s', (pathname, href, expected) => {
  expect(onPage(pathname, href)).toBe(expected)
})

test.each([
  ['/', '/', undefined, true],
  ['/clients', '/', undefined, false],
  ['/books/ledger', '/books', undefined, true],
  // The dashboard's Statistics tab keeps Dashboard current.
  ['/statistics', '/', ['/', '/statistics'], true],
  ['/statistics/', '/', ['/', '/statistics'], true],
  ['/clients', '/', ['/', '/statistics'], false],
])('isCurrent(%s, %s, %j) is %s', (pathname, href, pages, expected) => {
  expect(isCurrent(pathname, href, pages)).toBe(expected)
})

test('Statistics is not a sidebar item of its own: it is the Dashboard’s tab', () => {
  renderSidebar()
  expect(screen.queryByText('Statistics')).not.toBeInTheDocument()
})
