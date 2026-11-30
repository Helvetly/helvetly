import { SidebarProvider } from '@helvetly/ui/components/sidebar'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { AccountSettings } from '@/components/account/account-settings'
import { DocumentSettingsPage } from '@/components/settings/document-settings'
import { CompanySettingsPage } from '@/components/settings/invoice-settings'
import { WorkspaceSettings } from '@/components/settings/workspace-settings'
import { accountHandlers as accountMock, heidiMemoryRead, resetAccountMock } from '@/mocks/account'
import { notificationHandlers } from '@/mocks/notifications'
import { sampleSettings } from '@/test/invoice-api'
import { signaturePhoto } from '@/test/signature-photo'

import { screenHandlers, storySession } from './screen-fixtures'

const accountHandlers = [
  heidiMemoryRead,
  http.get('/api/v1/account', () =>
    HttpResponse.json({
      data: {
        identities: [
          { provider: 'email', email: storySession.user.email, created_at: '2026-11-01T00:00:00Z' },
          {
            provider: 'google',
            email: storySession.user.email,
            created_at: '2026-11-02T00:00:00Z',
          },
        ],
        two_factor: { enabled: true, recovery_codes_left: 8 },
      },
    }),
  ),
  http.get('/api/v1/account/sessions', () =>
    HttpResponse.json({
      data: [
        {
          id: 'ses_1',
          current: true,
          browser: 'Chrome',
          os: 'macOS',
          device: 'desktop',
          ip: '192.0.2.4',
          location: 'Zurich, CH',
          created_at: '2026-11-01T08:00:00Z',
          last_active_at: new Date().toISOString(),
          workspace_name: 'Muster AG',
        },
        {
          id: 'ses_2',
          current: false,
          browser: 'Safari',
          os: 'iOS',
          device: 'mobile',
          ip: '192.0.2.9',
          location: 'Bern, CH',
          created_at: '2026-10-20T08:00:00Z',
          last_active_at: new Date(Date.now() - 3 * 3_600_000).toISOString(),
          workspace_name: 'Muster AG',
        },
        {
          id: 'ses_3',
          current: false,
          browser: 'Chrome 157',
          os: 'Windows 11',
          device: 'desktop',
          ip: '2001:db8:5780:2180:8485:95c5:68f7:7430',
          location: null,
          created_at: '2026-09-14T08:00:00Z',
          last_active_at: '2026-10-02T08:00:00Z',
          workspace_name: 'DeinDeutschCoach',
        },
      ],
    }),
  ),
  http.get('/api/v1/account/tokens', () => HttpResponse.json({ data: [] })),
  http.get('/api/v1/account/passkeys', () =>
    HttpResponse.json({
      data: [
        {
          id: 'pk_1',
          name: 'MacBook Pro',
          created_at: '2026-10-02T00:00:00Z',
          last_used_at: '2026-11-09T00:00:00Z',
        },
      ],
    }),
  ),
  http.get('/api/v1/auth/config', () =>
    HttpResponse.json({ google: true, email: true, passkey: true, dev_codes: false }),
  ),
]

const meta = {
  title: 'Settings/Pages',
  decorators: [
    (Story) => (
      <SidebarProvider>
        <div className="flex min-w-0 flex-1 flex-col bg-card">
          <Story />
        </div>
      </SidebarProvider>
    ),
  ],
  parameters: { layout: 'fullscreen', ownMain: true },
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

/** Sections are bands divided by a hairline, not boxed cards; titles are never shouted. */
const sectionsAreBands = async (canvasElement: HTMLElement) => {
  const sections = [
    ...canvasElement.querySelectorAll<HTMLElement>('[data-slot="settings-section"]'),
  ]
  await expect(sections.length).toBeGreaterThan(1)
  await Promise.all(
    sections.map(async (section, index) => {
      const style = getComputedStyle(section)
      await expect(style.boxShadow).toBe('none')
      await expect(style.borderTopWidth).toBe(index === 0 ? '0px' : '1px')
      await expect(style.borderLeftWidth).toBe('0px')
      const title = section.querySelector('h2')
      await expect(title && getComputedStyle(title).textTransform).toBe('none')
      // Every section title has its small icon before it.
      await expect(title?.firstElementChild).toHaveAttribute('data-slot', 'settings-section-icon')
    }),
  )
}

const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1)

