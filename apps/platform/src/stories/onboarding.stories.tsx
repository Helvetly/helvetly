import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { WelcomePage } from '@/components/onboarding/onboarding'
import type { Session } from '@/lib/api'
import type { HeidiUsage } from '@/lib/heidi'
import { aiConsent } from '@/mocks/ai-notice'
import { legalFormsHandler, sampleSettings } from '@/test/invoice-api'

import { storySession } from './screen-fixtures'

// After an email-code sign-up the account has no name yet; Google's sign-up brings one (WelcomeFromGoogle).
const session: Session = {
  ...storySession,
  user: { ...storySession.user, name: '' },
  onboarded: false,
  onboarding_terms_version: 'terms:2026-11-29,privacy:2026-11-29',
}
const settings = sampleSettings()
const usage = (available: boolean, granted = false): HeidiUsage => ({
  period: '2026-11',
  tokens_used: 0,
  tokens_included: null,
  tokens_purchased: 0,
  tokens_remaining: null,
  provider_available: available,
  consent: aiConsent(granted),
})

const meta = {
  title: 'Onboarding',
  // The welcome keeps a confirmed name in this browser; every story starts as a first visit.
  beforeEach: () => {
    localStorage.clear()
  },
  parameters: {
    layout: 'fullscreen',
    ownMain: true,
    nextjs: { navigation: { pathname: '/welcome' } },
    msw: {
      handlers: [
        http.get('/api/v1/session', () => HttpResponse.json(session)),
        http.get('/api/v1/auth/config', () =>
          HttpResponse.json({
            google: true,
            email: true,
            passkey: true,
            dev_codes: false,
            ai_available: false,
          }),
        ),
        http.get('/api/v1/heidi/usage', () => HttpResponse.json(usage(false))),
        http.patch('/api/v1/account', async ({ request }) => {
          const input = (await request.json()) as { name: string }
          return HttpResponse.json({ data: { ...session.user, name: input.name } })
        }),
        http.post('/api/v1/session/onboarded', () => new HttpResponse(null, { status: 204 })),
        http.get('/api/v1/invoice-settings', () => HttpResponse.json({ data: settings })),
        http.put('/api/v1/invoice-settings', () => HttpResponse.json({ data: settings })),
        legalFormsHandler,
      ],
    },
  },
  render: () => <WelcomePage session={session} />,
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const step = (canvasElement: HTMLElement, name: string) =>
  within(canvasElement).findByTestId(`onboarding-step-${name}`)
const next = async (canvasElement: HTMLElement, from: string, label: RegExp) => {
  const current = within(await step(canvasElement, from))
  const button = await current.findByRole('button', { name: label })
  // A step's button stays disabled while the previous step still saves.
  await waitFor(() => expect(button).toBeEnabled())
  await userEvent.click(button)
}

/** The first step asks what to call the person and goes on once the name is saved. */
const begin = async (canvasElement: HTMLElement, name = 'Anna Muster') => {
  const welcome = within(await step(canvasElement, 'welcome'))
  await userEvent.type(
    await welcome.findByRole('textbox', { name: /What should we call you/ }),
    name,
  )
  // A workspace that already has its own name starts with it; the sign-up placeholder starts blank.
  const workspace = await welcome.findByRole('textbox', { name: /Workspace name/ })
  if (!(workspace as HTMLInputElement).value) await userEvent.type(workspace, 'Muster Treuhand')
  await next(canvasElement, 'welcome', /Get started/)
}

export const Welcome: Story = {
  play: async ({ canvasElement }) => {
    const welcome = within(await step(canvasElement, 'welcome'))
    // Each step fades in.
    await waitFor(() =>
      expect(welcome.getByRole('heading', { name: 'Welcome to Helvetly' })).toBeVisible(),
    )
    // After an email-code sign-up the account has no name: the name input starts empty.
    await expect(welcome.getByRole('textbox', { name: /What should we call you/ })).toHaveValue('')
    // The brand word wears the marketing italic; the orb is gone.
    const brand = canvasElement.querySelector('h1 .accent')
    await expect(brand).toHaveTextContent('Helvetly')
    await expect(getComputedStyle(brand as Element).fontStyle).toBe('italic')
    await expect(canvasElement.querySelector('.heidi-orb-halo')).toBeNull()
    // Only the two questions: no feature list competing with them.
    await expect(welcome.queryAllByRole('listitem')).toHaveLength(0)
  },
}

export const WelcomeDark: Story = { ...Welcome, parameters: { dark: true } }

const googleSession: Session = {
  ...session,
  user: { ...session.user, name: 'Piotr Krajewski' },
  workspace: { ...session.workspace, name: 'My workspace' },
}

/** After a Google sign-up the first name and a workspace named after it are offered, both editable. */
export const WelcomeFromGoogle: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get('/api/v1/session', () => HttpResponse.json(googleSession)),
        ...meta.parameters.msw.handlers,
      ],
    },
  },
  render: () => <WelcomePage session={googleSession} />,
  play: async ({ canvasElement }) => {
    const welcome = within(await step(canvasElement, 'welcome'))
    const name = await welcome.findByRole('textbox', { name: /What should we call you/ })
    const workspace = welcome.getByRole('textbox', { name: /Workspace name/ })
    await expect(name).toHaveValue('Piotr')
    await expect(workspace).toHaveValue('Piotr’s workspace')
    await expect(welcome.getByRole('button', { name: /Get started/ })).toBeEnabled()
    // The workspace name follows the name until it is edited itself.
    await userEvent.clear(name)
    await userEvent.type(name, 'Peter')
    await expect(workspace).toHaveValue('Peter’s workspace')
    await userEvent.type(workspace, ' Zürich')
    await userEvent.type(name, 's')
    await expect(workspace).toHaveValue('Peter’s workspace Zürich')
  },
}

