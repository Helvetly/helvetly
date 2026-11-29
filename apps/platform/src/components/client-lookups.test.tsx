import { TooltipProvider } from '@helvetly/ui/components/tooltip'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import type { ReactNode } from 'react'

import { HeidiFormView } from '@/components/heidi/heidi-form'
import { CommandPalette } from '@/components/shell/command-palette'
import { SignersStep } from '@/components/signatures/signers-step'
import { ClientPicker } from '@/components/templates/fill-parts'
import { sampleClient } from '@/test/invoice-fixtures'

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn<(url: string) => void>() }),
  usePathname: () => '/products',
  useSearchParams: () => new URLSearchParams(),
}))

const server = setupServer(
  http.get('/api/v1/session', () =>
    HttpResponse.json({
      user: { id: 'u' },
      workspace: { id: 'w', timezone: 'Europe/Zurich' },
      role: 'owner',
      scopes: ['*:*'],
      csrf_token: 't',
    }),
  ),
  http.get('/api/v1/billing', () => HttpResponse.json({ data: { enabled: false } })),
  http.get('/api/v1/members', () => HttpResponse.json({ data: [] })),
  http.get('/api/v1/clients', () => HttpResponse.json({ data: [sampleClient()] })),
)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

function show(children: ReactNode) {
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TooltipProvider>{children}</TooltipProvider>
    </QueryClientProvider>,
  )
}
const fail = () =>
  HttpResponse.json({ error: { code: 'failed', message: 'Search failed.' } }, { status: 503 })

test.each(['template', 'Heidi'] as const)(
  '%s distinguishes a failed client read from zero matches and retries in place',
  async (picker) => {
    const blocked = Promise.withResolvers<Response>()
    server.use(http.get('/api/v1/clients', () => blocked.promise, { once: true }))
    if (picker === 'template') show(<ClientPicker selected={null} onPick={() => {}} />)
    else
      show(
        <HeidiFormView
          form={{
            id: 'record',
            question: 'Choose a buyer',
            fields: [{ kind: 'record', record: 'client', name: 'buyer', label: 'Buyer' }],
          }}
          disabled={false}
          onSubmit={() => {}}
        />,
      )
    await userEvent.click(
      screen.getByRole('button', { name: picker === 'template' ? /choose a client/i : 'Buyer' }),
    )
    const dialog = await screen.findByRole('dialog', {
      name: picker === 'template' ? 'Client' : 'Buyer',
    })
    expect(await within(dialog).findByRole('status')).toHaveTextContent('Searching')
    blocked.resolve(fail())
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Search failed.')
    expect(screen.queryByText(/no client matches|nothing found/i)).toBeNull()
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    expect(await screen.findByRole('option', { name: /Alpenglow/ })).toBeVisible()
  },
)

test('a signer can still enter an email when looking up client contacts fails', async () => {
  server.use(http.get('/api/v1/clients', fail))
  show(
    <SignersStep
      signers={[]}
      onSigners={() => {}}
      order="parallel"
      onOrder={() => {}}
      days={7}
      onDays={() => {}}
      tried={false}
    />,
  )
  await userEvent.type(
    screen.getByPlaceholderText(/type a name or email/i),
    'recipient@example.test',
  )
  expect(await screen.findByRole('alert')).toHaveTextContent('Search failed.')
  expect(screen.getByRole('option', { name: 'Add recipient@example.test' })).toBeVisible()
})

test('the command palette keeps local navigation when a matching remote search fails', async () => {
  server.use(http.get('/api/v1/clients', fail))
  show(<CommandPalette open onOpenChange={() => {}} />)
  await userEvent.type(screen.getByPlaceholderText(/search pages/i), 'Clients')
  expect(await screen.findByRole('alert')).toHaveTextContent('Search failed.')
  expect(screen.getByRole('option', { name: 'Clients' })).toBeVisible()
})
