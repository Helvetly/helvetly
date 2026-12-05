import { ThemeProvider } from '@helvetly/ui/components/theme-provider'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { delay, http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { portalDocuments, portalHandlers, portalSession } from '@/mocks/portal'
import { schedulingHandlers } from '@/mocks/scheduling'

import { PortalDocuments } from './portal-documents'
import { PortalEngagements } from './portal-engagements'
import { PortalInvoices } from './portal-invoices'
import { PortalOverview } from './portal-overview'
import { PortalProfile } from './portal-profile'
import { PortalShell } from './portal-shell'

const P = '/api/v1/public/portal'
const longClient = 'Muster Beratung und Treuhand AG with a fairly long name'
const longDocument = 'Mandate agreement 2026 signed version final-370d2faa.pdf'
const phone = {
  viewport: { options: { phone: { name: 'Phone', styles: { width: '390px', height: '844px' } } } },
}

// Long names from real data: nothing may push the page sideways.
const meta = {
  title: 'Portal/Shell',
  parameters: {
    ownMain: true,
    ...phone,
    msw: {
      handlers: [
        http.get(`${P}/session`, () =>
          HttpResponse.json({
            ...portalSession,
            client: { id: 'cli_1', name: longClient },
            clients: [
              { id: 'cli_1', name: longClient, workspace_name: 'Muster GmbH' },
              { id: 'cli_2', name: 'Keller AG', workspace_name: 'Beispiel Treuhand AG' },
            ],
          }),
        ),
        http.get(`${P}/documents`, () =>
          HttpResponse.json({
            data: [{ ...portalDocuments[0], name: longDocument }, ...portalDocuments.slice(1)],
          }),
        ),
        ...portalHandlers,
      ],
    },
  },
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const page = (children: ReactNode) => () => <PortalShell>{children}</PortalShell>

const longWorkspace = 'John Doe Consulting und Treuhand GmbH with a long registered name'
const shortWorkspace = 'John Doe Consult…'
const longEmail = 'anna.mueller-bernasconi.accounting@muster-beratung-treuhand.ch'

/** Desktop: the client's name and, muted under it, the address by its avatar on one pill that opens the account menu. */
export const Desktop: Story = {
  render: page(<PortalOverview />),
  parameters: {
    ...meta.parameters,
    msw: {
      handlers: [
        http.get(`${P}/session`, () =>
          HttpResponse.json({
            ...portalSession,
            email: longEmail,
            workspace: { ...portalSession.workspace, name: longWorkspace },
            client: { id: 'cli_1', name: longClient },
            clients: [
              { id: 'cli_1', name: longClient, workspace_name: 'Muster GmbH' },
              { id: 'cli_2', name: 'Keller AG', workspace_name: 'Beispiel Treuhand AG' },
            ],
          }),
        ),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('link', { name: 'Overview' })).toHaveAttribute(
      'aria-current',
      'page',
    )
    const account = canvas.getByRole('button', { name: /^Account menu/ })
    // A long name is cut short on the button, whole in its title; the address is its muted second line.
    const name = within(account).getByText(longClient)
    await expect(name).toBeVisible()
    await expect(name).toHaveAttribute('title', longClient)
    await expect(name.scrollWidth).toBeGreaterThan(name.clientWidth)
    await expect(within(account).getByText(longEmail)).toBeVisible()
    await expect(account.getBoundingClientRect().width).toBeLessThanOrEqual(256)
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
    const atRest = getComputedStyle(account).boxShadow

    await userEvent.click(account)
    const menu = await within(document.body).findByRole('menu')
    await waitFor(() => expect(within(menu).getByText('Switch client')).toBeVisible())
    await expect(within(menu).getByText(longEmail)).toBeVisible()
    await expect(within(menu).getByRole('menuitemradio', { name: /Keller AG/ })).toHaveTextContent(
      'Beispiel Treuhand AG',
    )
    await expect(within(menu).getByRole('menuitem', { name: 'Profile' })).toBeVisible()
    await expect(within(menu).getByRole('menuitem', { name: /^Language/ })).toHaveTextContent(
      'English',
    )
    await expect(within(menu).getByRole('menuitem', { name: 'Sign out' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(within(document.body).queryByRole('menu')).toBeNull())
    // Opened with the mouse: focus comes back to the button without the keyboard ring.
    await expect(account).toHaveFocus()
    await expect(getComputedStyle(account).boxShadow).toBe(atRest)
    // The header at rest for the visual baseline.
    account.blur()
  },
}

/**
 * The language row opens the product's language dialog (the one on the sign-in page), every language in it and the
 * current one pressed; the menu is gone by then. Escape closes it and gives focus back to the account button.
 */
export const LanguageDialog: Story = {
  render: page(<PortalOverview />),
  play: async ({ canvasElement }) => {
    const account = await within(canvasElement).findByRole('button', { name: /^Account menu/ })
    account.focus()
    await userEvent.keyboard('{Enter}')
    const menu = await within(document.body).findByRole('menu')
    const language = within(menu).getByRole('menuitem', { name: /^Language/ })
    await expect(language).toHaveTextContent('English')
    await userEvent.click(language)
    const dialog = await within(document.body).findByRole('dialog', { name: 'Change language' })
    await waitFor(() => expect(within(document.body).queryByRole('menu')).toBeNull())
    const options = within(dialog).getAllByRole('button', { pressed: false })
    await expect(options.map((option) => option.textContent)).toEqual(
      expect.arrayContaining(['Deutsch', 'Français', 'Italiano']),
    )
    await expect(within(dialog).getByRole('button', { name: 'English' })).toHaveAttribute(
      'aria-pressed',
      'true',
    )
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(account).toHaveFocus())
  },
}
export const LanguageDialogDark: Story = {
  ...LanguageDialog,
  parameters: { ...meta.parameters, dark: true },
}

// Its own storage key, so a story never changes the theme Storybook itself remembers.
const THEME_KEY = 'story-portal-theme'

/** Light / Dark / System in the account menu, as on the platform: a choice applies at once and is saved. */
export const ThemeSwitch: Story = {
  render: page(<PortalOverview />),
  decorators: [
    (Story) => {
      localStorage.removeItem(THEME_KEY)
      return (
        <ThemeProvider storageKey={THEME_KEY} hotkey={false}>
          <Story />
        </ThemeProvider>
      )
    },
  ],
  play: async ({ canvasElement }) => {
    const html = document.documentElement
    await userEvent.click(
      await within(canvasElement).findByRole('button', { name: /^Account menu/ }),
    )
    const menu = await within(document.body).findByRole('menu')
    const theme = within(menu).getByRole('group', { name: 'Theme' })
    await waitFor(() =>
      expect(within(theme).getByRole('menuitemradio', { name: 'System' })).toHaveAttribute(
        'aria-checked',
        'true',
      ),
    )
    await userEvent.click(within(theme).getByRole('menuitemradio', { name: 'Dark' }))
    await waitFor(() => expect(html).toHaveClass('dark'))
    await expect(localStorage.getItem(THEME_KEY)).toBe('dark')
    // Choosing a theme keeps the menu open, as on the platform.
    await expect(menu).toBeVisible()
    await userEvent.click(within(theme).getByRole('menuitemradio', { name: 'Light' }))
    await waitFor(() => expect(html).not.toHaveClass('dark'))
    await expect(localStorage.getItem(THEME_KEY)).toBe('light')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(menu).not.toBeInTheDocument())
  },
}

export const DesktopDark: Story = { ...Desktop, parameters: { ...Desktop.parameters, dark: true } }

/**
 * A synthetic hover event does not match CSS `:hover`, so every `:hover` selector also matches `[data-hover]` while the
 * callback runs, in place, keeping the cascade order.
 */
async function whileHovered(element: HTMLElement, read: () => Promise<void>) {
  const changed: [CSSStyleRule, string][] = []
  const visit = (rules: CSSRuleList) => {
    for (const rule of Array.from(rules)) {
      if (rule instanceof CSSStyleRule && rule.selectorText.includes(':hover')) {
        changed.push([rule, rule.selectorText])
        rule.selectorText = rule.selectorText.replaceAll(':hover', ':is(:hover, [data-hover])')
      }
      if ('cssRules' in rule && rule.cssRules instanceof CSSRuleList) visit(rule.cssRules)
    }
  }
  for (const sheet of Array.from(document.styleSheets)) visit(sheet.cssRules)
  // Without the colour transition the styles read are the hovered ones, not the first frame of the fade.
  element.style.transition = 'none'
  element.setAttribute('data-hover', '')
  try {
    await read()
  } finally {
    element.removeAttribute('data-hover')
    element.style.transition = ''
    for (const [rule, selector] of changed) rule.selectorText = selector
  }
}

/** A computed CSS colour (any syntax the browser returns) as sRGB through a canvas pixel. */
function rgb(colour: string) {
  const context = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
  context.fillStyle = colour
  context.fillRect(0, 0, 1, 1)
  const [r = 0, g = 0, b = 0] = context.getImageData(0, 0, 1, 1).data
  return [r, g, b]
}

function luminance(colour: string) {
  const [r = 0, g = 0, b = 0] = rgb(colour).map((v) => {
    const c = v / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

/** The WCAG contrast ratio of two colours. */
function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)]
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)
}

/** Hovering the active tab keeps its pill and its label's colour: the label never fades into the fill. */
export const ActiveTabHover: Story = {
  render: page(<PortalOverview />),
  play: async ({ canvasElement }) => {
    const active = await within(canvasElement).findByRole('link', { name: 'Overview' })
    await expect(active).toHaveAttribute('aria-current', 'page')
    const label = within(active).getByText('Overview')
    const rest = {
      text: getComputedStyle(label).color,
      fill: getComputedStyle(active).backgroundColor,
    }
    await expect(contrast(rest.text, rest.fill)).toBeGreaterThanOrEqual(4.5)
    await whileHovered(active, async () => {
      const text = getComputedStyle(label).color
      const fill = getComputedStyle(active).backgroundColor
      await expect(rgb(text)).toEqual(rgb(rest.text))
      await expect(rgb(fill)).toEqual(rgb(rest.fill))
      await expect(contrast(text, fill)).toBeGreaterThanOrEqual(4.5)
    })
  },
}

export const ActiveTabHoverDark: Story = {
  ...ActiveTabHover,
  parameters: { ...meta.parameters, dark: true },
}

async function fitsThePhone(canvasElement: HTMLElement, text: string) {
  await within(canvasElement).findAllByText(text)
  await expect(window.innerWidth).toBe(390)
  await waitFor(() =>
    expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth),
  )
  // The tabs sit in a bar at the bottom of the screen.
  const nav = within(canvasElement).getByRole('navigation', { name: 'Portal' })
  await expect(Math.round(nav.getBoundingClientRect().bottom)).toBe(window.innerHeight)
  const links = within(nav).getAllByRole('link')
  await expect(Math.round(links.at(-1)!.getBoundingClientRect().right)).toBe(window.innerWidth)
}

const onPhone = (render: Story['render'], text: string): Story => ({
  render,
  globals: { viewport: { value: 'phone' } },
  play: ({ canvasElement }) => fitsThePhone(canvasElement, text),
})
const dark = (story: Story): Story => ({ ...story, parameters: { ...meta.parameters, dark: true } })

/** On a phone the account button is the avatar alone; its tooltip names the client. */
export const OverviewPhone: Story = {
  ...onPhone(page(<PortalOverview />), longDocument),
  play: async ({ canvasElement }) => {
    await fitsThePhone(canvasElement, longDocument)
    const account = within(canvasElement).getByRole('button', { name: /^Account menu/ })
    await expect(within(account).getByText(longClient)).not.toBeVisible()
    await expect(account.getBoundingClientRect().width).toBe(44)
  },
}
export const OverviewPhoneDark = dark(OverviewPhone)

/** A phone with long supplier and client names: the supplier's name is cut by the width, the avatar stays round. */
export const LongNamesPhone: Story = {
  render: page(<PortalOverview />),
  globals: { viewport: { value: 'phone' } },
  parameters: {
    ...meta.parameters,
    msw: {
      handlers: [
        http.get(`${P}/session`, () =>
          HttpResponse.json({
            ...portalSession,
            workspace: { ...portalSession.workspace, name: longWorkspace },
            client: { id: 'cli_1', name: longClient },
          }),
        ),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    await fitsThePhone(canvasElement, 'Amount due')
    const name = within(canvasElement).getByLabelText(longWorkspace)
    await expect(name).toHaveTextContent(shortWorkspace)
    const account = within(canvasElement).getByRole('button', { name: /^Account menu/ })
    await expect(account.getBoundingClientRect().width).toBe(44)
    await expect(name.getBoundingClientRect().right).toBeLessThan(
      account.getBoundingClientRect().left,
    )
  },
}
export const LongNamesPhoneDark: Story = {
  ...LongNamesPhone,
  parameters: { ...LongNamesPhone.parameters, dark: true },
}

export const InvoicesPhone: Story = {
  ...onPhone(page(<PortalInvoices />), 'Open the invoice PDF for payment details.'),
  play: async ({ canvasElement }) => {
    await fitsThePhone(canvasElement, 'Open the invoice PDF for payment details.')
    // The number keeps one line next to its amount and PDF icon.
    const number = within(canvasElement).getByText(`${new Date().getFullYear()}-014`)
    await expect(number.getBoundingClientRect().height).toBeLessThan(24)
  },
}
export const InvoicesPhoneDark = dark(InvoicesPhone)

export const EngagementsPhone = onPhone(page(<PortalEngagements />), 'Support retainer')
export const EngagementsPhoneDark = dark(EngagementsPhone)

export const DocumentsPhone = onPhone(page(<PortalDocuments />), longDocument)
export const DocumentsPhoneDark = dark(DocumentsPhone)

export const ProfilePhone = onPhone(page(<PortalProfile />), 'Tax IDs')
export const ProfilePhoneDark = dark(ProfilePhone)

/** Tablet width, long supplier name: shown once, cut by the width beside the tabs, and its tooltip has all of it. */
export const LongWorkspaceName: Story = {
  render: page(<PortalOverview />),
  globals: { viewport: { value: 'tablet' } },
  parameters: {
    ...meta.parameters,
    viewport: {
      options: { tablet: { name: 'Tablet', styles: { width: '820px', height: '900px' } } },
    },
    msw: {
      handlers: [
        http.get(`${P}/session`, () =>
          HttpResponse.json({
            ...portalSession,
            workspace: { ...portalSession.workspace, name: longWorkspace },
          }),
        ),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    // Once, cut after 16 characters with an ellipsis; the whole name is its accessible name and tooltip.
    const name = await canvas.findByLabelText(longWorkspace)
    await expect(name).toHaveTextContent(shortWorkspace)
    await expect(
      canvasElement.querySelector('header')?.textContent?.split(shortWorkspace),
    ).toHaveLength(2)
    const nav = canvas.getByRole('navigation', { name: 'Portal' })
    await expect(name.getBoundingClientRect().right).toBeLessThanOrEqual(
      nav.getBoundingClientRect().left,
    )
    await expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth)
    await userEvent.hover(name)
    await expect(await within(document.body).findByRole('tooltip')).toHaveTextContent(longWorkspace)
  },
}
export const LongWorkspaceNameDark: Story = {
  ...LongWorkspaceName,
  parameters: { ...LongWorkspaceName.parameters, dark: true },
}

/**
 * A 2000px screen: the header spans the whole width, the supplier at its left edge, the account menu at its right and
 * the pills in the true centre of the viewport; the page below is one centred frame. A click on a tab leaves no focus
 * box; the keyboard still gets the ring.
 */
export const WideScreen: Story = {
  render: page(<PortalOverview />),
  globals: { viewport: { value: 'wide' } },
  parameters: {
    ...meta.parameters,
    bare: true,
    viewport: { options: { wide: { name: 'Wide', styles: { width: '2000px', height: '900px' } } } },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const overview = await canvas.findByRole('link', { name: 'Overview' })
    const row = canvasElement.querySelector('header > div')!.getBoundingClientRect()
    const main = canvasElement.querySelector('main')!.getBoundingClientRect()
    const nav = canvas.getByRole('navigation', { name: 'Portal' }).getBoundingClientRect()
    // The header row spans the viewport; the page is one centred frame below it.
    await expect(row.left).toBe(0)
    await expect(Math.round(row.width)).toBe(window.innerWidth)
    await expect(main.width).toBeLessThan(window.innerWidth)
    await expect(Math.abs(main.left - (window.innerWidth - main.right))).toBeLessThanOrEqual(1)
    // The pills sit in the true centre of the viewport, not just between brand and account.
    await expect(Math.abs((nav.left + nav.right) / 2 - window.innerWidth / 2)).toBeLessThanOrEqual(
      2,
    )
    // The brand is pinned left and the account right, at the row's padding.
    const brand = canvasElement
      .querySelector('header > div > :first-child')!
      .getBoundingClientRect()
    const account = canvas.getByRole('button', { name: /^Account menu/ }).getBoundingClientRect()
    await expect(brand.left).toBeLessThan(40)
    await expect(window.innerWidth - account.right).toBeLessThan(40)
    // The active page is a filled pill with its label; the others are round icon buttons named by their label.
    await expect(overview).toHaveTextContent('Overview')
    await expect(getComputedStyle(overview).backgroundColor).not.toBe('rgba(0, 0, 0, 0)')

    await userEvent.click(overview)
    await expect(overview).not.toHaveFocus()
    await expect(getComputedStyle(overview).boxShadow).not.toMatch(/inset/)
    overview.focus()
    await userEvent.tab()
    const invoices = canvas.getByRole('link', { name: 'Invoices' })
    await expect(invoices).toHaveFocus()
    await expect(getComputedStyle(invoices).boxShadow).toMatch(/inset/)
  },
}
export const WideScreenDark: Story = {
  ...WideScreen,
  parameters: { ...WideScreen.parameters, dark: true },
}

/**
 * The header stands on the page's own background with no line at the top, and gets a hairline once the page passes
 * under it; it stays at the top.
 */
export const ScrolledHeader: Story = {
  render: page(<PortalOverview />),
  parameters: Desktop.parameters,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('region', { name: 'Important now' })
    // Every section loaded, so the page has its full height before it scrolls.
    await canvas.findByText('Website maintenance · 125% used')
    await within(await canvas.findByRole('region', { name: 'Recently shared' })).findAllByRole(
      'listitem',
    )
    const header = canvasElement.querySelector('header')!
    await expect(header).not.toHaveAttribute('data-scrolled')
    await expect(getComputedStyle(header).borderBottomColor).toBe('rgba(0, 0, 0, 0)')
    // Let a frame see the page at the top first: the story before this one may have left it scrolled exactly as
    // far, and Chromium fires no scroll event when a frame finds the same offset as the last one.
    await new Promise((resolve) => requestAnimationFrame(resolve))
    // Well short of the end of the page, so every renderer stops at the same place.
    window.scrollTo(0, 120)
    await waitFor(() => expect(header).toHaveAttribute('data-scrolled'))
    await waitFor(() =>
      expect(getComputedStyle(header).borderBottomColor).not.toBe('rgba(0, 0, 0, 0)'),
    )
    // The content goes under the header, which stays at the top.
    await expect(header.getBoundingClientRect().top).toBe(0)
  },
}
export const ScrolledHeaderDark: Story = {
  ...ScrolledHeader,
  parameters: { ...Desktop.parameters, dark: true },
}

/** A workspace with Scheduling: the Sessions tab joins the bar, five across on a phone without pushing sideways. */
export const WithSessions: Story = {
  render: page(<PortalOverview />),
  parameters: {
    msw: { handlers: [...schedulingHandlers, ...meta.parameters.msw.handlers] },
  },
  globals: { viewport: { value: 'phone' } },
  play: async ({ canvasElement }) => {
    const nav = await within(canvasElement).findByRole('navigation', { name: 'Portal' })
    const tab = await within(nav).findByRole('link', { name: 'Sessions' })
    await expect(tab).toHaveAttribute('href', '/sessions/')
    await expect(within(nav).getAllByRole('link')).toHaveLength(5)
    await expect(await within(canvasElement).findByText(/^You have a session /)).toBeVisible()
    await waitFor(() =>
      expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(window.innerWidth),
    )
  },
}

export const SessionLoading: Story = {
  parameters: {
    msw: {
      handlers: [http.get(`${P}/session`, () => delay('infinite')), ...portalHandlers],
    },
  },
  render: page(<p>Private page</p>),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const loading = await canvas.findByRole('status', { name: 'Loading' })
    await waitFor(() => expect(loading).toBeVisible())
    await expect(canvas.queryByRole('status', { name: 'Read-only preview' })).toBeNull()
    await expect(canvas.queryByText('Private page')).toBeNull()
  },
}

export const SessionRetry: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(`${P}/session`, () => new HttpResponse(null, { status: 503 }), { once: true }),
        ...portalHandlers,
      ],
    },
  },
  render: page(<p>Private page</p>),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const error = await canvas.findByRole('alert')
    await expect(canvas.queryByText('Private page')).toBeNull()
    await userEvent.click(within(error).getByRole('button', { name: /Try again/ }))
    await expect(await canvas.findByText('Private page')).toBeVisible()
  },
}