export const CompanyBankPreview: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get('/api/v1/banks/lookup', ({ request }) => {
          const matches = new URL(request.url).searchParams.get('iid') === '09000'
          return HttpResponse.json({
            data: matches ? { bank_name: 'PostFinance AG', bic: 'POFICHBEXXX' } : null,
          })
        }),
        ...meta.parameters.msw.handlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    await begin(canvasElement)
    const company = within(await step(canvasElement, 'company'))
    const iban = company.getByLabelText('IBAN')
    await waitFor(() => expect(iban).toBeEnabled())
    await userEvent.clear(iban)
    await userEvent.type(iban, 'CH58 0900 0000 0001 2345 6')
    await expect(await company.findByText('Detected from IBAN')).toBeVisible()
    await expect(company.getByLabelText('Bank name')).toHaveValue('PostFinance AG')
    await expect(company.getByLabelText('BIC / SWIFT')).toHaveValue('POFICHBEXXX')

    const preview = within(canvasElement).getByRole('complementary', { name: 'Invoice preview' })
    const payment = within(
      within(preview).getByRole('region', { name: /Bank.*angaben|Bank and payment details/ }),
    )
    await expect(payment.getByText('PostFinance AG')).toBeVisible()
    await expect(payment.getByText('POFICHBEXXX')).toBeVisible()
    await userEvent.clear(company.getByLabelText('Bank name'))
    await userEvent.type(company.getByLabelText('Bank name'), 'My clearing bank')
    await expect(payment.getByText('My clearing bank')).toBeVisible()
  },
}

/** An empty name stays on the first step with its error; nothing is saved. */
export const NameRequired: Story = {
  play: async ({ canvasElement }) => {
    const welcome = within(await step(canvasElement, 'welcome'))
    const input = await welcome.findByRole('textbox', { name: /What should we call you/ })
    await userEvent.click(welcome.getByRole('button', { name: /Get started/ }))
    await expect(input).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(input).toHaveFocus())
    await expect(welcome.getByText('Enter the name you’d like us to use.')).toBeVisible()
    await expect(canvasElement.querySelector('[data-testid="onboarding-step-company"]')).toBeNull()
  },
}

