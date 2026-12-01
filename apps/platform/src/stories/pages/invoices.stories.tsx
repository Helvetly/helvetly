import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { InvoicesPage } from '@/components/invoices/invoices-page'
import { today, type Invoice } from '@/lib/invoices'
import { scheduledInvoice } from '@/mocks/data'

import { filtersPlay } from './filters'
import {
  showsResizeHandles,
  closeHeidi,
  dark,
  desktop,
  Frame,
  pageParameters,
  phone,
  shows,
} from './frame'
import { sameRowMenus } from './menus'
import { dropOpensImport, emptyList, emptyOffersImport, noDropTarget, readOnly } from './page-drop'

const meta = {
  title: 'Pages/Invoices',
  beforeEach: closeHeidi,
  parameters: pageParameters('/invoices'),
  render: () => (
    <Frame>
      <InvoicesPage />
    </Frame>
  ),
  globals: desktop,
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

export const List: Story = { play: shows('Sophie Meier', 'Overdue') }
export const ListDark = dark(List)
export const ListResizeBars: Story = {
  play: async ({ canvasElement }) => showsResizeHandles(canvasElement),
}
export const ListPhone = phone(List)

// A long one-line footer must wrap or truncate, never widen the drawer.
const longFooter = { ...scheduledInvoice, footer: 'Payment within 30 days. '.repeat(12).trim() }

/** The invoice drawer, opened from the list by its id in the URL. */
export const Detail: Story = {
  parameters: pageParameters('/invoices', { id: scheduledInvoice.id }, [
    http.get(`/api/v1/invoices/${scheduledInvoice.id}`, () =>
      HttpResponse.json({ data: longFooter }),
    ),
  ]),
  play: async ({ canvasElement }) => {
    const sheet = await within(canvasElement.ownerDocument.body).findByRole('dialog')
    // The drawer never scrolls sideways.
    await waitFor(() => expect(sheet.scrollWidth).toBeLessThanOrEqual(sheet.clientWidth))
    // The dates sit in their own column beside the amount, or in a row under it on a phone.
    const summary = await within(sheet).findByRole('region', { name: 'Summary' })
    await expect(within(summary).getByText('Instalment 2 due date')).toBeVisible()
    const amount = within(summary).getByText('1’081.00').getBoundingClientRect()
    const dates = within(summary).getByText('Issue date').getBoundingClientRect()
    if (window.innerWidth >= 640) await expect(dates.left).toBeGreaterThan(amount.right)
    else await expect(dates.top).toBeGreaterThan(amount.bottom)
  },
}
export const DetailPhone = phone(Detail)

/** A valid PDF of `count` blank A4 pages, so the preview has pages to scroll. */
function blankPdf(count: number) {
  const pages = Array.from({ length: count }, (_, i) => 3 + i)
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${pages.map((n) => `${n} 0 R`).join(' ')}] /Count ${count} >>`,
    ...pages.map(() => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>'),
  ]
  let pdf = '%PDF-1.4\n'
  const offsets = objects.map((body, i) => {
    const at = pdf.length
    pdf += `${i + 1} 0 obj\n${body}\nendobj\n`
    return at
  })
  const xref = pdf.length
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  pdf += offsets.map((at) => `${String(at).padStart(10, '0')} 00000 n \n`).join('')
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return pdf
}

/** The PDF tab: the preview is its own scroller, so the wheel over it moves the pages, not the drawer. */
export const DetailPdf: Story = {
  parameters: pageParameters('/invoices', { id: scheduledInvoice.id }, [
    http.get(`/api/v1/invoices/${scheduledInvoice.id}`, () =>
      HttpResponse.json({ data: scheduledInvoice }),
    ),
    http.get(`/api/v1/invoices/${scheduledInvoice.id}/pdf`, () =>
      HttpResponse.text(blankPdf(3), { headers: { 'Content-Type': 'application/pdf' } }),
    ),
  ]),
  play: async ({ canvasElement }) => {
    const sheet = await within(canvasElement.ownerDocument.body).findByRole('dialog')
    await userEvent.click(await within(sheet).findByRole('tab', { name: 'PDF' }))
    const viewer = await within(sheet).findByRole('document')
    await waitFor(() => expect(viewer.querySelectorAll('canvas')).toHaveLength(3))
    expect(getComputedStyle(viewer).overscrollBehaviorY).toBe('contain')
    await waitFor(() => expect(viewer.scrollHeight).toBeGreaterThan(viewer.clientHeight))
    // The viewer stays within the drawer instead of growing with its pages.
    expect(viewer.clientHeight).toBeLessThan(sheet.clientHeight)
  },
}
export const DetailPdfDark = dark(DetailPdf)

/** The amount can be set to the unpaid part of the next instalment before recording it. */
export const RecordPayment: Story = {
  parameters: Detail.parameters,
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const sheet = await body.findByRole('dialog')
    await userEvent.click(await within(sheet).findByRole('button', { name: 'Record payment' }))
    const dialog = within(await body.findByRole('dialog', { name: 'Record a payment' }))
    await expect(dialog.getByRole('textbox', { name: /^Amount/ })).toHaveValue(
      scheduledInvoice.amount_due,
    )
    await expect(dialog.getByLabelText(/^Paid on/)).toHaveValue(today())
    await expect(dialog.getByRole('radio', { name: 'Bank transfer' })).toBeChecked()
    await userEvent.click(
      await dialog.findByRole('button', { name: 'Use instalment 2 amount (CHF 220.70)' }),
    )
    await expect(dialog.getByRole('textbox', { name: /^Amount/ })).toHaveValue('220.70')
    await expect(dialog.getByRole('button', { name: 'Record payment' })).toBeEnabled()
  },
}
export const RecordPaymentDark = dark(RecordPayment)
export const RecordPaymentPhone = phone(RecordPayment)

/** The drawer of `invoice`, served for the sample invoice's id. */
const drawerOf = (invoice: Invoice) =>
  pageParameters('/invoices', { id: invoice.id }, [
    http.get(`/api/v1/invoices/${invoice.id}`, () => HttpResponse.json({ data: invoice })),
  ])

const unsent: Invoice = { ...scheduledInvoice, sent_at: null }
const sendBodies: unknown[] = []

/**
 * Sending is optional: Sent is a dashed step marked "optional", Paid is next all the same, the header's Send says it
 * only opens a review, and Mark as sent records the step without an email, with an undo in its toast.
 */
export const DetailSendOptional: Story = {
  parameters: pageParameters('/invoices', { id: unsent.id }, [
    http.get(`/api/v1/invoices/${unsent.id}`, () => HttpResponse.json({ data: unsent })),
    http.post(`/api/v1/invoices/${unsent.id}/send`, async ({ request }) => {
      const body: unknown = await request.json()
      sendBodies.push(body)
      const undone = typeof body === 'object' && body !== null && 'sent' in body
      return HttpResponse.json({
        data: { ...unsent, sent_at: undone ? null : '2026-11-20T09:00:00Z' },
      })
    }),
  ]),
  play: async ({ canvasElement }) => {
    sendBodies.length = 0
    const body = within(canvasElement.ownerDocument.body)
    const sheet = within(await body.findByRole('dialog'))
    await expect(await sheet.findByText(/· optional/)).toBeVisible()
    await expect(sheet.getByText('Next')).toBeVisible()
    await userEvent.hover(sheet.getByRole('button', { name: 'Send' }))
    await expect(await body.findByRole('tooltip')).toHaveTextContent(
      /Nothing goes out until you confirm/,
    )
    await userEvent.click(sheet.getByRole('button', { name: 'Mark as sent' }))
    await waitFor(() => expect(sendBodies).toEqual([{ email: false }]))
    await userEvent.click(await body.findByRole('button', { name: 'Undo' }))
    await waitFor(() =>
      expect(sendBodies).toEqual([{ email: false }, { email: false, sent: false }]),
    )
  },
}
export const DetailSendOptionalPhone = phone(DetailSendOptional)

const skipBodies: unknown[] = []

/** Skip records that it won't be sent through Helvetly: Sent shows Skipped with a dash, and Undo takes it back. */
export const DetailSkipSend: Story = {
  parameters: pageParameters('/invoices', { id: unsent.id }, [
    http.get(`/api/v1/invoices/${unsent.id}`, () => HttpResponse.json({ data: unsent })),
    http.post(`/api/v1/invoices/${unsent.id}/send`, async ({ request }) => {
      const body: unknown = await request.json()
      skipBodies.push(body)
      const skipped = typeof body === 'object' && body !== null && 'skipped' in body && body.skipped
      return HttpResponse.json({
        data: { ...unsent, send_skipped_at: skipped ? '2026-11-20T09:00:00Z' : null },
      })
    }),
  ]),
  play: async ({ canvasElement }) => {
    skipBodies.length = 0
    const body = within(canvasElement.ownerDocument.body)
    const sheet = within(await body.findByRole('dialog'))
    await userEvent.click(await sheet.findByRole('button', { name: 'Skip' }))
    await waitFor(() => expect(skipBodies).toEqual([{ email: false, skipped: true }]))
    await expect(await sheet.findByText(/^Skipped ·/)).toBeVisible()
    await expect(sheet.queryByRole('button', { name: 'Mark as sent' })).toBeNull()
    await expect(sheet.queryByText(/· optional/)).toBeNull()
    await expect(sheet.getByText('Next')).toBeVisible()
    await userEvent.click(sheet.getByRole('button', { name: 'Undo' }))
    await waitFor(() =>
      expect(skipBodies).toEqual([
        { email: false, skipped: true },
        { email: false, skipped: false },
      ]),
    )
    await expect(await sheet.findByRole('button', { name: 'Mark as sent' })).toBeVisible()
  },
}
export const DetailSkipSendPhone = phone(DetailSkipSend)

const paidUnsent: Invoice = {
  ...scheduledInvoice,
  status: 'paid',
  sent_at: null,
  updated_at: '2026-11-20T09:00:00Z',
}

/** Paid without Sent ever recorded: Sent is a skipped step, amber with a question mark and amber lines. */
export const DetailSentSkipped: Story = {
  parameters: drawerOf(paidUnsent),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const sheet = within(await body.findByRole('dialog'))
    const step = await sheet.findByLabelText('Skipped: not recorded')
    await expect(step).toHaveAttribute('data-step-state', 'skipped')
    await expect(sheet.queryByRole('button', { name: 'Mark as sent' })).toBeNull()
    await userEvent.hover(step)
    await expect(await body.findByRole('tooltip')).toHaveTextContent('Skipped: not recorded')
  },
}
export const DetailSentSkippedDark = dark(DetailSentSkipped)

/** The amount a summary label (Paid, Credited, Refunded, …) shows. */
const summary = async (sheet: HTMLElement, label: string) =>
  within(sheet).getByText(label, { selector: 'dt' }).nextElementSibling?.textContent

const refund = {
  id: 'ref_mock_1',
  amount: '432.40',
  refunded_on: '2026-11-10',
  method: 'bank_transfer' as const,
  note: null,
  created_at: '2026-11-10T09:00:00Z',
  created_by: null,
  documents: [],
}

// Paid in full, then credited 432.40 (taken from the last instalment backwards) and refunded.
const creditedAndRefunded: Invoice = {
  ...scheduledInvoice,
  status: 'paid',
  amount_paid: '1081.00',
  amount_credited: '432.40',
  amount_refunded: '432.40',
  amount_due: '0.00',
  refund_due: '0.00',
  refunds: [refund],
  instalments: {
    interval: 'monthly',
    items: [
      { ...scheduledInvoice.instalments!.items[0]!, paid: '360.35', open: '0.00', status: 'paid' },
      {
        ...scheduledInvoice.instalments!.items[1]!,
        effective: '288.25',
        paid: '288.25',
        open: '0.00',
        status: 'paid',
      },
      {
        ...scheduledInvoice.instalments!.items[2]!,
        effective: '0.00',
        paid: '0.00',
        open: '0.00',
        status: 'credited',
      },
    ],
  },
}

/** Each movement under its own name, with the net; credited instalments say so instead of "Paid". */
export const CreditedAndRefunded: Story = {
  parameters: drawerOf(creditedAndRefunded),
  play: async ({ canvasElement }) => {
    const sheet = await within(canvasElement.ownerDocument.body).findByRole('dialog')
    await within(sheet).findByText('Refunded', { selector: 'dt' })
    await expect(await summary(sheet, 'Paid')).toBe('CHF 1’081.00')
    await expect(await summary(sheet, 'Credited')).toBe('CHF 432.40')
    await expect(await summary(sheet, 'Refunded')).toBe('CHF 432.40')
    await expect(within(sheet).getByText('Net CHF 648.60')).toBeVisible()
    await expect(within(sheet).queryByText(/Paid · credited/)).toBeNull()
    const schedule = within(within(sheet).getByRole('region', { name: 'Instalments' }))
    await expect(schedule.getByText('Credited')).toBeVisible()
    await expect(schedule.getAllByText('Paid')).toHaveLength(2)
    await expect(schedule.getByText('CHF 72.10 credited')).toBeVisible()
    await expect(schedule.getByText('CHF 360.30 credited')).toBeVisible()
  },
}
export const CreditedAndRefundedDark = dark(CreditedAndRefunded)
export const CreditedAndRefundedPhone = phone(CreditedAndRefunded)

/** Paid, then credited in full and refunded: the server's void reads "Credited", never "Void". */
export const FullyCreditedAfterPaying: Story = {
  parameters: drawerOf({
    ...scheduledInvoice,
    status: 'void',
    amount_paid: '1081.00',
    amount_credited: '1081.00',
    amount_refunded: '1081.00',
    amount_due: '0.00',
    refund_due: '0.00',
    refunds: [{ ...refund, amount: '1081.00' }],
    instalments: null,
  }),
  play: async ({ canvasElement }) => {
    const sheet = await within(canvasElement.ownerDocument.body).findByRole('dialog')
    await within(sheet).findByText('Refunded', { selector: 'dt' })
    await expect(within(sheet).getAllByText('Credited').length).toBeGreaterThan(0)
    await expect(within(sheet).queryByText('Void')).toBeNull()
    await expect(within(sheet).getByText('Net CHF 0.00')).toBeVisible()
  },
}
export const FullyCreditedAfterPayingDark = dark(FullyCreditedAfterPaying)

/** A new workspace: next to its first action the empty list offers Import, and a drop anywhere works too. */
export const Empty: Story = {
  parameters: emptyList('/invoices', '/api/v1/invoices'),
  play: emptyOffersImport('No invoices yet'),
}
export const EmptyDark = dark(Empty)
export const EmptyPhone = phone(Empty)

/** Files dropped anywhere on the page open its import with them chosen. */
export const DropStartsImport: Story = {
  parameters: emptyList('/invoices', '/api/v1/invoices'),
  play: dropOpensImport(
    'No invoices yet',
    'Drop to import these invoices',
    'invoices',
    new File(['%PDF-1.4'], 'invoice-2025-118.pdf', { type: 'application/pdf' }),
  ),
}

/** Whoever may only read has no drop target and no hint. */
export const ReadOnlyNoDrop: Story = {
  parameters: readOnly('/invoices'),
  play: noDropTarget('Sophie Meier', 'invoices'),
}

/** The split button's menu, opened from its arrow. */
async function openNewMenu(canvasElement: HTMLElement) {
  const body = within(canvasElement.ownerDocument.body)
  await body.findAllByText('Sophie Meier', {}, { timeout: 8000 })
  await userEvent.click(body.getByRole('button', { name: 'New invoice options' }))
  return within(await body.findByRole('menu'))
}

/** "Credit note" from the menu asks which issued invoice, then starts the row menu's own flow. */
export const NewFromIssuedPicker: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const menu = await openNewMenu(canvasElement)
    await userEvent.click(menu.getByRole('menuitem', { name: /Credit note/ }))
    const picker = within(await body.findByRole('dialog'))
    // Issued only: the open and paid invoices, never the draft.
    await picker.findByText('2026-044')
    await expect(picker.getByText('2026-042')).toBeVisible()
    await expect(picker.getAllByRole('option')).toHaveLength(3)
    await userEvent.click(picker.getByText('2026-044'))
    await expect(await body.findByText('Credit Invoice 2026-044?')).toBeVisible()
  },
}

/** Nothing issued yet: the item still opens the picker, which says why it is empty. */
export const NewFromIssuedNone: Story = {
  parameters: emptyList('/invoices', '/api/v1/invoices'),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await body.findByText('No invoices yet', {}, { timeout: 8000 })
    await userEvent.click(body.getByRole('button', { name: 'New invoice options' }))
    const menu = within(await body.findByRole('menu'))
    await userEvent.click(menu.getByRole('menuitem', { name: /Debit note/ }))
    const picker = within(await body.findByRole('dialog'))
    await expect(await picker.findByText('No issued invoices yet')).toBeVisible()
    await expect(
      picker.getByText('Issue an invoice first; this document always refers to one.'),
    ).toBeVisible()
  },
}

/** The Filters popover and the search's chips show the URL's filters; a pick and "Clear all" go to the URL. */
export const Filters: Story = {
  parameters: pageParameters('/invoices', { status: 'open', min: '100', max: '5000' }),
  play: filtersPlay({
    chips: ['Status: Open', 'Min. amount: 100', 'Max. amount: 5000'],
    pick: { control: /^Status/, option: 'Paid', key: 'status', value: 'paid' },
    cleared: ['status', 'min', 'max'],
    count: 2,
  }),
}

/**
 * A draft's "…" and its right-click menu are the same, in the standard groups: view, status (Issue,
 * green), edit, then Delete draft alone and last, in red.
 */
export const DraftRowMenu: Story = {
  play: async (context) => {
    await shows('Sophie Meier')?.(context)
    const body = within(context.canvasElement.ownerDocument.body)
    const [button] = await body.findAllByRole('button', { name: /^Actions for draft · / })
    if (!button) throw new Error('no draft row')
    const order = await sameRowMenus(button)
    await expect(order.slice(1).join(', ')).toBe(
      'Open details, Download PDF, |, Issue, |, Edit draft, Duplicate, |, Delete draft',
    )
    await expect(order[0]).toMatch(/^Draft · /)
    await userEvent.click(button)
    const menu = within(await body.findByRole('menu'))
    await expect(menu.getByRole('menuitem', { name: 'Issue' })).toHaveAttribute(
      'data-tone',
      'success',
    )
    await expect(menu.getByRole('menuitem', { name: 'Delete draft' })).toHaveAttribute(
      'data-tone',
      'destructive',
    )
    await userEvent.keyboard('{Escape}')
  },
}

/** Issue from a draft's menu: the confirmation names the number the draft will get. */
async function confirmIssue(canvasElement: HTMLElement) {
  const body = within(canvasElement.ownerDocument.body)
  const [button] = await body.findAllByRole('button', { name: /^Actions for draft · / })
  if (!button) throw new Error('no draft row')
  await userEvent.click(button)
  await userEvent.click(
    within(await body.findByRole('menu')).getByRole('menuitem', { name: 'Issue' }),
  )
  return within(await body.findByRole('dialog', { name: /^Issue this/ }))
}

export const IssueConfirmNumber: Story = {
  play: async ({ canvasElement }) => {
    const dialog = await confirmIssue(canvasElement)
    await expect(await dialog.findByText(/It will get the number 2026-044,/)).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Not now' }))
  },
}

/** Without the preview (an error), the confirmation keeps its general wording. */
export const IssueConfirmNumberUnavailable: Story = {
  parameters: pageParameters('/invoices', {}, [
    http.get('/api/v1/invoices/:id/next-number', () => new HttpResponse(null, { status: 500 })),
  ]),
  play: async ({ canvasElement }) => {
    const dialog = await confirmIssue(canvasElement)
    await expect(dialog.getByText(/It gets the next number,/)).toBeVisible()
    await expect(dialog.queryByText(/2026-044/)).toBeNull()
  },
}

const statement = {
  id: 'doc_statement',
  name: 'Gutschrift 1. Rate.pdf',
  size: 48_213,
  content_type: 'application/pdf',
}
const withFile: Invoice = {
  ...scheduledInvoice,
  payments: scheduledInvoice.payments.map((payment) => ({ ...payment, documents: [statement] })),
}
const unlinked: string[] = []

/** A payment's linked file is a chip: its menu previews it, opens it in Documents or unlinks it. */
export const PaymentWithFile: Story = {
  parameters: pageParameters('/invoices', { id: withFile.id }, [
    http.get(`/api/v1/invoices/${withFile.id}`, () => HttpResponse.json({ data: withFile })),
    http.delete(
      `/api/v1/invoices/${withFile.id}/payments/:payment/documents/:document`,
      ({ params }) => {
        unlinked.push(String(params.document))
        return new HttpResponse(null, { status: 204 })
      },
    ),
  ]),
  play: async ({ canvasElement }) => {
    unlinked.length = 0
    const body = within(canvasElement.ownerDocument.body)
    const sheet = within(await body.findByRole('dialog'))
    await userEvent.click(await sheet.findByRole('tab', { name: /Payments/ }))
    const chip = await sheet.findByRole('button', { name: /Gutschrift 1\. Rate\.pdf: preview/ })
    await expect(chip).toHaveTextContent('Gutschrift 1. Rate.pdf')
    await userEvent.click(chip)
    await expect(await body.findByRole('menuitem', { name: 'Preview' })).toBeVisible()
    await expect(body.getByRole('menuitem', { name: 'Open in Documents' })).toBeVisible()
    await userEvent.click(body.getByRole('menuitem', { name: 'Unlink from payment' }))
    await waitFor(() => expect(unlinked).toEqual(['doc_statement']))
    await body.findByText('File unlinked; it stays in Documents')
  },
}
export const PaymentWithFilePhone = phone(PaymentWithFile)

const attachBodies: unknown[] = []

/** The paperclip of a payment row picks a PDF from Documents (or uploads one) and links it to the payment. */
export const AttachPaymentFile: Story = {
  parameters: pageParameters('/invoices', { id: scheduledInvoice.id }, [
    http.get(`/api/v1/invoices/${scheduledInvoice.id}`, () =>
      HttpResponse.json({ data: scheduledInvoice }),
    ),
    http.get('/api/v1/documents', () =>
      HttpResponse.json({
        data: [
          {
            ...statement,
            folder_id: null,
            folder: null,
            kind: 'pdf',
            sha256: null,
            tags: [],
            ai_filing: null,
            previewable: true,
            links: [],
            retained_until: null,
            uploaded_by: null,
            created_at: '2026-11-05T09:00:00Z',
            updated_at: '2026-11-05T09:00:00Z',
            deleted_at: null,
            deleted_by: null,
            purge_at: null,
          },
        ],
        meta: { total: 1, page: 1, page_size: 40, total_pages: 1 },
      }),
    ),
    http.post(
      `/api/v1/invoices/${scheduledInvoice.id}/payments/:payment/documents`,
      async ({ request }) => {
        attachBodies.push(await request.json())
        return new HttpResponse(null, { status: 201 })
      },
    ),
  ]),
  play: async ({ canvasElement }) => {
    attachBodies.length = 0
    const body = within(canvasElement.ownerDocument.body)
    const sheet = within(await body.findByRole('dialog'))
    await userEvent.click(await sheet.findByRole('tab', { name: /Payments/ }))
    await userEvent.click(await sheet.findByRole('button', { name: /^Attach a file to / }))
    const dialog = within(
      await body.findByRole('dialog', { name: 'Attach a statement or confirmation' }),
    )
    await expect(dialog.getByRole('button', { name: 'Upload PDF' })).toBeVisible()
    await userEvent.click(await dialog.findByRole('button', { name: /Gutschrift 1\. Rate\.pdf/ }))
    await waitFor(() => expect(attachBodies).toEqual([{ document_id: 'doc_statement' }]))
    await body.findByText('File attached')
  },
}

const unpaid: Invoice = { ...scheduledInvoice, amount_paid: '0.00', payments: [] }

/** No payment yet: the tab says so and offers no file to attach. */
export const PaymentsEmpty: Story = {
  parameters: drawerOf(unpaid),
  play: async ({ canvasElement }) => {
    const sheet = within(await within(canvasElement.ownerDocument.body).findByRole('dialog'))
    await userEvent.click(await sheet.findByRole('tab', { name: /Payments/ }))
    await sheet.findByText('No payments yet.')
    await expect(sheet.queryByRole('button', { name: /^Attach a file to / })).toBeNull()
  },
}

// A US seller (Settings → Company: United States): Stripe Tax's sales tax replaces the VAT rows.
const usSession = http.get('/api/v1/session', () =>
  HttpResponse.json({
    user: { id: 'usr_story', name: 'Anna Miller', email: 'anna@example.com', avatar_url: null },
    workspace: {
      id: 'wrk_story',
      name: 'Sunset Studio Inc',
      timezone: 'America/Los_Angeles',
      country: 'US',
    },
    role: 'owner',
    scopes: ['*:*'],
    onboarded: true,
    csrf_token: 'storybook-only',
  }),
)
const losAngeles = [
  { name: 'California', level: 'state', rate: '6.0', amount: '60.00' },
  { name: 'San Francisco', level: 'county', rate: '1.25', amount: '12.50' },
  {
    name: 'Los Angeles County Transactions and Use Tax',
    level: 'district',
    rate: '1.0',
    amount: '10.00',
  },
  {
    name: 'Los Angeles County Metro Transportation Authority',
    level: 'district',
    rate: '0.5',
    amount: '5.00',
  },
  {
    name: 'Los Angeles County Metro Transportation Authority',
    level: 'district',
    rate: '0.5',
    amount: '5.00',
  },
  {
    name: 'Los Angeles County Traffic Improvement Plan',
    level: 'district',
    rate: '0.5',
    amount: '5.00',
  },
  {
    name: 'Los Angeles County Transportation Commission',
    level: 'district',
    rate: '0.5',
    amount: '5.00',
  },
].map((j) => ({ ...j, state: 'CA', taxable: '1000.00' }))
const usInvoice: Invoice = {
  ...scheduledInvoice,
  currency: 'USD',
  language: 'en',
  vat_mode: 'none',
  instalments: null,
  payments: [],
  amount_paid: '0.00',
  lines: scheduledInvoice.lines.map((l) => ({ ...l, vat_category: 'O', vat_rate: '0' })),
  vat_breakdown: [{ category: 'O', rate: '0', taxable_amount: '1000.00', vat_amount: '0.00' }],
  vat_total: '0.00',
  total: '1102.50',
  payable_total: '1102.50',
  amount_due: '1102.50',
  payment_methods: { qr_bill: false, revolut: false },
  payment: { ...scheduledInvoice.payment, qr_bill: false, reference_type: 'NON', reference: null },
  sales_tax: { amount: '102.50', lines: ['102.50'], jurisdictions: losAngeles },
}
const usDraft: Invoice = {
  ...usInvoice,
  status: 'draft',
  number: null,
  sales_tax: null,
  total: '1000.00',
  payable_total: '1000.00',
  amount_due: '1000.00',
}
const detailOf = (invoice: Invoice, extra: Parameters<typeof pageParameters>[2] = []) =>
  pageParameters('/invoices', { id: invoice.id }, [
    usSession,
    http.get(`/api/v1/invoices/${invoice.id}`, () => HttpResponse.json({ data: invoice })),
    ...extra,
  ])
const drawer = async (canvasElement: HTMLElement) =>
  within(await within(canvasElement.ownerDocument.body).findByRole('dialog'))

/** An issued US invoice: the sales tax Stripe calculated, per jurisdiction, as the PDF prints it. */
export const SalesTaxIssued: Story = {
  parameters: detailOf(usInvoice),
  play: async ({ canvasElement }) => {
    const sheet = await drawer(canvasElement)
    await expect(await sheet.findByText('California State 6.00%')).toBeVisible()
    await expect(sheet.getByText('San Francisco County 1.25%')).toBeVisible()
    await expect(
      sheet.getAllByText('Los Angeles County Metro Transportation Authority 0.50%'),
    ).toHaveLength(2)
    await expect(sheet.queryByText(/^VAT /)).toBeNull()
  },
}
export const SalesTaxIssuedDark = dark(SalesTaxIssued)

/** A US draft: Stripe Tax's estimate now, recalculated when issued. */
export const SalesTaxDraftEstimate: Story = {
  parameters: detailOf(usDraft, [
    http.post(`/api/v1/invoices/${usDraft.id}/sales-tax`, () =>
      HttpResponse.json({
        data: { amount: '102.50', lines: ['102.50'], jurisdictions: losAngeles },
      }),
    ),
  ]),
  play: async ({ canvasElement }) => {
    const sheet = await drawer(canvasElement)
    await expect(await sheet.findByText('California State 6.00% (estimate)')).toBeVisible()
  },
}

/** A US draft before Stripe is connected: the row links to the setting. */
export const SalesTaxNotConnected: Story = {
  parameters: detailOf(usDraft, [
    http.post(`/api/v1/invoices/${usDraft.id}/sales-tax`, () =>
      HttpResponse.json(
        {
          error: {
            code: 'cannot_issue',
            message: 'This document cannot be issued yet.',
            details: {
              reasons: [
                {
                  code: 'sales_tax_not_configured',
                  field: 'settings.sales_tax',
                  message:
                    'Connect Stripe and set up Stripe Tax (head office) in Settings → Company to issue invoices with US sales tax.',
                },
              ],
            },
          },
        },
        { status: 422 },
      ),
    ),
  ]),
  play: async ({ canvasElement }) => {
    const sheet = await drawer(canvasElement)
    const link = await sheet.findByRole('link', { name: 'Connect Stripe' })
    await expect(link.getAttribute('href')).toMatch(/^\/settings\/company\/?#sales-tax$/)
  },
}
