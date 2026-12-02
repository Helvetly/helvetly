import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { InvoicesPage } from '@/components/invoices/invoices-page'
import type { InvoiceEmail, ReminderPreview } from '@/lib/invoices'
import { scheduledInvoice } from '@/mocks/data'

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
  }),
  email({ id: 'dlv_first', kind: 'invoice', sent_at: '2026-11-02T08:31:00Z' }),
]

const preview: ReminderPreview = {
  to: ['hello@alpenglow.ch'],
  subject: 'Zahlungserinnerung: Rate 2 von 3 der Rechnung 2026-042',
  html: `<!doctype html><body style="margin:0;background:#fff;font:14px/1.5 sans-serif;color:#1f2937">
    <div style="max-width:520px;margin:24px auto;border:1px solid #e5e7eb;border-radius:12px;padding:24px">
    <p style="margin:0 0 4px;font-size:12px;color:#b45309">Zahlungserinnerung</p>
    <p>Guten Tag Alpenglow Studio GmbH</p>
    <p>Die Zahlung für Rate 2 von 3 der Rechnung 2026-042, fällig am 01.01.2027, ist bei uns noch nicht eingegangen.</p>
    <p style="background:#f8fafc;border-radius:8px;padding:12px">Offener Betrag: CHF 220.70</p>
    <p>Freundliche Grüsse<br>Muster GmbH</p></div></body>`,
  attachment: 'Rechnung-2026-042.pdf',
  due_date: '2027-01-01',
  today: '2027-01-05',
  open: '220.70',
  timing: 'after',
}

const sent: { body: unknown; key: string | null } = { body: null, key: null }
const lastSent = () => sent

const drawer = (emails: InvoiceEmail[]) =>
  pageParameters('/invoices', { id: scheduledInvoice.id }, [
    http.get(`/api/v1/invoices/${scheduledInvoice.id}`, () =>
      HttpResponse.json({ data: scheduledInvoice }),
    ),
    http.get(`/api/v1/invoices/${scheduledInvoice.id}/emails`, () =>
      HttpResponse.json({ data: emails }),
    ),
    http.get(`/api/v1/invoices/${scheduledInvoice.id}/instalments/2/remind`, () =>
      HttpResponse.json({ data: preview }),
    ),
    http.post(
      `/api/v1/invoices/${scheduledInvoice.id}/instalments/2/remind`,
      async ({ request }) => {
        sent.body = await request.json()
        sent.key = request.headers.get('Idempotency-Key')
        return HttpResponse.json({ data: history[0] }, { status: 201 })
      },
    ),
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
  },
}

/** The bell of an open instalment opens its reminder: the client's address, the email as the client gets it, and one
 * Idempotency-Key, so a retried send never mails twice. */
export const RemindInstalment: Story = {
  parameters: drawer(history),
  play: async ({ canvasElement }) => {
    sent.body = null
    sent.key = null
    const body = within(canvasElement.ownerDocument.body)
    const sheet = within(await body.findByRole('dialog'))
    const schedule = await sheet.findByRole('region', { name: 'Instalments' })
    // A paid instalment has nothing to remind of.
    await expect(
      within(schedule).queryByRole('button', { name: 'Send a reminder for instalment 1' }),
    ).toBeNull()
    await userEvent.click(
      within(schedule).getByRole('button', { name: 'Send a reminder for instalment 2' }),
    )
    const dialog = within(await body.findByRole('dialog', { name: 'Remind of instalment 2 of 3' }))
    await expect(await dialog.findByText(preview.subject)).toBeVisible()
    await expect(dialog.getByText('4 days overdue')).toBeVisible()
    await expect(dialog.getByText('Rechnung-2026-042.pdf')).toBeVisible()
    const to = dialog.getByRole('textbox', { name: /^To/ })
    await waitFor(() => expect(to).toHaveValue('hello@alpenglow.ch'))
    await userEvent.click(dialog.getByRole('button', { name: 'Cc' }))
    await userEvent.type(dialog.getByRole('textbox', { name: 'Cc' }), 'finance@alpenglow.ch')
    await userEvent.click(dialog.getByRole('button', { name: 'Send reminder' }))
    await waitFor(() =>
      expect(lastSent().body).toEqual({
        to: ['hello@alpenglow.ch'],
        cc: ['finance@alpenglow.ch'],
        bcc: [],
      }),
    )
    await expect(lastSent().key).toMatch(/^[0-9a-f-]{36}$/)
    await expect(await body.findByText('Reminder sent to hello@alpenglow.ch')).toBeInTheDocument()
  },
}
export const RemindInstalmentDark = dark(RemindInstalment)
export const RemindInstalmentPhone = phone(RemindInstalment)

/** The dialog itself, open for a look in both themes and widths. */
export const ReminderDialogOpen: Story = {
  parameters: drawer(history),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const sheet = within(await body.findByRole('dialog'))
    const schedule = await sheet.findByRole('region', { name: 'Instalments' })
    await userEvent.click(
      within(schedule).getByRole('button', { name: 'Send a reminder for instalment 2' }),
    )
    const dialog = within(await body.findByRole('dialog', { name: 'Remind of instalment 2 of 3' }))
    await expect(await dialog.findByTitle('Email preview')).toBeVisible()
  },
}
export const ReminderDialogDark = dark(ReminderDialogOpen)
export const ReminderDialogPhone = phone(ReminderDialogOpen)