/** The account refuses the name: the input and its text stay, and the step does not advance. */
export const NameRefused: Story = {
  parameters: {
    msw: {
      handlers: [
        http.patch('/api/v1/account', () =>
          HttpResponse.json(
            {
              error: {
                code: 'validation_failed',
                message: 'Check the highlighted fields.',
                details: { fields: { name: 'Enter a name of up to 60 characters.' } },
              },
            },
            { status: 422 },
          ),
        ),
        ...meta.parameters.msw.handlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const welcome = within(await step(canvasElement, 'welcome'))
    const input = await welcome.findByRole('textbox', { name: /What should we call you/ })
    await userEvent.type(input, 'Anna')
    await userEvent.click(welcome.getByRole('button', { name: /Get started/ }))
    await expect(await welcome.findByText('Enter a name of up to 60 characters.')).toBeVisible()
    await expect(input).toHaveValue('Anna')
    await expect(canvasElement.querySelector('[data-testid="onboarding-step-company"]')).toBeNull()
  },
}

export const Company: Story = {
  play: async ({ canvasElement }) => {
    await begin(canvasElement)
    const company = within(await step(canvasElement, 'company'))
    const zip = company.getByLabelText(/^ZIP/)
    await waitFor(() => expect(zip).toBeEnabled())
    // Focusing a field leaves every field below it where it was.
    const iban = company.getByLabelText('IBAN')
    const before = iban.getBoundingClientRect().top
    await userEvent.click(zip)
    await expect(zip).toHaveFocus()
    await expect(iban.getBoundingClientRect().top).toBe(before)
  },
}

/** Bank details are their own block: IBAN across, bank and BIC side by side; a bad BIC stops the step, a good one is saved. */
const bankSent: Record<string, unknown>[] = []
export const CompanyBankDetails: Story = {
  parameters: {
    msw: {
      handlers: [
        http.put('/api/v1/invoice-settings', async ({ request }) => {
          bankSent.push((await request.json()) as Record<string, unknown>)
          return HttpResponse.json({ data: settings })
        }),
        ...meta.parameters.msw.handlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    bankSent.length = 0
    await begin(canvasElement)
    const company = within(await step(canvasElement, 'company'))
    await waitFor(() => expect(company.getByLabelText(/^ZIP/)).toBeEnabled())
    const bank = within(company.getByRole('region', { name: 'Bank details' }))
    await expect(bank.getByText(/so clients know where to pay/)).toBeVisible()
    const iban = bank.getByLabelText('IBAN')
    const name = bank.getByLabelText('Bank name')
    const bic = bank.getByLabelText('BIC / SWIFT')
    await expect(name).toHaveAttribute('placeholder', 'PostFinance AG')
    await expect(bic).toHaveAttribute('placeholder', 'POFICHBEXXX')
    const ibanBox = iban.getBoundingClientRect()
    const nameBox = name.getBoundingClientRect()
    const bicBox = bic.getBoundingClientRect()
    await expect(Math.round(nameBox.top)).toBe(Math.round(bicBox.top))
    await expect(Math.round(nameBox.height)).toBe(Math.round(bicBox.height))
    await expect(ibanBox.width).toBeGreaterThan(nameBox.width + bicBox.width)
    await expect(bank.getByRole('button', { name: 'About BIC / SWIFT' })).toBeVisible()

    await userEvent.clear(iban)
    await userEvent.type(iban, 'ch9300762011623852957')
    await userEvent.type(name, 'UBS Switzerland AG')
    await userEvent.type(bic, 'ubs')
    await userEvent.click(company.getByRole('button', { name: /Continue/ }))
    await waitFor(() => expect(bic).toHaveAttribute('aria-invalid', 'true'))
    await expect(bank.getByText(/BIC of 8 or 11 characters/)).toBeVisible()
    await expect(bankSent).toHaveLength(0)

    await userEvent.type(bic, 'wchzh80a')
    await expect(iban).toHaveValue('CH93 0076 2011 6238 5295 7')
    await next(canvasElement, 'company', /Continue/)
    await within(await step(canvasElement, 'logo')).findByRole('heading', { level: 1 })
    await expect(bankSent.at(-1)).toMatchObject({
      iban: 'CH9300762011623852957',
      bank_name: 'UBS Switzerland AG',
      bic: 'UBSWCHZH80A',
    })
  },
}

/** A new workspace: the company step has no way past it until the required details are in. */
/** A long step scrolls on its own: the page and the preview stay put, the bottom stays reachable. */
export const CompanyScroll: Story = {
  // The whole page, as in the app: no story padding around it.
  parameters: { bare: true },
  play: async ({ canvasElement }) => {
    await begin(canvasElement)
    const company = within(await step(canvasElement, 'company'))
    await waitFor(() => expect(company.getByLabelText(/^ZIP/)).toBeEnabled())
    const scroller = (await step(canvasElement, 'company')).closest<HTMLElement>(
      'main',
    )!.parentElement!
    const preview = canvasElement.querySelector('aside')!
    const doc = document.documentElement
    await expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight)
    await expect(doc.scrollHeight).toBeLessThanOrEqual(window.innerHeight)
    const before = preview.getBoundingClientRect().top
    scroller.scrollTop = scroller.scrollHeight
    await waitFor(() => expect(scroller.scrollTop).toBeGreaterThan(0))
    await expect(preview.getBoundingClientRect().top).toBe(before)
    await expect(doc.scrollTop).toBe(0)
    const button = company.getByRole('button', { name: /Continue/ })
    await expect(button).toBeVisible()
    const box = button.getBoundingClientRect()
    await expect(box.bottom).toBeLessThanOrEqual(scroller.getBoundingClientRect().bottom + 1)
    await next(canvasElement, 'company', /Continue/)
    const logo = within(await step(canvasElement, 'logo'))
    await waitFor(() => expect(logo.getByRole('heading', { level: 1 })).toHaveFocus())
    await expect(scroller.scrollTop).toBe(0)
  },
}

export const CompanyRequired: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get('/api/v1/invoice-settings', () =>
          HttpResponse.json({
            data: sampleSettings({
              seller: {
                ...settings.seller,
                name: '',
                street: '',
                street_number: '',
                apt: null,
                zip: '',
                city: '',
              },
            }),
          }),
        ),
        ...meta.parameters.msw.handlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    await begin(canvasElement)
    const company = within(await step(canvasElement, 'company'))
    await waitFor(() => expect(company.getByLabelText(/Company name/)).toBeEnabled())
    await expect(company.queryByRole('button', { name: /do it later|Skip/ })).toBeNull()
    await userEvent.click(company.getByRole('button', { name: /Continue/ }))
    const name = await company.findByLabelText(/Company name/)
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await waitFor(() => expect(name).toHaveFocus())
    await expect(company.getByLabelText(/Apt \/ suite/)).not.toHaveAttribute('aria-invalid')
    // Each field says what to enter, and every empty one shows an example of its own.
    await expect(
      company.getByText('Enter your company’s name as it should appear on invoices.'),
    ).toBeVisible()
    await expect(company.getByText('Enter the street of your business address.')).toBeVisible()
    await expect(name).toHaveAttribute('placeholder', 'Muster Design GmbH')
    await expect(company.getByLabelText(/^ZIP/)).toHaveAttribute('placeholder', '8001')
    await expect(canvasElement.querySelector('[data-testid="onboarding-step-logo"]')).toBeNull()
  },
}

export const CompanyRequiredDark: Story = {
  ...CompanyRequired,
  parameters: { ...CompanyRequired.parameters, dark: true },
}

/** A filled field is checked when it is left: a short ZIP and a UID missing digits say what they should look like. */
export const CompanyFormatErrors: Story = {
  ...CompanyRequired,
  play: async ({ canvasElement }) => {
    await begin(canvasElement)
    const company = within(await step(canvasElement, 'company'))
    const zip = company.getByLabelText(/^ZIP/)
    await waitFor(() => expect(zip).toBeEnabled())
    // Tabbing through an empty field is quiet.
    await userEvent.click(company.getByLabelText(/^Street/))
    await userEvent.tab()
    await expect(company.getByLabelText(/^Street/)).not.toHaveAttribute('aria-invalid')
    await userEvent.type(zip, '80')
    await userEvent.tab()
    await expect(zip).toHaveAttribute('aria-invalid', 'true')
    await expect(company.getByText('Enter a Swiss ZIP code like 8001.')).toBeVisible()
    const vat = company.getByRole('switch', { name: /Registered for VAT/ })
    if (vat.getAttribute('aria-checked') !== 'true') await userEvent.click(vat)
    const uid = await company.findByLabelText(/^UID number/)
    await userEvent.clear(uid)
    await userEvent.type(uid, '123')
    await userEvent.tab()
    await expect(uid).toHaveAttribute('aria-invalid', 'true')
    await expect(company.getByText('A UID has 9 digits, like 123.456.789.')).toBeVisible()
    // Typing again clears the field's error.
    await userEvent.type(zip, '01')
    await expect(zip).not.toHaveAttribute('aria-invalid')
  },
}

export const CompanyFormatErrorsDark: Story = {
  ...CompanyFormatErrors,
  parameters: { ...CompanyRequired.parameters, dark: true },
}

/** A new workspace still called "My workspace": its name is asked for here, blank and required, and never taken from the company. */
const newWorkspace: Session = {
  ...session,
  workspace: { ...session.workspace, name: 'My workspace' },
}

export const WorkspaceNameRequired: Story = {
  render: () => <WelcomePage session={newWorkspace} />,
  play: async ({ canvasElement }) => {
    const welcome = within(await step(canvasElement, 'welcome'))
    const workspace = await welcome.findByRole('textbox', { name: /Workspace name/ })
    await expect(workspace).toHaveValue('')
    await userEvent.type(
      welcome.getByRole('textbox', { name: /What should we call you/ }),
      'Anna Muster',
    )
    await userEvent.click(welcome.getByRole('button', { name: /Get started/ }))
    await waitFor(() => expect(workspace).toHaveAttribute('aria-invalid', 'true'))
    await expect(
      welcome.getAllByText('Enter your workspace name. You can change it later.').length,
    ).toBeGreaterThan(0)
  },
}

export const WorkspaceNameRequiredDark: Story = {
  ...WorkspaceNameRequired,
  parameters: { ...WorkspaceNameRequired.parameters, dark: true },
}

/** The account name is saved but the workspace name is refused: both typed values stay and the reason shows. */
export const WorkspaceNameRefused: Story = {
  render: () => <WelcomePage session={newWorkspace} />,
  parameters: {
    msw: {
      handlers: [
        http.patch('/api/v1/workspace', () =>
          HttpResponse.json(
            { error: { code: 'invalid_request', message: 'That workspace name is taken.' } },
            { status: 400 },
          ),
        ),
        ...meta.parameters.msw.handlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const welcome = within(await step(canvasElement, 'welcome'))
    const workspace = await welcome.findByRole('textbox', { name: /Workspace name/ })
    await userEvent.type(
      welcome.getByRole('textbox', { name: /What should we call you/ }),
      'Anna Muster',
    )
    await userEvent.type(workspace, 'Muster Treuhand')
    await userEvent.click(welcome.getByRole('button', { name: /Get started/ }))
    await expect(await welcome.findByText('That workspace name is taken.')).toBeVisible()
    await expect(workspace).toHaveValue('Muster Treuhand')
    await expect(welcome.getByRole('textbox', { name: /What should we call you/ })).toHaveValue(
      'Anna Muster',
    )
  },
}

export const TermsRequired: Story = {
  play: async ({ canvasElement }) => {
    await begin(canvasElement)
    const company = within(await step(canvasElement, 'company'))
    await waitFor(() =>
      expect(company.getByRole('heading', { name: 'Your company' })).toBeVisible(),
    )
    await next(canvasElement, 'company', /Continue/)
    await next(canvasElement, 'logo', /^Continue/)
    await next(canvasElement, 'preferences', /Continue/)
    const done = within(await step(canvasElement, 'done'))
    await expect(done.getByRole('heading', { name: 'One last step' })).toBeVisible()
    await expect(done.getByText('Accept both to finish setup.')).toBeVisible()
    // what Helvetly does sits above the terms until they are accepted
    await expect(
      within(done.getByRole('list', { name: 'What Helvetly does for you' })).getAllByRole(
        'listitem',
      ),
    ).toHaveLength(3)
    await expect(done.queryByText('Your company is ready to issue invoices')).toBeNull()
    await Promise.all(
      [/Add your first client/, /Create an invoice/, /Go to the dashboard/].map((name) =>
        expect(done.getByRole('button', { name })).toBeDisabled(),
      ),
    )
  },
}

export const AllSteps: Story = {
  play: async (context) => {
    await TermsRequired.play?.(context)
    const done = within(await step(context.canvasElement, 'done'))
    await userEvent.click(done.getByRole('checkbox', { name: /I accept the Terms of Service/ }))
    await expect(done.getByRole('heading', { name: 'You’re all set, Anna Muster' })).toBeVisible()
    await expect(done.getByText('Your company is ready to issue invoices')).toBeVisible()
    await Promise.all(
      [/Add your first client/, /Create an invoice/].map((name) =>
        waitFor(() => expect(done.getByRole('button', { name })).toBeEnabled()),
      ),
    )
    // No AI on this server: neither the import nor Heidi is offered.
    await expect(done.queryByRole('button', { name: /Import your clients/ })).toBeNull()
    await expect(done.queryByRole('button', { name: /Ask Heidi/ })).toBeNull()
    await expect(done.getByRole('button', { name: /Go to the dashboard/ })).toBeEnabled()
  },
}

export const AllStepsDark: Story = { ...AllSteps, parameters: { dark: true } }

/** An IBAN still missing: a warning with its way out, and neutral tiles (none looks selected). */
const withoutIban = sampleSettings({ iban: null, is_complete: false, missing_fields: ['iban'] })
export const MissingIban: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get('/api/v1/invoice-settings', () => HttpResponse.json({ data: withoutIban })),
        http.put('/api/v1/invoice-settings', () => HttpResponse.json({ data: withoutIban })),
        ...meta.parameters.msw.handlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    await begin(canvasElement)
    await next(canvasElement, 'company', /Continue/)
    await next(canvasElement, 'logo', /^Continue/)
    await next(canvasElement, 'preferences', /Continue/)
    const done = within(await step(canvasElement, 'done'))
    const warning = within(await done.findByRole('status'))
    await expect(warning.getByText('Still needed to issue invoices')).toBeVisible()
    await expect(warning.getByText('IBAN')).toBeVisible()
    await expect(warning.getByRole('button', { name: 'Finish in Settings' })).toBeDisabled()
    await userEvent.click(done.getByRole('checkbox', { name: /I accept the Terms of Service/ }))
    await expect(warning.getByRole('button', { name: 'Finish in Settings' })).toBeVisible()
    // At rest the tiles look the same: the first one is not picked out.
    const tiles = [/Add your first client/, /Create an invoice/].map((name) =>
      done.getByRole('button', { name }),
    )
    await waitFor(() => expect(tiles[0]).toBeEnabled())
    const borders = tiles.map((tile) => getComputedStyle(tile).borderTopColor)
    await expect(new Set(borders).size).toBe(1)
  },
}

export const MissingIbanDark: Story = {
  ...MissingIban,
  parameters: { ...MissingIban.parameters, dark: true },
}

/** A real picture (300 × 200 unless told), drawn in the browser, so the cropper and the encoding run as for a person's file. */
async function logoFile(type = 'image/png', width = 300, height = 200) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('no 2d context')
  context.fillStyle = 'teal'
  context.fillRect(0, 0, width, height)
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type))
  if (!blob) throw new Error('no blob')
  return new File([blob], 'logo.png', { type })
}

