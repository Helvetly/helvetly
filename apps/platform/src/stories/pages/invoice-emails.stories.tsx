import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse, type RequestHandler } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { InvoicesPage } from '@/components/invoices/invoices-page'
import type { Dunning } from '@/lib/dunning'
import type { InvoiceEmail } from '@/lib/invoices'
import { scheduledDunning, scheduledInvoice } from '@/mocks/data'
import { sampleClient } from '@/test/invoice-fixtures'

import { closeHeidi, dark, desktop, Frame, pageParameters, phone } from './frame'

const meta = {
  title: 'Pages/Invoices/Emails',
  beforeEach: closeHeidi,
  render: () => (
    <Frame>
      <InvoicesPage />
    </Frame>
  ),
  globals: desktop,
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const anna = { id: 'usr_mock_1', name: 'Anna Muster', avatar_url: null }
const email = (change: Partial<InvoiceEmail> & Pick<InvoiceEmail, 'id' | 'kind' | 'sent_at'>) => ({
  to: ['hello@alpenglow.ch'],
  cc: [],
  sent_by: anna,
  confirmed: true,
  seq: null,
  level: null,
  levels: null,
  title: null,
  ...change,
})

/** The invoice's emails, newest first: a reminder sent by hand, the job's reminders (one unconfirmed), a payment
 * confirmation and the invoice sent twice. */
const history: InvoiceEmail[] = [
  email({
    id: 'dlv_manual',
    kind: 'instalment_reminder',
    sent_at: '2027-01-05T09:12:00Z',
    seq: 2,
    cc: ['finance@alpenglow.ch'],
  }),
  email({
    id: 'rem_2_after_3',
    kind: 'instalment_reminder',
    sent_at: '2027-01-04T07:00:00Z',
    seq: 2,
    sent_by: null,
    confirmed: false,
  }),
  email({
    id: 'rem_2_before_5',
    kind: 'instalment_reminder',
    sent_at: '2026-12-27T07:00:00Z',
    seq: 2,
    sent_by: null,
  }),
  email({
    id: 'dlv_paid',
    kind: 'payment_confirmation',
    sent_at: '2026-11-04T10:05:00Z',
    sent_by: null,
  }),
  email({
    id: 'dlv_again',
    kind: 'invoice',
    sent_at: '2026-11-03T14:20:00Z',
    cc: ['finance@alpenglow.ch'],
    attachments: ['AGB 2026.pdf', 'Rapport Oktober.pdf'],
  }),
  email({ id: 'dlv_first', kind: 'invoice', sent_at: '2026-11-02T08:31:00Z' }),
]

const sent: { count: number } = { count: 0 }
const sentCount = () => sent.count

const drawer = (emails: InvoiceEmail[], invoice = scheduledInvoice, first: RequestHandler[] = []) =>
  pageParameters('/invoices', { id: scheduledInvoice.id }, [
    ...first,
    http.get(`/api/v1/invoices/${scheduledInvoice.id}`, () => HttpResponse.json({ data: invoice })),
    http.get(`/api/v1/invoices/${scheduledInvoice.id}/email`, () =>
      HttpResponse.json({
        data: { to: ['hello@alpenglow.ch'], subject: 'Rechnung', message: 'Guten Tag' },
      }),
    ),
    http.get(`/api/v1/invoices/${scheduledInvoice.id}/emails`, () =>
      HttpResponse.json({ data: emails }),
    ),
    http.get(`/api/v1/invoices/${scheduledInvoice.id}/dunning`, () =>
      HttpResponse.json({ data: scheduledDunning }),
    ),
    http.post(`/api/v1/invoices/${scheduledInvoice.id}/dunning/send`, () => {
      sent.count += 1
      const after: Dunning = {
        ...scheduledDunning,
        next: {
          ...scheduledDunning.next,
          seq: 3,
          level: 2,
          levels: 2,
          title: 'Letzte Mahnung',
          due_on: '2027-02-11',
        },
      }
      return HttpResponse.json({ data: after })
    }),
  ])

const openEmails = async (canvasElement: HTMLElement) => {
  const sheet = await within(canvasElement.ownerDocument.body).findByRole('dialog')
  await userEvent.click(await within(sheet).findByRole('tab', { name: /Emails/ }))
  return within(sheet)
}

/** Every email of the invoice in one timeline: who sent it (a person, or Automatic), to whom, when, and the one the
 * mail server never confirmed. */
export const History: Story = {
  parameters: drawer(history),
  play: async ({ canvasElement }) => {
    const sheet = await openEmails(canvasElement)
    const list = await sheet.findByRole('list', { name: 'Emails to the client' })
    const items = within(list).getAllByRole('listitem')
    await expect(items).toHaveLength(6)
    const item = (i: number) => items[i] ?? list
    await expect(item(0)).toHaveTextContent('Reminder for instalment 2 of 3')
    await expect(item(0)).toHaveTextContent('4 days overdue')
    await expect(item(0)).toHaveTextContent('Cc finance@alpenglow.ch')
    await expect(within(item(0)).getByText('Anna Muster')).toBeVisible()
    await expect(within(item(1)).getByText('Automatic')).toBeVisible()
    await expect(within(item(1)).getByText('Unconfirmed')).toBeVisible()
    await expect(item(2)).toHaveTextContent('5 days before due')
    await expect(item(3)).toHaveTextContent('Payment confirmation')
    await expect(item(4)).toHaveTextContent('Invoice sent again')
    await expect(item(4)).toHaveTextContent('Also attached: AGB 2026.pdf, Rapport Oktober.pdf')
    await expect(item(5)).toHaveTextContent('Invoice sent')
    // The drawer never scrolls sideways, even with long recipient lists.
    const scroller = canvasElement.ownerDocument.querySelector('[role=dialog]')
    await waitFor(() =>
      expect(scroller?.scrollWidth).toBeLessThanOrEqual(scroller?.clientWidth ?? 0),
    )
  },
}
export const HistoryDark = dark(History)
export const HistoryPhone = phone(History)

/** Nothing sent yet: one friendly line on what to do. */
export const HistoryEmpty: Story = {
  parameters: drawer([]),
  play: async ({ canvasElement }) => {
    const sheet = await openEmails(canvasElement)
    await expect(await sheet.findByText('No emails yet')).toBeVisible()
    await expect(sheet.getByText(/Use Send at the top/)).toBeVisible()
    // The card sends nothing itself: Send lives in the drawer's header only.
    const card = sheet.getByText('No emails yet').closest('section')
    await expect(card).not.toBeNull()
    await expect(within(card ?? document.body).queryByRole('button', { name: /Send/ })).toBeNull()
  },
}

const posted: { body: Record<string, unknown> | null } = { body: null }
const unsent = { ...scheduledInvoice, sent_at: null }
const sendHandler = http.post<never, Record<string, unknown>>(
  `/api/v1/invoices/${scheduledInvoice.id}/send`,
  async ({ request }) => {
    posted.body = await request.json()
    return HttpResponse.json({ data: { ...unsent, sent_at: '2026-12-03T09:00:00Z' } })
  },
)
const splitParts = async (canvasElement: HTMLElement) => {
  const body = within(canvasElement.ownerDocument.body)
  const sheet = within(await body.findByRole('dialog'))
  const group = await sheet.findByRole('group', { name: 'Send' })
  return {
    body,
    main: within(group).getByRole('button', { name: 'Send' }),
    compose: within(group).getByRole('button', { name: 'Edit email and attachments…' }),
  }
}

/** An invoice not sent yet: Send is one split control. Its main part emails the invoice at once to the client with
 * the usual subject and message and says to whom; the paperclip opens the email to edit, with its attachments. */
export const SplitSend: Story = {
  parameters: drawer([], unsent, [sendHandler]),
  play: async ({ canvasElement }) => {
    posted.body = null
    const { body, main, compose } = await splitParts(canvasElement)
    // One control: both parts are as tall as each other and touch.
    await expect(main.getBoundingClientRect().height).toBe(compose.getBoundingClientRect().height)
    await expect(
      compose.getBoundingClientRect().left - main.getBoundingClientRect().right,
    ).toBeLessThanOrEqual(1)

    await userEvent.click(compose)
    const composer = await body.findByRole('dialog', { name: 'Send by email' })
    await expect(within(composer).getByRole('list', { name: 'Attachments' })).toBeVisible()
    await expect(within(composer).getByRole('button', { name: 'From Documents' })).toBeVisible()
    await userEvent.click(within(composer).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(body.queryByRole('dialog', { name: 'Send by email' })).toBeNull())
    await expect(posted.body).toBeNull()

    await userEvent.click(main)
    await waitFor(() =>
      expect(posted.body).toMatchObject({
        to: ['hello@alpenglow.ch'],
        subject: 'Rechnung',
        message: 'Guten Tag',
      }),
    )
    await expect(await body.findByText(/sent to hello@alpenglow\.ch\./)).toBeInTheDocument()
    await expect(body.queryByRole('dialog', { name: 'Send by email' })).toBeNull()
  },
}
export const SplitSendDark = dark(SplitSend)
export const SplitSendPhone = phone(SplitSend)

/** An invoice with instalments: the reminders card under the schedule names the instalment that goes next, and "Send
 * reminder" in the "…" menu sends that one, the same as the card's button. */
export const RemindInstalment: Story = {
  parameters: drawer(history),
  play: async ({ canvasElement }) => {
    sent.count = 0
    const body = within(canvasElement.ownerDocument.body)
    const sheet = within(await body.findByRole('dialog'))
    const card = await sheet.findByRole('region', { name: 'Reminders' })
    await expect(
      await within(card).findByText('Zahlungserinnerung for instalment 3 goes out on 27 Jan 2027.'),
    ).toBeVisible()
    await expect(within(card).getByText('Instalment 2')).toBeVisible()
    // The schedule has no reminder buttons of its own any more.
    const schedule = sheet.getByRole('region', { name: 'Instalments' })
    await expect(within(schedule).queryByRole('button')).toBeNull()
    await userEvent.click(sheet.getByRole('button', { name: 'More actions' }))
    await userEvent.click(await body.findByRole('menuitem', { name: 'Send reminder' }))
    await waitFor(() => expect(sentCount()).toBe(1))
    await expect(
      await within(card).findByText('Letzte Mahnung for instalment 3 goes out on 11 Feb 2027.'),
    ).toBeVisible()
  },
}
export const RemindInstalmentDark = dark(RemindInstalment)
export const RemindInstalmentPhone = phone(RemindInstalment)

/** No address to send to (the draft has none and the client neither): the main part opens the email instead, and
 * nothing goes out. */
export const SplitSendNoAddress: Story = {
  parameters: drawer([], unsent, [
    sendHandler,
    http.get(`/api/v1/invoices/${scheduledInvoice.id}/email`, () =>
      HttpResponse.json({ data: { to: [], subject: 'Rechnung', message: 'Guten Tag' } }),
    ),
    http.get('/api/v1/clients/:id', () =>
      HttpResponse.json({
        data: sampleClient({ id: unsent.client.id, email: null, billing_email: null }),
      }),
    ),
  ]),
  play: async ({ canvasElement }) => {
    posted.body = null
    const { body, main } = await splitParts(canvasElement)
    await userEvent.click(main)
    await expect(await body.findByRole('dialog', { name: 'Send by email' })).toBeVisible()
    await expect(posted.body).toBeNull()
  },
}
