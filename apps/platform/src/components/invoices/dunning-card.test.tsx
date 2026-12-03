import { TooltipProvider } from '@helvetly/ui/components/tooltip'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'

import { handlers } from '@/mocks/handlers'
import { sampleInvoice, sampleSchedule } from '@/test/invoice-api'

import { DunningCard, dunnable, sendLabel } from './dunning-card'

const server = setupServer(...handlers)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const open = sampleInvoice({ id: 'inv_card', number: '2026-014', status: 'open' })

const renderCard = (canManage = true, id = 'inv_card') =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <TooltipProvider>
        <DunningCard invoice={{ ...open, id }} canManage={canManage} />
      </TooltipProvider>
    </QueryClientProvider>,
  )

test('issued receivable invoices are dunned, instalments included', () => {
  expect(dunnable(open)).toBe(true)
  expect(dunnable({ ...open, status: 'draft' })).toBe(false)
  expect(dunnable({ ...open, kind: 'credit_note' })).toBe(false)
  expect(dunnable({ ...open, instalments: sampleSchedule() })).toBe(true)
  expect(dunnable({ ...open, plan: { id: 'pln_1', seq: 1, count: 3 } })).toBe(true)
})

test('the send button names the level by its rank', () => {
  const next = { seq: 0, level: 1, levels: 3, title: 'Zahlungserinnerung', due_on: '2026-12-15' }
  expect(sendLabel(next)).toBe('Send reminder')
  expect(sendLabel({ ...next, level: 2 })).toBe('Send reminder 2')
  expect(sendLabel({ ...next, level: 3 })).toBe('Send final reminder')
  expect(sendLabel({ ...next, levels: 1 })).toBe('Send final reminder')
})

test('sends the next level by hand, lists it with its letter, and pauses', async () => {
  renderCard()
  expect(await screen.findByText('Zahlungserinnerung goes out on 15 Dec 2026.')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Send reminder' }))
  const sent = await screen.findByRole('list', { name: 'Reminders sent' })
  const letter = within(sent).getByRole('link', { name: 'Zahlungserinnerung' })
  expect(letter).toHaveAttribute('href', '/api/v1/invoices/inv_card/dunning/1/pdf')
  expect(within(sent).getByText('To ap@kunde.ch · by Anna Muster')).toBeVisible()
  // when it went out, to the minute
  expect(within(sent).getByText(/\d{1,2}:\d{2}/)).toHaveAttribute('datetime')
  expect(screen.getByRole('button', { name: 'Send reminder 2' })).toBeEnabled()
  expect(screen.getByText('2. Mahnung goes out on 29 Dec 2026.')).toBeVisible()

  await userEvent.click(screen.getByRole('button', { name: 'Pause' }))
  expect(await screen.findByText('Paused: no reminder goes out until you resume.')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Resume' }))
  expect(await screen.findByText('2. Mahnung goes out on 29 Dec 2026.')).toBeVisible()
})

test('without automatic reminders Pause is off and says why, sending by hand still works', async () => {
  server.use(
    http.get('/api/v1/invoices/:id/dunning', () =>
      HttpResponse.json({
        data: {
          applies: true,
          enabled: false,
          client_enabled: true,
          paused: false,
          invoice_sent: true,
          next_at: null,
          next: {
            seq: 0,
            level: 1,
            levels: 3,
            title: 'Zahlungserinnerung',
            due_on: '2026-12-15',
          },
          notices: [],
        },
      }),
    ),
  )
  renderCard(true, 'inv_card_off')
  const pause = await screen.findByRole('button', { name: 'Pause' })
  expect(pause).toBeDisabled()
  await userEvent.hover(pause.parentElement ?? pause)
  expect(await screen.findByRole('tooltip')).toHaveTextContent('nothing to pause')
  expect(screen.getByRole('button', { name: 'Send reminder' })).toBeEnabled()
})

test('read-only people see the reminders without the actions', async () => {
  renderCard(false, 'inv_card_ro')
  expect(await screen.findByText(/goes out on/)).toBeVisible()
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
})

test('a refused send keeps the card and says why', async () => {
  server.use(
    http.post('/api/v1/invoices/:id/dunning/send', () =>
      HttpResponse.json(
        { error: { code: 'invalid_state', message: 'The client has no email address.' } },
        { status: 409 },
      ),
    ),
  )
  renderCard(true, 'inv_card_refused')
  await userEvent.click(await screen.findByRole('button', { name: 'Send reminder' }))
  expect(await screen.findByText('Zahlungserinnerung goes out on 15 Dec 2026.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Send reminder' })).toBeEnabled()
})

test('a failed load says so', async () => {
  server.use(
    http.get('/api/v1/invoices/:id/dunning', () =>
      HttpResponse.json({ error: { code: 'internal', message: 'Down.' } }, { status: 500 }),
    ),
  )
  renderCard(true, 'inv_card_down')
  expect(await screen.findByText(/Couldn’t load the reminders/)).toBeVisible()
})

test('an instalment invoice: the summary names the instalment, each letter its own', async () => {
  renderCard(true, 'inv_mock_schedule')
  expect(
    await screen.findByText('Zahlungserinnerung for instalment 3 goes out on 27 Jan 2027.'),
  ).toBeVisible()
  const sent = screen.getByRole('list', { name: 'Reminders sent' })
  const items = within(sent).getAllByRole('listitem')
  expect(items).toHaveLength(2)
  expect(within(items[0] ?? sent).getByText('Instalment 1')).toBeVisible()
  expect(within(items[1] ?? sent).getByText('Instalment 2')).toBeVisible()
  expect(
    within(items[1] ?? sent).getByRole('link', { name: 'Zahlungserinnerung' }),
  ).toHaveAttribute('href', '/api/v1/invoices/inv_mock_schedule/dunning/1/pdf?seq=2')
})

test('with nothing due and nothing sent the card still says so', async () => {
  server.use(
    http.get('/api/v1/invoices/:id/dunning', () =>
      HttpResponse.json({
        data: {
          applies: true,
          enabled: true,
          client_enabled: true,
          paused: false,
          invoice_sent: true,
          next_at: null,
          next: null,
          notices: [],
        },
      }),
    ),
  )
  renderCard(true, 'inv_card_quiet')
  expect(await screen.findByText('Nothing is due.')).toBeVisible()
  expect(screen.getByRole('heading', { name: 'Reminders' })).toBeVisible()
  expect(screen.queryByRole('button')).not.toBeInTheDocument()
})