/** The settings form grid (settings.css): one grid, so fields share edges and widths by token. */
const formGridAligned = async (canvasElement: HTMLElement) => {
  const company = within(await within(canvasElement).findByRole('region', { name: 'Company' }))
  const box = (name: string) => {
    const field = company
      .getByRole('textbox', { name: new RegExp(`^${name}`) })
      .closest('[data-slot="form-field"]')
    if (!(field instanceof HTMLElement)) throw new Error(`No field for ${name}`)
    return field.getBoundingClientRect()
  }
  const name = box('Company name')
  const street = box('Street')
  const number = box('Number')
  const apt = box('Apt')
  const zip = box('ZIP')
  const city = box('City')
  const email = box('Email')
  // Left and right edges line up row after row.
  for (const row of [street, zip, email]) near(row.left, name.left)
  near(apt.right, name.right)
  // Each width token is one size wherever it is used: md, xs.
  near(email.width, street.width)
  for (const xs of [number, apt, zip, city]) near(xs.width, zip.width)
  await expect(street.width).toBeGreaterThan(zip.width * 1.8)
}

/** The hairline under the page title runs the panel's full width, edge to edge; the title keeps the page padding. */
const headerRuled = async (canvasElement: HTMLElement) => {
  const page = canvasElement.querySelector<HTMLElement>('[data-slot="settings-page"]')
  const header = canvasElement.querySelector<HTMLElement>('[data-slot="settings-page-header"]')
  const title = header?.querySelector<HTMLElement>('h1')
  if (!page || !header || !title) throw new Error('No settings page header')
  await expect(getComputedStyle(header).borderBottomWidth).toBe('1px')
  const outer = page.getBoundingClientRect()
  const rule = header.getBoundingClientRect()
  near(rule.left, outer.left)
  near(rule.right, outer.right)
  near(rule.width, page.clientWidth)
  // The text itself stays on the content column, as far in as the page's own padding.
  near(
    title.getBoundingClientRect().left - rule.left,
    Number.parseFloat(getComputedStyle(page).paddingLeft),
  )
}

/** A danger zone is a calm red-edged box with red outline buttons, never a solid red block. */
const dangerZoneBoxed = async (canvasElement: HTMLElement, action: string) => {
  const zone = within(await within(canvasElement).findByRole('region', { name: 'Danger zone' }))
  const box = canvasElement.querySelector<HTMLElement>('[data-slot="danger-zone"]')
  if (!box) throw new Error('No danger zone box')
  await expect(getComputedStyle(box).borderTopWidth).toBe('1px')
  await expect(getComputedStyle(box).borderTopLeftRadius).not.toBe('0px')
  await expect(zone.getByRole('button', { name: action })).toHaveAttribute(
    'data-variant',
    'destructive-outline',
  )
}

/** The settings tabs in the top bar, with this page's tab marked. */
const tabMarked = async (canvasElement: HTMLElement, name: string) => {
  const tabs = within(await within(canvasElement).findByRole('navigation', { name: 'Views' }))
  await expect(tabs.getByRole('button', { name })).toHaveAttribute('aria-current', 'page')
}

export const Workspace: Story = {
  parameters: {
    nextjs: { navigation: { pathname: '/settings/workspace' } },
    msw: { handlers: screenHandlers },
  },
  render: () => <WorkspaceSettings />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('region', { name: 'Danger zone' })).toBeVisible()
    await sectionsAreBands(canvasElement)
    await headerRuled(canvasElement)
    await dangerZoneBoxed(canvasElement, 'Delete workspace')
  },
}