const logoUploads: { path: string; type: string }[] = []
let workspaceLogoFails = true
const logoHandlers = [
  http.put('/api/v1/workspace/logo', async ({ request }) => {
    const file = (await request.formData()).get('file')
    logoUploads.push({ path: 'workspace', type: file instanceof File ? file.type : '' })
    if (workspaceLogoFails)
      return HttpResponse.json(
        { error: { code: 'internal', message: 'Storage is unavailable.' } },
        { status: 500 },
      )
    return HttpResponse.json({ data: { logo_url: '/api/v1/workspace/logo?v=1' } })
  }),
  ...meta.parameters.msw.handlers,
]

/** The logo step has both logos; choosing one opens its crop, and cancelling sends nothing. */
export const LogoCropCancel: Story = {
  parameters: { msw: { handlers: logoHandlers } },
  beforeEach: () => {
    logoUploads.length = 0
  },
  play: async ({ canvasElement }) => {
    await begin(canvasElement)
    await next(canvasElement, 'company', /Continue/)
    const logos = within(await step(canvasElement, 'logo'))
    await expect(logos.getByText('Document logo')).toBeVisible()
    await expect(logos.getByText('Workspace logo')).toBeVisible()
    const field = logos
      .getByTestId('workspace-logo')
      .querySelector<HTMLInputElement>('input[type=file]')
    if (!field) throw new Error('no file input')
    await userEvent.upload(field, await logoFile())
    const dialog = within(await within(document.body).findByRole('dialog', { name: 'Adjust logo' }))
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Use this logo' })).toBeEnabled())
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
    await expect(logoUploads).toHaveLength(0)
  },
}

