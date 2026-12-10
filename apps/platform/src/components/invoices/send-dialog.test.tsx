import { TooltipProvider } from '@helvetly/ui/components/tooltip'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { delay, http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'

import { QuoteSendDialog } from '@/components/quotes/quote-dialogs'
import { emailTextHandlers } from '@/mocks/email-texts'
import { sampleQuote } from '@/mocks/quotes'
import { docFile } from '@/test/doc-file'
import { listItem, sampleInvoice } from '@/test/invoice-api'

import { SendDialog } from './invoice-dialogs'

const server = setupServer()
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const invoice = listItem(sampleInvoice({ status: 'open', number: '2026-001' }))
const quote = sampleQuote({ id: 'quo_sent' })
const fakeDraft = {
  to: ['billing@acme.ch'],
  subject: 'Fake subject',
  message: 'Fake\n\nmessage',
  reply_to: 'office@acme.ch',
}

/** The fake draft by default, the real mock of the email API with SUPERLITE_REAL=1. */
const draftHandlers = () =>
  process.env.SUPERLITE_REAL
    ? emailTextHandlers
    : [
        http.get('/api/v1/invoices/:id/email', () => HttpResponse.json({ data: fakeDraft })),
        http.get('/api/v1/quotes/:id/email', () => HttpResponse.json({ data: fakeDraft })),
      ]

const draftOf = async (path: string) => (await (await fetch(path)).json()).data

function open(kind: 'invoice' | 'quote', handlers: Parameters<typeof server.use> = []) {
  const onClose = vi.fn<() => void>()
  const queries = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const posted: { body: Record<string, unknown> | null } = { body: null }
  server.use(
    ...handlers,
    // A plan whose emails carry at most 10 MiB of attachments.
    http.get('/api/v1/billing', () => HttpResponse.json({ data: { entitlements: [attachCap] } })),
    http.get('/api/v1/clients/:id', () =>
      HttpResponse.json({ error: { code: 'not_found', message: 'No.' } }, { status: 404 }),
    ),
    http.post<never, Record<string, unknown>>(
      /\/api\/v1\/(invoices|quotes)\/[^/]+\/send$/,
      async ({ request }) => {
        posted.body = await request.json()
        return HttpResponse.json({ data: kind === 'invoice' ? sampleInvoice() : sampleQuote() })
      },
    ),
    ...draftHandlers(),
  )
  render(
    <QueryClientProvider client={queries}>
      <TooltipProvider>
        {kind === 'invoice' ? (
          <SendDialog invoice={invoice} onClose={onClose} />
        ) : (
          <QuoteSendDialog quote={quote} onClose={() => {}} />
        )}
      </TooltipProvider>
    </QueryClientProvider>,
  )
  return Object.assign(posted, { queries, onClose })
}

const attachCap = {
  key: 'max_email_attachment_bytes',
  kind: 'technical_guard',
  unit: 'bytes',
  scope: 'workspace',
  period: null,
  state: 'limited',
  value: 10 * 1024 * 1024,
  per_seat: false,
  source: 'plan',
  expires_at: null,
  used: null,
  reset_at: null,
}

const field = (name: RegExp) => screen.getByRole('textbox', { name })

const standardEmail = () => screen.getByRole('region', { name: 'Email preview' })

test('the reviewed balance accompanies the send and an uncertain delivery closes the composer', async () => {
  let balance: string | undefined
  const { onClose } = open('invoice', [
    http.get('/api/v1/invoices/:id/email', () =>
      HttpResponse.json({ data: { ...fakeDraft, amount_due: '200.00' } }),
    ),
    http.post<never, { expected_amount_due: string }>(
      '/api/v1/invoices/:id/send',
      async ({ request }) => {
        balance = (await request.json()).expected_amount_due
        return HttpResponse.json(
          { error: { code: 'delivery_uncertain', message: 'Check with the recipient.' } },
          { status: 502 },
        )
      },
    ),
  ])
  await waitFor(() => expect(standardEmail()).toHaveTextContent(fakeDraft.subject))
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(onClose).toHaveBeenCalledOnce())
  expect(balance).toBe('200.00')
})

test.each([
  ['invoice', '/api/v1/invoices/inv_1/email'],
  ['quote', '/api/v1/quotes/quo_sent/email'],
] as const)('showsHelvetlysEmailReadOnly and sendsNoTextOfItsOwn (%s)', async (kind, path) => {
  const posted = open(kind)
  const draft = await draftOf(path)
  await waitFor(() => expect(standardEmail()).toHaveTextContent(draft.subject))
  expect(standardEmail()).toHaveTextContent(draft.message.split('\n')[0])
  expect(screen.queryByRole('textbox', { name: /^Subject/ })).toBeNull()
  expect(screen.queryByRole('textbox', { name: /^Message/ })).toBeNull()
  expect(field(/^To/)).toHaveValue(draft.to.join(', '))
  expect(standardEmail()).toHaveTextContent(`Replies go to ${draft.reply_to}`)
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(posted.body).not.toBeNull())
  expect(posted.body).toEqual({ to: draft.to })
})