export const Account: Story = {
  parameters: {
    nextjs: { navigation: { pathname: '/account' } },
    msw: { handlers: [...accountHandlers, ...notificationHandlers, ...screenHandlers] },
  },
  render: () => <AccountSettings />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText('MacBook Pro')
    const memory = within(await canvas.findByRole('region', { name: 'Heidi memory' }))
    await expect(
      await memory.findByRole('switch', { name: 'Learn from my activity' }),
    ).toBeChecked()
    await expect(memory.getByText('You have no learned topics yet.')).toBeVisible()
    await expect(memory.queryByRole('radio')).toBeNull()
    await tabMarked(canvasElement, 'Account')
    await sectionsAreBands(canvasElement)
    await headerRuled(canvasElement)
    await dangerZoneBoxed(canvasElement, 'Delete account')
    // Grouped by what they do: two-factor right under the sign-in methods and passkeys; calendars and the
    // contract signature live on Scheduling and Documents.
    const titles = [...canvasElement.querySelectorAll('[data-slot="settings-section"] h2')].map(
      (title) => title.textContent,
    )
    await expect(titles.slice(titles.indexOf('Sign-in methods'), -1).slice(0, 3)).toEqual([
      'Sign-in methods',
      'Passkeys',
      'Two-factor authentication',
    ])
    await expect(canvas.queryByRole('region', { name: 'Your calendars' })).toBeNull()
    await expect(canvas.queryByRole('region', { name: 'Your signature for contracts' })).toBeNull()
    const sessions = within(canvas.getByRole('region', { name: 'Active sessions' }))
    // Each session's facts are separate items: the live one in green, an unknown place said plainly, the IP cut short.
    await expect(await sessions.findByText('Active now')).toHaveClass('text-success')
    await expect(sessions.getByText('Location unknown')).toBeVisible()
    await expect(sessions.getByText('Signed in 14 Sept 2026')).toBeVisible()
    const ip = sessions.getByText('2001:db8:5780:2180:8485:95c5:68f7:7430')
    await expect(ip.scrollWidth).toBeGreaterThan(ip.clientWidth)
    // Signing out everywhere else is a red outline button under the list, and asks first.
    const all = sessions.getByRole('button', { name: 'Sign out of all other sessions' })
    await expect(all).toHaveAttribute('data-variant', 'destructive-outline')
    await expect(all.closest('[data-slot="sessions-footer"]')).not.toBeNull()
    await userEvent.click(all)
    const confirm = await within(document.body).findByRole('dialog', {
      name: 'Sign out of all other sessions?',
    })
    await userEvent.click(within(confirm).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(confirm).not.toBeInTheDocument())
  },
}

/** Settings → Documents: your own signature for contracts made from quotes. */
export const DocumentSignature: Story = {
  parameters: {
    nextjs: { navigation: { pathname: '/settings/documents' } },
    msw: { handlers: [...accountMock, ...screenHandlers] },
  },
  beforeEach: () => resetAccountMock(),
  render: () => <DocumentSettingsPage />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const section = within(
      await canvas.findByRole('region', { name: 'Your signature for contracts' }),
    )
    await tabMarked(canvasElement, 'Documents')
    await headerRuled(canvasElement)
    await expect(section.getByText(/Only you see it here/)).toBeVisible()
    await expect(section.queryByRole('button', { name: 'Upload image' })).toBeNull()
    await userEvent.click(await section.findByRole('button', { name: 'Add signature' }))
    const dialog = within(
      await within(document.body).findByRole('dialog', { name: /^Adopt (your )?signature$/i }),
    )
    const draw = dialog.getByRole('button', { name: 'Draw' })
    const upload = dialog.getByRole('button', { name: 'Upload' })
    const type = dialog.getByRole('button', { name: 'Type' })
    await userEvent.click(draw)
    await expect(draw).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(type)
    await expect(type).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(upload)
    await expect(upload).toHaveAttribute('aria-pressed', 'true')
    await userEvent.upload(dialog.getByTestId('signature-upload-input'), await signaturePhoto())
    await expect(await dialog.findByRole('img', { name: 'Your signature' })).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Save signature' }))
    await expect(await section.findByRole('button', { name: 'Change signature' })).toBeEnabled()
    await userEvent.click(section.getByRole('button', { name: /^Remove$/ }))
    await expect(await section.findByRole('button', { name: 'Add signature' })).toBeEnabled()

    const place = section.getByRole('textbox', { name: /^Place/ })
    await waitFor(() => expect(place).toHaveValue('Zürich'))
    await expect(place).toHaveAttribute('autocomplete', 'address-level2')
    await expect(place).toHaveAttribute('data-1p-ignore')
    await expect(place).toHaveAttribute('data-lpignore', 'true')
    await userEvent.clear(place)
    await userEvent.type(place, 'Winterthur')
    await userEvent.tab()
    await waitFor(async () => {
      const response = await fetch('/api/v1/account/contract-signature')
      await expect(await response.json()).toMatchObject({ data: { place: 'Winterthur' } })
    })
    await userEvent.clear(place)
    await userEvent.tab()
    await waitFor(() => expect(place).toHaveValue('Zürich'))
  },
}