/**
 * A picture already of the PDF logo box's shape (80 × 16.4 mm), here 800 × 164, fills the frame whole: saved
 * untouched, the same bytes the person picked.
 */
export const DocumentLogoWholePicture: Story = {
  parameters: {
    msw: {
      handlers: [
        http.put('/api/v1/invoice-settings/logo', async ({ request }) => {
          const file = (await request.formData()).get('file')
          logoUploads.push({
            path: 'document',
            type: file instanceof File ? `${file.type}:${file.size}` : '',
          })
          return HttpResponse.json({ data: settings })
        }),
        ...meta.parameters.msw.handlers,
      ],
    },
  },
  beforeEach: () => {
    logoUploads.length = 0
  },
  play: async ({ canvasElement }) => {
    await begin(canvasElement)
    await next(canvasElement, 'company', /Continue/)
    const logos = within(await step(canvasElement, 'logo'))
    const field = logos
      .getByTestId('logo-drop')
      .parentElement?.querySelector<HTMLInputElement>('input[type=file]')
    if (!field) throw new Error('no file input')
    const picked = await logoFile('image/png', 800, 164)
    await userEvent.upload(field, picked)
    const dialog = within(await within(document.body).findByRole('dialog', { name: 'Adjust logo' }))
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Use this logo' })).toBeEnabled())
    await userEvent.click(dialog.getByRole('button', { name: 'Use this logo' }))
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
    await expect(logoUploads).toEqual([{ path: 'document', type: `image/png:${picked.size}` }])
  },
}

