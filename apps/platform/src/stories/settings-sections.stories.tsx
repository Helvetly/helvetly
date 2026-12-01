import { SidebarProvider } from '@helvetly/ui/components/sidebar'
import { Toaster } from '@helvetly/ui/components/sonner'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { delay, http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { DocumentSettingsPage } from '@/components/settings/document-settings'
import { CompanySettingsPage } from '@/components/settings/invoice-settings'
import type { SettingsInput } from '@/lib/invoices'
import { legalFormsHandler, nextNumbersHandler, sampleSettings } from '@/test/invoice-api'

const session = {
  user: { id: 'usr_story', email: 'anna@example.com', name: 'Anna Muster', avatar_url: null },
  workspace: { id: 'wrk_story', name: 'Muster AG', timezone: 'Europe/Zurich' },
  role: 'owner',
  scopes: ['*:*'],
  onboarded: true,
  csrf_token: 'storybook-only',
}

const sent: SettingsInput[] = []
const lastSent = () => sent.at(-1)

const handlers = (put: Parameters<typeof http.put>[1]) => [
  http.get('/api/v1/session', () => HttpResponse.json(session)),
  // Missing the IBAN: the readiness card says so until the bank account is saved.
  http.get('/api/v1/invoice-settings', () =>
    HttpResponse.json({ data: sampleSettings({ iban: null }) }),
  ),
  http.put('/api/v1/invoice-settings', put),
  legalFormsHandler,
  nextNumbersHandler,
]

const saving = async ({ request }: { request: Request }) => {
  const body: SettingsInput = await request.json()
  sent.push(body)
  await delay(150)
  // The API answers what was saved: a default format here would reset a custom one mid-test.
  return HttpResponse.json({
    data: sampleSettings({
      ...(body.number_format && { number_format: body.number_format }),
      ...(body.type_codes && { type_codes: body.type_codes }),
    }),
  })
}

/** What a utility class (text-success, bg-warning-solid…) paints in this page, as the browser's computed colour. */
const painted = (near: Element, className: string, property: 'color' | 'backgroundColor') => {
  const probe = document.createElement('span')
  probe.className = className
  near.append(probe)
  const color = getComputedStyle(probe)[property]
  probe.remove()
  return color
}

const meta = {
  title: 'Settings/Section save',
  parameters: {
    layout: 'fullscreen',
    nextjs: { navigation: { pathname: '/settings/documents' } },
    msw: { handlers: handlers(saving) },
  },
  render: () => (
    <SidebarProvider>
      <div className="@container min-w-0 flex-1">
        <DocumentSettingsPage />
      </div>
      <Toaster />
    </SidebarProvider>
  ),
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const region = async (canvas: HTMLElement, name: string) =>
  within(await within(canvas).findByRole('region', { name }))

/** Edit → Save turns on → Saving… → Saved; another section's edit stays unsaved and is not sent. */
export const SaveOneSection: Story = {
  play: async ({ canvasElement }) => {
    sent.length = 0
    const page = within(canvasElement)
    const iban = await page.findByLabelText(/^IBAN/)
    const bank = await region(canvasElement, 'Bank details')
    const header = await region(canvasElement, 'Header')
    // Nothing to save yet: the section shows no Save bar.
    await expect(bank.queryByRole('button', { name: 'Save' })).toBeNull()
    await expect(page.getByText('Still needed:')).toBeVisible()

    await userEvent.type(iban, 'CH9300762011623852957')
    await userEvent.type(header.getByLabelText('Intro text'), 'An introduction')
    await expect(bank.getByText('Unsaved changes')).toBeVisible()
    // Unsaved is orange, text and dot; its bar stays inside the 44rem form, not out to the far column.
    const unsaved = bank.getByText('Unsaved changes')
    await expect(getComputedStyle(unsaved).color).toBe(painted(unsaved, 'text-warning', 'color'))
    const dot = unsaved.firstElementChild
    if (!dot) throw new Error('The unsaved status has no dot')
    await expect(getComputedStyle(dot).backgroundColor).toBe(
      painted(unsaved, 'bg-warning-solid', 'backgroundColor'),
    )
    const bar = bank.getByText('Unsaved changes').closest('[data-slot="settings-section-footer"]')
    await expect(bar?.getBoundingClientRect().width).toBeLessThanOrEqual(44 * 16 + 1)
    // The page header's hairline reaches both edges of the panel.
    const pageBox = canvasElement
      .querySelector('[data-slot="settings-page"]')
      ?.getBoundingClientRect()
    const headBox = canvasElement
      .querySelector('[data-slot="settings-page-header"]')
      ?.getBoundingClientRect()
    await expect(Math.round(headBox?.left ?? -1)).toBe(Math.round(pageBox?.left ?? -2))
    await expect(Math.round(headBox?.right ?? -1)).toBe(Math.round(pageBox?.right ?? -2))
    // The section nav (a sidebar on wide screens, a row of chips on narrow ones) marks it too.
    await expect(
      page.getByRole('button', { name: /^Bank details.*unsaved changes/i }),
    ).toBeVisible()

    await userEvent.click(bank.getByRole('button', { name: 'Save' }))
    await expect(await bank.findByRole('button', { name: 'Saving…' })).toBeDisabled()
    await expect(await bank.findByText('Saved')).toBeVisible()
    const saved = await bank.findByText('Saved')
    await expect(getComputedStyle(saved).color).toBe(painted(saved, 'text-success', 'color'))
    await expect(lastSent()?.iban).toBe('CH93 0076 2011 6238 5295 7')
    await expect(lastSent()?.intro).toBeNull() // the header edit was not part of this save
    await expect(await within(document.body).findAllByText('Bank details saved.')).not.toHaveLength(
      0,
    ) // the toast
    await expect(page.getByText(/invoices can be issued/)).toBeVisible() // readiness follows the save
    await expect(header.getByText('Unsaved changes')).toBeVisible()
    await waitFor(() => expect(bank.queryByText('Saved')).toBeNull(), { timeout: 3000 })
    await expect(bank.queryByRole('button', { name: 'Save' })).toBeNull()
  },
}

export const SaveOneSectionDark: Story = { ...SaveOneSection, parameters: { dark: true } }

/** A refused save keeps the edits, marks the field and says so in a toast. */
export const SaveRefused: Story = {
  render: () => (
    <SidebarProvider>
      <CompanySettingsPage />
      <Toaster />
    </SidebarProvider>
  ),
  parameters: {
    msw: {
      handlers: handlers(() =>
        HttpResponse.json(
          {
            error: {
              code: 'validation_failed',
              message: 'Check the highlighted fields.',
              details: { fields: { 'seller.city': 'Enter the city as on your register entry.' } },
            },
          },
          { status: 422 },
        ),
      ),
    },
  },
  play: async ({ canvasElement }) => {
    const company = await region(canvasElement, 'Company')
    const city = await company.findByLabelText(/^City/)
    await userEvent.clear(city)
    await userEvent.type(city, 'Zurich')
    await userEvent.click(company.getByRole('button', { name: 'Save' }))
    await expect(
      await company.findByText('Enter the city as on your register entry.'),
    ).toBeVisible()
    await expect(
      await within(document.body).findByText('Couldn’t save: check the highlighted fields.'),
    ).toBeInTheDocument() // the toast
    await expect(city).toHaveValue('Zurich')
    await expect(company.getByText('Unsaved changes')).toBeVisible()
    await expect(company.getByRole('button', { name: 'Save' })).toBeEnabled()
  },
}

/** A US business gives its EIN in the VAT section with VAT off, and the save sends it. */
export const USEmployerIdentificationNumber: Story = {
  render: () => (
    <SidebarProvider>
      <CompanySettingsPage />
      <Toaster />
    </SidebarProvider>
  ),
  parameters: {
    msw: {
      handlers: [
        http.get('/api/v1/invoice-settings', () =>
          HttpResponse.json({
            data: sampleSettings({
              vat_registered: false,
              currency: 'USD',
              seller: {
                ...sampleSettings().seller,
                country: 'US',
                vat_number: null,
                legal_form: null,
              },
            }),
          }),
        ),
        http.get('/api/v1/workspace/sales-tax', () =>
          HttpResponse.json({
            data: {
              available: false,
              status: 'not_connected',
              account_id: null,
              tax_active: false,
              tax_missing: [],
              publishable_key: null,
            },
          }),
        ),
        ...handlers(saving),
      ],
    },
  },
  play: async ({ canvasElement }) => {
    sent.length = 0
    const vat = await region(canvasElement, 'VAT')
    const ein = await vat.findByLabelText(/^EIN/)
    await expect(vat.queryByLabelText(/^VAT number/)).toBeNull()
    await expect(ein).toHaveAttribute('placeholder', 'e.g. 12-3456789')
    await userEvent.type(ein, '12-3456789')
    await userEvent.click(vat.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(lastSent()?.seller?.vat_number).toBe('12-3456789'))
  },
}

/** A custom number format: placeholders go in at the cursor, the next numbers follow it, and a format without
 * the running number is refused before anything is sent. */
export const CustomNumberFormat: Story = {
  play: async ({ canvasElement }) => {
    sent.length = 0
    const numbering = await region(canvasElement, 'Numbering')
    await userEvent.click(numbering.getByRole('button', { name: /Number format/ }))
    await userEvent.click(
      await within(document.body).findByRole('option', { name: /Custom format/ }),
    )
    const field = numbering.getByRole('textbox', { name: 'Custom format' })
    await userEvent.clear(field)
    await userEvent.type(field, 'FV-')
    const placeholders = within(numbering.getByRole('group', { name: 'Insert a placeholder' }))
    await userEvent.click(placeholders.getByRole('button', { name: 'Document type' }))
    await userEvent.click(numbering.getByRole('button', { name: 'Save' }))
    await expect(
      await numbering.findByText('Put the running number in exactly once.'),
    ).toBeVisible()
    await expect(sent).toHaveLength(0)
    await userEvent.type(field, '-')
    await userEvent.click(placeholders.getByRole('button', { name: /^Year \d/ }))
    await userEvent.type(field, '-')
    await userEvent.click(placeholders.getByRole('button', { name: /^Running number \d/ }))
    const year = new Date().getFullYear()
    await openNextNumbers(numbering)
    const preview = await within(document.body).findByRole('dialog')
    await waitFor(() => expect(preview).toHaveTextContent(`FV-INV-${year}-042`))
    await expect(preview).toHaveTextContent(`FV-Q-${year}-007`)
    await expect(preview).toHaveTextContent(`FV-C-${year}-002`)
    await expect(preview).toHaveTextContent(`FV-CN-${year}-003`)
    await expect(preview).toHaveTextContent(
      /Debit note.*Prepayment.*Proforma.*Corrected invoice.*Self-billed/s,
    )
    await userEvent.click(numbering.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(lastSent()?.number_format).toBe('FV-{TYPE}-{YYYY}-{NNN}'))
    // End at rest: "Saved" shows for two seconds, then the save bar goes and the page is 68 px shorter.
    await expect(await numbering.findByText('Saved')).toBeVisible()
    await waitFor(() => expect(numbering.queryByRole('button', { name: 'Save' })).toBeNull(), {
      timeout: 3000,
    })
  },
}

/** Opens Custom format and empties it; returns the field and the placeholder buttons. */
async function customFormat(canvasElement: HTMLElement) {
  const numbering = await region(canvasElement, 'Numbering')
  await userEvent.click(numbering.getByRole('button', { name: /Number format/ }))
  await userEvent.click(await within(document.body).findByRole('option', { name: /Custom format/ }))
  const field = numbering.getByRole<HTMLInputElement>('textbox', { name: 'Custom format' })
  await userEvent.clear(field)
  const placeholders = within(numbering.getByRole('group', { name: 'Insert a placeholder' }))
  return { numbering, field, placeholders }
}

/** The custom format is as wide as the select above it; the placeholders sit in one row: Year and Document type
 * are split buttons, the year's menu picks 2026 or 26 for the main part to insert. */
export const NumberFormatPlaceholders: Story = {
  parameters: {
    viewport: {
      options: { desktop: { name: 'Desktop', styles: { width: '1440px', height: '900px' } } },
    },
  },
  globals: { viewport: { value: 'desktop' } },
  play: async ({ canvasElement }) => {
    const { numbering, field, placeholders } = await customFormat(canvasElement)
    const select = numbering.getByRole('button', { name: /Number format/ })
    await expect(field.getBoundingClientRect().width).toBeCloseTo(
      select.getBoundingClientRect().width,
      0,
    )
    await expect(field.getBoundingClientRect().left).toBeCloseTo(
      select.getBoundingClientRect().left,
      0,
    )
    const buttons = placeholders.getAllByRole('button')
    const tops = new Set(buttons.map((button) => Math.round(button.getBoundingClientRect().top)))
    await expect(tops.size).toBe(1)

    const year = String(new Date().getFullYear())
    await userEvent.click(placeholders.getByRole('button', { name: `Year ${year}` }))
    await expect(field).toHaveValue('{YYYY}')
    await userEvent.click(placeholders.getByRole('button', { name: 'Year format' }))
    await userEvent.click(
      await within(document.body).findByRole('menuitemradio', { name: /Year, 2 digits/ }),
    )
    await userEvent.type(field, '-')
    await userEvent.click(placeholders.getByRole('button', { name: `Year ${year.slice(2)}` }))
    await userEvent.click(placeholders.getByRole('button', { name: 'Month' }))
    await userEvent.click(placeholders.getByRole('button', { name: 'Day' }))
    await userEvent.click(placeholders.getByRole('button', { name: 'Document type' }))
    await userEvent.click(placeholders.getByRole('button', { name: /^Running number \d/ }))
    await expect(field).toHaveValue('{YYYY}-{YY}{MM}{DD}{TYPE}{NNN}')
    // The running number goes in once: another width replaces it.
    await userEvent.click(placeholders.getByRole('button', { name: 'Running number width' }))
    await userEvent.click(
      await within(document.body).findByRole('menuitemradio', { name: /^0007/ }),
    )
    await expect(field).toHaveValue('{YYYY}-{YY}{MM}{DD}{TYPE}{NNNN}')
    await userEvent.click(placeholders.getByRole('button', { name: /^Running number 0007/ }))
    await expect(field).toHaveValue('{YYYY}-{YY}{MM}{DD}{TYPE}{NNNN}')
  },
}

/** The cog edits what {TYPE} prints: each type with its code and the number it makes; a code another type has is
 * refused before anything is sent, and Save sends the codes alone. */
export const DocumentTypeCodes: Story = {
  play: async ({ canvasElement }) => {
    sent.length = 0
    const { field, placeholders } = await customFormat(canvasElement)
    await userEvent.type(field, '{{YYYY}/{{TYPE}/{{NNN}')
    await userEvent.click(placeholders.getByRole('button', { name: 'Document type codes' }))
    const editor = within(await within(document.body).findByRole('dialog'))
    const year = new Date().getFullYear()
    const invoice = editor.getByLabelText(/^Invoice/)
    await expect(invoice).toHaveValue('INV')
    await expect(editor.getByText(`${year}/INV/001`)).toBeVisible()

    await userEvent.clear(invoice)
    await userEvent.type(invoice, 'cn')
    await expect(invoice).toHaveValue('CN')
    await expect(await editor.findByText('Already the code of Invoice.')).toBeVisible()
    await userEvent.click(editor.getByRole('button', { name: 'Save' }))
    await expect(sent).toHaveLength(0)

    const credit = editor.getByLabelText(/^Credit note/)
    await userEvent.clear(credit)
    await userEvent.type(credit, 'gs')
    await waitFor(() => expect(editor.queryByText(/Already the code of/)).toBeNull())
    await expect(editor.getByText(`${year}/GS/001`)).toBeVisible()
    await userEvent.clear(invoice)
    await userEvent.type(invoice, 'in-')
    await expect(invoice).toHaveValue('IN')
    await userEvent.click(editor.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
    await expect(lastSent()).toEqual({
      type_codes: expect.objectContaining({ invoice: 'IN', credit_note: 'GS', quote: 'Q' }),
    })
  },
}

/** Hovering or focusing the (i) opens the next numbers; the popover is portalled, so it is read from the body. */
async function openNextNumbers(numbering: ReturnType<typeof within>) {
  const info = numbering.getByRole('button', { name: 'Next numbers' })
  await userEvent.hover(info)
  return within(await within(document.body).findByRole('dialog'))
}

/** Every type is listed on one row, label left and the whole number right, never cut off. */
async function expectFullRows() {
  const popover = within(await within(document.body).findByRole('dialog'))
  await waitFor(() => expect(popover.getAllByRole('listitem')).toHaveLength(9))
  const rows = popover.getAllByRole('listitem')
  await waitFor(() => expect(popover.getAllByText(/042/).length).toBeGreaterThan(0))
  for (const row of rows) {
    const [label, value] = row.children
    expect(label?.getBoundingClientRect().right).toBeLessThanOrEqual(
      (value?.getBoundingClientRect().left ?? 0) + 0.5,
    )
    expect(value?.scrollWidth).toBeLessThanOrEqual(value?.clientWidth ?? 0)
  }
  const tops = rows.map((row) => Math.round(row.getBoundingClientRect().top))
  await expect(new Set(tops).size).toBe(9)
}

export const NextNumbersHover: Story = {
  parameters: {
    viewport: {
      options: { desktop: { name: 'Desktop', styles: { width: '1440px', height: '900px' } } },
    },
  },
  globals: { viewport: { value: 'desktop' } },
  play: async ({ canvasElement }) => {
    const numbering = await region(canvasElement, 'Numbering')
    await openNextNumbers(numbering)
    await expectFullRows()
  },
}

export const NextNumbersKeyboard: Story = {
  play: async ({ canvasElement }) => {
    const numbering = await region(canvasElement, 'Numbering')
    numbering.getByRole('button', { name: 'Next numbers' }).focus()
    await expectFullRows()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
  },
}

export const NextNumbersPhone: Story = {
  parameters: {
    viewport: {
      options: { phone: { name: 'Phone', styles: { width: '360px', height: '780px' } } },
    },
  },
  globals: { viewport: { value: 'phone' } },
  play: async ({ canvasElement }) => {
    const numbering = await region(canvasElement, 'Numbering')
    await userEvent.click(numbering.getByRole('button', { name: 'Next numbers' }))
    await expectFullRows()
  },
}

/** Discard puts the section back as saved. */
export const DiscardSection: Story = {
  play: async ({ canvasElement }) => {
    sent.length = 0
    const numbering = await region(canvasElement, 'Numbering')
    const read = async () => {
      await userEvent.hover(numbering.getByRole('button', { name: 'Next numbers' }))
      const text = (await within(document.body).findByRole('dialog')).textContent
      await userEvent.keyboard('{Escape}')
      return text
    }
    await waitFor(async () => expect(await read()).toContain('042')) // the counters are read
    const before = await read()
    await userEvent.click(numbering.getByRole('button', { name: /Number format/ }))
    const list = await within(document.body).findByRole('listbox')
    const options = within(list).getAllByRole('option')
    const other = options.find((option) => option.getAttribute('aria-selected') !== 'true')
    if (!other) throw new Error('Only one number format')
    await userEvent.click(other)
    await waitFor(async () => expect(await read()).not.toBe(before))
    await expect(numbering.getByRole('button', { name: 'Save' })).toBeEnabled()
    await userEvent.click(numbering.getByRole('button', { name: 'Discard' }))
    await expect(await read()).toBe(before)
    await expect(numbering.queryByRole('button', { name: 'Save' })).toBeNull()
    await expect(numbering.queryByText('Unsaved changes')).toBeNull()
    await expect(sent).toHaveLength(0)
  },
}