/** No passkeys: "Add passkey" is the empty state's one primary action, not a second button. */
export const AccountNoPasskeys: Story = {
  ...Account,
  parameters: {
    ...Account.parameters,
    msw: {
      handlers: [
        http.get('/api/v1/account/passkeys', () => HttpResponse.json({ data: [] })),
        ...accountHandlers,
        ...notificationHandlers,
        ...screenHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const section = within(await within(canvasElement).findByRole('region', { name: 'Passkeys' }))
    const empty = await section.findByText('No passkeys yet')
    const add = section.getAllByRole('button', { name: 'Add passkey' })
    await expect(add).toHaveLength(1)
    const slot = empty.closest('[data-slot="settings-empty"]')
    await expect(slot?.contains(add[0] ?? null)).toBe(true)
    await expect(add[0]).toHaveAttribute('data-variant', 'default')
  },
}

const passkey = (id: string, name: string) => ({
  id,
  name,
  created_at: '2026-10-02T00:00:00Z',
  last_used_at: null,
})

/** Passkeys listed: "Add passkey" sits once, under the list at its right end, not beside the title. */
export const AccountPasskeys: Story = {
  ...Account,
  parameters: {
    ...Account.parameters,
    msw: {
      handlers: [
        http.get('/api/v1/account/passkeys', () =>
          HttpResponse.json({
            data: [passkey('pk_1', 'MacBook Pro'), passkey('pk_2', 'iPhone 17')],
          }),
        ),
        ...accountHandlers,
        ...notificationHandlers,
        ...screenHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const region = await within(canvasElement).findByRole('region', { name: 'Passkeys' })
    const section = within(region)
    const list = await section.findByRole('list')
    await expect(within(list).getAllByRole('listitem')).toHaveLength(2)
    const add = section.getAllByRole('button', { name: 'Add passkey' })
    await expect(add).toHaveLength(1)
    const button = add[0]
    if (!button) throw new Error('no Add passkey')
    await expect(region.querySelector('header')?.contains(button)).toBe(false)
    await expect(
      list.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    const listBox = list.getBoundingClientRect()
    const buttonBox = button.getBoundingClientRect()
    await expect(buttonBox.top).toBeGreaterThanOrEqual(listBox.bottom)
    await expect(Math.abs(buttonBox.right - listBox.right)).toBeLessThan(2)
  },
}

/** Turning on 2FA: the QR code is the main step; the key (with copy) and the app link are the fallbacks. */
export const AccountTwoFactorSetup: Story = {
  ...Account,
  parameters: {
    ...Account.parameters,
    // The account mock: two-factor off, and a setup answer with a real otpauth URL.
    msw: {
      handlers: [...accountMock, ...accountHandlers, ...notificationHandlers, ...screenHandlers],
    },
  },
  beforeEach: resetAccountMock,
  play: async ({ canvasElement }) => {
    const region = await within(canvasElement).findByRole('region', {
      name: 'Two-factor authentication',
    })
    await userEvent.click(await within(region).findByRole('button', { name: 'Turn on' }))
    const dialog = within(
      await within(document.body).findByRole('dialog', {
        name: 'Turn on two-factor authentication',
      }),
    )
    const qr = await dialog.findByTestId('totp-qr')
    await expect(qr.tagName.toLowerCase()).toBe('svg')
    await expect(qr.querySelector('title')).toHaveTextContent('QR code for your authenticator app')
    await expect(qr.querySelectorAll('path').length).toBeGreaterThan(0)
    await expect(qr.getBoundingClientRect().width).toBeGreaterThan(150)
    const key = dialog.getByText('JBSW Y3DP EHPK 3PXP JBSW Y3DP EHPK 3PXP')
    // The dialog fades in.
    await waitFor(() => expect(key).toBeVisible())
    // The QR comes first; the fallbacks follow it.
    await expect(qr.compareDocumentPosition(key) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await expect(dialog.getByRole('button', { name: 'Copy key' })).toBeVisible()
    await expect(
      dialog.getByRole('link', { name: 'Open in an authenticator app on this device' }),
    ).toHaveAttribute(
      'href',
      expect.stringMatching(/^otpauth:\/\/totp\/Helvetly:.+issuer=Helvetly/),
    )
  },
}

export const AccountTwoFactorSetupDark: Story = {
  ...AccountTwoFactorSetup,
  parameters: { ...AccountTwoFactorSetup.parameters, dark: true },
}

/** Settings → Company: who the business is, with what issuing still needs. */
export const Company: Story = {
  parameters: {
    nextjs: { navigation: { pathname: '/settings/company' } },
    msw: {
      handlers: [
        http.get('/api/v1/invoice-settings', () =>
          HttpResponse.json({ data: sampleSettings({ iban: null }) }),
        ),
        ...screenHandlers,
      ],
    },
  },
  render: () => <CompanySettingsPage />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('region', { name: 'Company' })
    await tabMarked(canvasElement, 'Company')
    // A Swiss seller picks among the Swiss legal forms.
    await expect(canvas.getByLabelText(/^Legal form/)).toBeVisible()
    await sectionsAreBands(canvasElement)
    await formGridAligned(canvasElement)
    await headerRuled(canvasElement)
    // The readiness notice ends where the form grid ends, not at the panel's edge.
    const notice = canvasElement.querySelector<HTMLElement>('[data-slot="settings-notice"]')
    const name = canvas
      .getByRole('textbox', { name: /^Company name/ })
      .closest('[data-slot="form-field"]')
    if (!notice || !name) throw new Error('No readiness notice or company name')
    near(notice.getBoundingClientRect().right, name.getBoundingClientRect().right)
  },
}

/** Settings → Documents: shared defaults, payments, reminders and print. */
export const Documents: Story = {
  parameters: {
    nextjs: { navigation: { pathname: '/settings/documents' } },
    msw: {
      handlers: [
        http.get('/api/v1/invoice-settings', () =>
          HttpResponse.json({
            data: sampleSettings({
              intro: 'We invoice the following services:',
              footer: 'Payment within 30 days.',
            }),
          }),
        ),
        ...screenHandlers,
      ],
    },
  },
  render: () => <DocumentSettingsPage />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('region', { name: 'Numbering' })
    await tabMarked(canvasElement, 'Documents')
    const header = canvas.getByRole('region', { name: 'Header' })
    const footer = canvas.getByRole('region', { name: 'Footer' })
    await expect(header.nextElementSibling).toBe(footer)
    await expect(within(header).getByRole('textbox', { name: 'Intro text' })).toHaveValue(
      'We invoice the following services:',
    )
    await expect(within(header).getByText('34 / 800')).toBeInTheDocument()
    await sectionsAreBands(canvasElement)
    await headerRuled(canvasElement)
    await expect(canvas.queryByRole('region', { name: 'Company' })).toBeNull()
    await expect(canvas.getByRole('region', { name: 'Bank details' })).toBeVisible()
    await expect(canvas.getByRole('region', { name: 'Logo' })).toBeVisible()
    // Number format is a select with the next numbers behind an (i), not a wall of cards.
    const numbering = within(canvas.getByRole('region', { name: 'Numbering' }))
    await expect(numbering.queryAllByRole('radio')).toHaveLength(0)
    await expect(numbering.queryByRole('status', { name: 'Next numbers' })).toBeNull()
    await expect(numbering.getByRole('button', { name: 'Next numbers' })).toBeVisible()
    const format = numbering.getByRole('button', { name: /^Number format/ })
    const defaults = within(canvas.getByRole('region', { name: 'Defaults' }))
    const currency = defaults.getByRole('button', { name: /^Currency/ })
    // The format spans the row (placeholders on one line, a custom format beside the select); it starts where the
    // other fields do, and a preset's type codes change from the cog beside it.
    await expect(format.getBoundingClientRect().left).toBeCloseTo(
      currency.getBoundingClientRect().left,
      0,
    )
    await expect(numbering.getByRole('button', { name: 'Document type codes' })).toBeVisible()
    await expect(defaults.getByRole('switch', { name: 'Show phone in the footer' })).toBeChecked()
    await expect(defaults.getByRole('switch', { name: 'Show email in the footer' })).toBeChecked()
  },
}

/** Instalment reminders read as emails: chips of days after the due date and a timeline; the document language is a
 * flag select beside the currency, as tall and as wide. */
export const DocumentReminderEmails: Story = {
  parameters: {
    nextjs: { navigation: { pathname: '/settings/documents' } },
    msw: {
      handlers: [
        http.get('/api/v1/invoice-settings', () => HttpResponse.json({ data: sampleSettings() })),
        ...screenHandlers,
      ],
    },
  },
  render: () => <DocumentSettingsPage />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    const defaults = within(await canvas.findByRole('region', { name: 'Defaults' }))
    const language = defaults.getByRole('button', { name: /Document language/ })
    const currency = defaults.getByRole('button', { name: /Currency/ })
    const a = language.getBoundingClientRect()
    const b = currency.getBoundingClientRect()
    await expect(a.top).toBe(b.top)
    await expect(a.height).toBe(b.height)
    await expect(a.width).toBe(b.width)
    await expect(language).toHaveTextContent('Deutsch')
    await userEvent.click(language)
    await userEvent.click(await body.findByRole('option', { name: /Français/ }))
    await expect(language).toHaveTextContent('Français')

    const instalments = within(canvas.getByRole('region', { name: 'Instalments' }))
    await expect(
      instalments.getByRole('heading', { name: 'Instalment reminder emails' }),
    ).toBeVisible()
    await expect(instalments.getByRole('link', { name: 'Client emails' })).toBeVisible()
    const schedule = instalments.getByRole('status', { name: 'Reminder schedule' })
    await expect(schedule).toHaveTextContent('5 days before')
    await expect(schedule).toHaveTextContent('10 days after')
    const after = instalments.getByRole('textbox', { name: 'After the due date, if unpaid' })
    await userEvent.type(after, '20{Enter}')
    await expect(schedule).toHaveTextContent('20 days after')
    await expect(after).toBeDisabled()
    await userEvent.click(
      instalments.getByRole('button', { name: 'Remove the reminder 3 days after' }),
    )
    await expect(schedule).not.toHaveTextContent('3 days after')
    await expect(after).toBeEnabled()
  },
}

/** The company page's notes: VAT's "while it is off" note spans the whole card. */
export const CompanyNotes: Story = {
  parameters: {
    nextjs: { navigation: { pathname: '/settings/company' } },
    msw: {
      handlers: [
        http.get('/api/v1/invoice-settings', () =>
          HttpResponse.json({
            data: sampleSettings({ vat_registered: false, default_vat_mode: 'none' }),
          }),
        ),
        ...screenHandlers,
      ],
    },
  },
  render: () => <CompanySettingsPage />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const vat = await canvas.findByRole('region', { name: 'VAT' })
    const note = within(vat).getByRole('note', { name: 'Not registered for VAT' })
    const row = within(vat).getByText('Registered for VAT').closest('[data-slot="switch-row"]')
    await expect(row).not.toBeNull()
    await expect(note.getBoundingClientRect().left).toBe(row?.getBoundingClientRect().left)
    await expect(note.getBoundingClientRect().width).toBe(row?.getBoundingClientRect().width)
  },
}

/** The invoice page's notes: the dunning timeline spans the whole card and the revolut.me link is tried from an icon
 * button at the end of its input. */
export const DocumentNotes: Story = {
  parameters: {
    nextjs: { navigation: { pathname: '/settings/documents' } },
    msw: {
      handlers: [
        http.get('/api/v1/invoice-settings', () =>
          HttpResponse.json({
            data: sampleSettings({ revolut_enabled: true, revolut_username: 'anna-muster' }),
          }),
        ),
        ...screenHandlers,
      ],
    },
  },
  render: () => <DocumentSettingsPage />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const dunning = await canvas.findByRole('region', { name: 'Dunning' })
    const reminders = within(dunning).getByRole('list', { name: 'Reminders' })
    const dunningRow = within(dunning)
      .getByText('Default interest')
      .closest('[data-slot="switch-row"]')
    await expect(reminders.getBoundingClientRect().left).toBe(
      dunningRow?.getBoundingClientRect().left,
    )

    const bank = canvas.getByRole('region', { name: 'Bank details' })
    await expect(within(bank).getByText('Swiss IBAN')).toBeVisible()
    await expect(within(bank).queryByRole('button', { name: /Swiss IBAN/ })).toBeNull()
    await expect(within(bank).getByRole('button', { name: 'About IBAN' })).toBeVisible()
    const payment = canvas.getByRole('region', { name: 'Payment methods' })
    const test = within(payment).getByRole('link', { name: 'Test the link' })
    await expect(test).toHaveAttribute('href', 'https://revolut.me/anna-muster')
    await expect(test).toHaveAttribute('target', '_blank')
    await expect(within(payment).queryByText(/^Test revolut\.me/)).toBeNull()
    await userEvent.hover(test)
    await expect(
      await within(document.body).findByRole('tooltip', { name: /revolut\.me\/anna-muster/ }),
    ).toBeInTheDocument()
  },
}