/** A refused upload keeps the crop open with the reason; saving again retries it, and a success closes it. */
export const LogoUploadRetry: Story = {
  parameters: { msw: { handlers: logoHandlers } },
  beforeEach: () => {
    logoUploads.length = 0
    workspaceLogoFails = true
    return () => {
      workspaceLogoFails = true
    }
  },
  play: async ({ canvasElement }) => {
    await begin(canvasElement)
    await next(canvasElement, 'company', /Continue/)
    const logos = within(await step(canvasElement, 'logo'))
    const field = logos
      .getByTestId('workspace-logo')
      .querySelector<HTMLInputElement>('input[type=file]')
    if (!field) throw new Error('no file input')
    await userEvent.upload(field, await logoFile())
    const dialog = within(await within(document.body).findByRole('dialog', { name: 'Adjust logo' }))
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Use this logo' })).toBeEnabled())
    await userEvent.click(dialog.getByRole('button', { name: 'Use this logo' }))
    await expect(await dialog.findByRole('alert')).toHaveTextContent('Storage is unavailable.')
    workspaceLogoFails = false
    await userEvent.click(dialog.getByRole('button', { name: 'Retry' }))
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
    // Both attempts sent the square PNG the browser made, not the picked file.
    await expect(logoUploads).toEqual([
      { path: 'workspace', type: 'image/png' },
      { path: 'workspace', type: 'image/png' },
    ])
  },
}

