import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { toast } from 'sonner'

import { useQuickSendQuote } from '@/components/quotes/quote-dialogs'
import { sampleQuote } from '@/mocks/quotes'
import { listItem, sampleInvoice } from '@/test/invoice-api'
import { sampleClient } from '@/test/invoice-fixtures'

import { useQuickSendInvoice } from './invoice-dialogs'

const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const invoice = listItem(sampleInvoice({ status: 'open', number: '2026-001' }))
const quote = sampleQuote({ id: 'quo_q' })
const draft = {
  to: [] as string[],
  subject: 'Invoice 2026-001',
  message: 'Hello',
  amount_due: '200.00',
}

function InvoiceButton({ onCompose }: { onCompose: () => void }) {
  const quick = useQuickSendInvoice(invoice, onCompose)
  return (
    <button type="button" disabled={quick.pending} onClick={quick.sendNow}>
      Send
    </button>
  )
}
function QuoteButton({ onCompose }: { onCompose: () => void }) {
  const quick = useQuickSendQuote(quote, onCompose)
  return (
    <button type="button" onClick={quick.sendNow}>
      Send
    </button>
  )
}

/** Renders a Send that sends at once; `send` answers the POST (none: the sent document). */
function setup(
  kind: 'invoice' | 'quote',
  change: {
    to?: string[]
    client?: Parameters<typeof sampleClient>[0]
    send?: () => Response
  } = {},
) {
  const posted: Record<string, unknown>[] = []
  const onCompose = vi.fn<() => void>()
  server.use(
    http.get(/\/api\/v1\/(invoices|quotes)\/[^/]+\/email$/, () =>
      HttpResponse.json({ data: { ...draft, to: change.to ?? [] } }),
    ),
    http.get('/api/v1/clients/:id', () =>
      HttpResponse.json({ data: sampleClient({ billing_email: 'ap@kunde.ch', ...change.client }) }),
    ),
    http.post<never, Record<string, unknown>>(/\/send$/, async ({ request }) => {
      posted.push(await request.json())
      return (
        change.send?.() ??
        HttpResponse.json({ data: kind === 'invoice' ? sampleInvoice() : sampleQuote() })
      )
    }),
  )
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const { unmount } = render(
    <QueryClientProvider client={queries}>
      {kind === 'invoice' ? (
        <InvoiceButton onCompose={onCompose} />
      ) : (
        <QuoteButton onCompose={onCompose} />
      )}
    </QueryClientProvider>,
  )
  return { posted, onCompose, unmount }
}

const refused = (code: string, status: number) => () =>
  HttpResponse.json({ error: { code, message: 'No.' } }, { status })

test('sends at once to the default address with the draft texts, and says to whom', async () => {
  const success = vi.spyOn(toast, 'success')
  const { posted, onCompose } = setup('invoice')
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(success).toHaveBeenCalledOnce())
  expect(posted).toEqual([
    {
      to: ['ap@kunde.ch'],
      subject: draft.subject,
      message: draft.message,
      expected_amount_due: '200.00',
    },
  ])
  expect(success.mock.lastCall?.[0]).toMatch(/sent to ap@kunde\.ch/)
  expect(onCompose).not.toHaveBeenCalled()
})

test('the draft’s recipients come first; a quote of a participants company goes to its only participant', async () => {
  const first = setup('invoice', { to: ['boss@kunde.ch'] })
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(first.posted[0]?.to).toEqual(['boss@kunde.ch']))
  first.unmount()
  const participant = {
    id: 'con_p',
    name: 'Lena Brunner',
    role: null,
    email: 'lena@kunde.ch',
    phone: null,
    is_primary: false,
    roles: ['participant' as const],
  }
  const second = setup('quote', {
    to: ['boss@kunde.ch'],
    client: { documents_to: 'participants', contacts: [participant] },
  })
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(second.posted[0]?.to).toEqual(['lena@kunde.ch']))
})

test('without an address nothing is sent and the dialog opens', async () => {
  const { posted, onCompose } = setup('invoice', { client: { email: null, billing_email: null } })
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(onCompose).toHaveBeenCalledOnce())
  expect(posted).toEqual([])
})

test.each([
  ['approval required', 'approval_required', 409],
  ['mail not set up', 'mail_unavailable', 503],
  ['a field refused', 'validation_failed', 422],
])('a refused send (%s) opens the dialog', async (_, code, status) => {
  const { posted, onCompose } = setup('quote', { send: refused(code, status) })
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(onCompose).toHaveBeenCalledOnce())
  expect(posted).toHaveLength(1)
})

test('an unknown outcome says so and opens nothing, so the email is not sent twice', async () => {
  const error = vi.spyOn(toast, 'error')
  const { onCompose } = setup('invoice', { send: refused('delivery_uncertain', 502) })
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(error).toHaveBeenCalledOnce())
  expect(onCompose).not.toHaveBeenCalled()
})