test('userEditsAreNotOverwrittenByRefetch', async () => {
  let calls = 0
  const posted = open('invoice', [
    http.get('/api/v1/invoices/:id/email', async () => {
      calls += 1
      await delay(calls === 1 ? 0 : 50)
      return HttpResponse.json({ data: { ...fakeDraft, to: [`draft${calls}@x.ch`] } })
    }),
  ])
  await waitFor(() => expect(field(/^To/)).toHaveValue('draft1@x.ch'))
  await userEvent.clear(field(/^To/))
  await userEvent.type(field(/^To/), 'me@x.ch')
  await act(() => posted.queries.refetchQueries())
  expect(calls).toBeGreaterThan(1)
  expect(field(/^To/)).toHaveValue('me@x.ch')
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(posted.body).not.toBeNull())
  expect(posted.body).toEqual({ to: ['me@x.ch'] })
})

test.each([
  ['invoice', 'invoices/:id'],
  ['quote', 'quotes/:id'],
] as const)('draftErrorStillSendsHelvetlysEmail (%s)', async (kind, route) => {
  const posted = open(kind, [
    http.get(`/api/v1/${route}/email`, () =>
      HttpResponse.json({ error: { code: 'internal', message: 'No.' } }, { status: 500 }),
    ),
  ])
  await waitFor(() => expect(field(/^To/)).not.toHaveAttribute('readonly'))
  expect(screen.getByText(/^Helvetly writes this email\./)).toBeInTheDocument()
  await userEvent.type(field(/^To/), 'a@b.ch')
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(posted.body).not.toBeNull())
  expect(posted.body).toEqual({ to: ['a@b.ch'] })
})

test('marksTheInvoiceSentWithoutEmail', async () => {
  const posted = open('invoice')
  await userEvent.click(screen.getByRole('button', { name: 'Mark as sent' }))
  await waitFor(() => expect(posted.body).toEqual({ email: false }))
})

test('mailDownOffersMarkingSent', async () => {
  const posted = open('invoice', [
    http.post<never, Record<string, unknown>>('/api/v1/invoices/:id/send', async ({ request }) => {
      const body = await request.clone().json()
      if (body.email === false) return undefined
      return HttpResponse.json(
        { error: { code: 'mail_unavailable', message: 'Email is not set up on this server.' } },
        { status: 503 },
      )
    }),
  ])
  await waitFor(() => expect(field(/^To/)).toHaveValue(fakeDraft.to.join(', ')))
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(
    await screen.findByText(/Mark the invoice as sent, then send the PDF yourself/),
  ).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Mark as sent' }))
  await waitFor(() => expect(posted.body).toEqual({ email: false }))
})

test('files from Documents and the computer go with the invoice, each removable', async () => {
  const posted = open('invoice', [
    http.get('/api/v1/documents', () =>
      HttpResponse.json({
        data: [docFile('doc_terms', 'Terms.pdf'), docFile('doc_offer', 'Offer.pdf')],
        meta: { page: 1, page_size: 20, total: 2, total_pages: 1 },
      }),
    ),
    http.post('/api/v1/clients/:id/files', () =>
      HttpResponse.json(
        {
          data: [{ id: 'fil_scan', name: 'scan.pdf', size: 2048, content_type: 'application/pdf' }],
        },
        { status: 201 },
      ),
    ),
  ])
  await waitFor(() => expect(field(/^To/)).toHaveValue(fakeDraft.to.join(', ')))
  const list = screen.getByRole('list', { name: 'Attachments' })
  expect(list).toHaveTextContent('2026-001.pdf')
  expect(screen.queryByRole('button', { name: /^Remove 2026-001/ })).toBeNull()

  await userEvent.click(screen.getByRole('button', { name: 'From Documents' }))
  await userEvent.click(await screen.findByRole('button', { name: /Terms\.pdf/ }))
  await userEvent.click(screen.getByRole('button', { name: 'From Documents' }))
  await userEvent.click(await screen.findByRole('button', { name: /Offer\.pdf/ }))
  await userEvent.upload(
    screen.getByTestId('send-attachments-input'),
    new File(['%PDF'], 'scan.pdf', { type: 'application/pdf' }),
  )
  await waitFor(() => expect(list).toHaveTextContent('scan.pdf'))
  await userEvent.click(screen.getByRole('button', { name: 'Remove Offer.pdf' }))
  expect(list).not.toHaveTextContent('Offer.pdf')

  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(posted.body).not.toBeNull())
  expect(posted.body?.document_ids).toEqual(['doc_terms', 'fil_scan'])
})

test('files over the plan cap are named and nothing is sent until some go', async () => {
  const posted = open('invoice', [
    http.get('/api/v1/documents', () =>
      HttpResponse.json({
        data: [docFile('doc_big', 'Scans.pdf', { size: 12 * 1024 * 1024 })],
        meta: { page: 1, page_size: 20, total: 1, total_pages: 1 },
      }),
    ),
  ])
  await waitFor(() => expect(field(/^To/)).toHaveValue(fakeDraft.to.join(', ')))
  await userEvent.click(screen.getByRole('button', { name: 'From Documents' }))
  await userEvent.click(await screen.findByRole('button', { name: /Scans\.pdf/ }))
  expect(await screen.findByText(/one email can carry at most 10/)).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  expect(posted.body).toBeNull()

  await userEvent.click(screen.getByRole('button', { name: 'Remove Scans.pdf' }))
  expect(screen.queryByText(/one email can carry at most/)).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Send' }))
  await waitFor(() => expect(posted.body).not.toBeNull())
  expect(posted.body?.document_ids).toBeUndefined()
})