const termsSaved: number[] = []

/** The payment terms: a custom number of days, refused above 365 with the error, then saved as typed. */
export const PaymentTermsCustom: Story = {
  parameters: {
    msw: {
      handlers: [
        http.put('/api/v1/invoice-settings', async ({ request }) => {
          const body = (await request.json()) as { default_terms_days: number }
          termsSaved.push(body.default_terms_days)
          return HttpResponse.json({
            data: { ...settings, default_terms_days: body.default_terms_days },
          })
        }),
        ...meta.parameters.msw.handlers,
      ],
    },
  },
  beforeEach: () => {
    termsSaved.length = 0
  },
  play: async ({ canvasElement }) => {
    await begin(canvasElement)
    await next(canvasElement, 'company', /Continue/)
    await next(canvasElement, 'logo', /^Continue/)
    const prefs = within(await step(canvasElement, 'preferences'))
    await expect(prefs.getByRole('radio', { name: '14 days' })).toBeChecked()
    await expect(prefs.getByRole('button', { name: 'Payment terms' })).toBeVisible()
    await userEvent.click(prefs.getByRole('radio', { name: 'Custom' }))
    const days = prefs.getByLabelText('Number of days')
    await userEvent.clear(days)
    await userEvent.type(days, '366')
    termsSaved.length = 0
    await userEvent.click(prefs.getByRole('button', { name: /Continue/ }))
    await expect(
      await prefs.findByText('Enter a whole number of days from 0 to 365.'),
    ).toBeVisible()
    await waitFor(() => expect(days).toHaveFocus())
    await expect(termsSaved).toHaveLength(0)
    await userEvent.clear(days)
    await userEvent.type(days, '45')
    await userEvent.click(prefs.getByRole('button', { name: /Continue/ }))
    await waitFor(() => expect(termsSaved).toEqual([45]))
  },
}

export const PaymentTermsCustomDark: Story = {
  ...PaymentTermsCustom,
  parameters: { ...PaymentTermsCustom.parameters, dark: true },
}

/** A save the server refuses: the step stays, with the reason in a danger callout above it. */
export const SaveError: Story = {
  parameters: {
    msw: {
      handlers: [
        http.put('/api/v1/invoice-settings', () =>
          HttpResponse.json(
            { error: { code: 'internal', message: 'The settings could not be saved.' } },
            { status: 500 },
          ),
        ),
        ...meta.parameters.msw.handlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    await begin(canvasElement)
    await next(canvasElement, 'company', /Continue/)
    const alert = await within(canvasElement).findByRole('alert')
    await expect(alert).toHaveAttribute('data-tone', 'danger')
    await expect(alert.querySelector('svg')).not.toBeNull()
    await expect(within(canvasElement).getByTestId('onboarding-step-company')).toBeVisible()
  },
}

export const SaveErrorDark: Story = {
  ...SaveError,
  parameters: { ...SaveError.parameters, dark: true },
}

/** Importing is no step of the welcome, AI or not: five steps; Documents and each list offer it. */
const aiHandlers = [
  http.get('/api/v1/auth/config', () =>
    HttpResponse.json({
      google: true,
      email: true,
      passkey: true,
      dev_codes: false,
      ai_available: true,
    }),
  ),
  http.get('/api/v1/heidi/usage', () => HttpResponse.json(usage(true, true))),
  ...meta.parameters.msw.handlers,
]

export const NoImportStep: Story = {
  parameters: { msw: { handlers: aiHandlers } },
  play: async ({ canvasElement }) => {
    await begin(canvasElement)
    await next(canvasElement, 'company', /Continue/)
    await next(canvasElement, 'logo', /^Continue/)
    await expect(within(canvasElement).getByText('Step 4 of 5')).toBeVisible()
    await next(canvasElement, 'preferences', /Continue/)
    const done = within(await step(canvasElement, 'done'))
    await done.findByRole('heading', { name: 'One last step' })
    await expect(canvasElement.querySelector('progress')).toHaveAttribute('max', '5')
    await expect(canvasElement.querySelector('[data-testid="onboarding-step-import"]')).toBeNull()
  },
}

/** The invoice defaults offer the number format, with this year's next number under it. */
export const NumberFormat: Story = {
  play: async ({ canvasElement }) => {
    await begin(canvasElement)
    await next(canvasElement, 'company', /Continue/)
    await next(canvasElement, 'logo', /^Continue/)
    const prefs = within(await step(canvasElement, 'preferences'))
    const year = new Date().getFullYear()
    await expect(await prefs.findByText(`Your next invoice: ${year}-001`)).toBeVisible()
    // One grid: the number format is as wide and as high as the language; the payment terms start the next row.
    const box = (id: string) => {
      const element = canvasElement.ownerDocument.getElementById(id)
      if (!element) throw new Error(`no #${id}`)
      return element.getBoundingClientRect()
    }
    const [language, format] = [box('onboarding-language'), box('onboarding-number-format')]
    await expect(format.width).toBeCloseTo(language.width, 0)
    await expect(format.height).toBeCloseTo(language.height, 0)
    await expect(format.left).toBeCloseTo(language.left, 0)
    const terms = prefs.getByRole('radio', { name: '14 days' }).closest('fieldset')
    if (!terms) throw new Error('no payment terms')
    await expect(terms.getBoundingClientRect().left).toBeCloseTo(language.left, 0)
    // Every option on one line.
    const heights = [...terms.querySelectorAll('label')].map((option) => option.offsetHeight)
    await expect(Math.max(...heights)).toBeLessThan(36)
    await userEvent.click(prefs.getByRole('button', { name: /Number format/ }))
    // The country's usual numbering is marked in the list, and only that one.
    const usual = await within(document.body).findByRole('option', {
      name: /Common in Switzerland/,
    })
    await expect(usual).toHaveTextContent(`${year}-001`)
    await expect(within(document.body).getAllByText('Common in Switzerland')).toHaveLength(1)
    await userEvent.click(
      await within(document.body).findByRole('option', { name: new RegExp(`RE-${year}-001`) }),
    )
    await expect(prefs.getByText(`Your next invoice: RE-${year}-001`)).toBeVisible()
  },
}

export const NumberFormatDark: Story = { ...NumberFormat, parameters: { dark: true } }
