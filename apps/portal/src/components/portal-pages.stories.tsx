import { setCsrfToken } from '@helvetly/ui/lib/http'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import type { ReactNode } from 'react'
import { expect, waitFor, within } from 'storybook/test'

import type { ClientSession } from '@/lib/scheduling'
import { portalHandlers, portalInvoices, portalSession } from '@/mocks/portal'
import { oneOffSessions, schedulingHandlers, tomorrowSession } from '@/mocks/scheduling'

import { PortalDocuments } from './portal-documents'
import { PortalEngagements } from './portal-engagements'
import { PortalInvoices } from './portal-invoices'
import { PortalOverview } from './portal-overview'
import { PortalProfile } from './portal-profile'
import { PortalSessions } from './portal-sessions'
import { PortalShell } from './portal-shell'

// The portal's screens in its real shell, in light, dark and on a 390px phone, for visual review
// and `scripts/screens.mjs` (the platform's are under "Pages/…" in its own Storybook).
const meta = {
  title: 'Pages/Portal',
  beforeEach: () => setCsrfToken(portalSession.csrf_token),
  parameters: {
    layout: 'fullscreen',
    ownMain: true,
    bare: true,
    msw: { handlers: portalHandlers },
    viewport: {
      options: {
        desktop: { name: 'Desktop', styles: { width: '1440px', height: '900px' } },
        phone: { name: 'Phone', styles: { width: '390px', height: '844px' } },
      },
    },
  },
  globals: { viewport: { value: 'desktop' } },
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const screen = (pathname: string, page: ReactNode, ...texts: string[]): Story => ({
  parameters: { nextjs: { navigation: { pathname } } },
  render: () => <PortalShell>{page}</PortalShell>,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await waitFor(
      () => {
        for (const text of texts)
          expect(canvas.getAllByText(text).some((node) => node.checkVisibility())).toBe(true)
      },
      { timeout: 8000 },
    )
    // One frame for every page: the content fills the shared container, centred, never a column of its own.
    const main = canvasElement.querySelector('main')!
    const box = main.getBoundingClientRect()
    await expect(box.width).toBeLessThanOrEqual(1152)
    await expect(Math.abs(box.left - (window.innerWidth - box.right))).toBeLessThanOrEqual(1)
    const style = getComputedStyle(main)
    const inner = box.width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    const content = main.firstElementChild!.getBoundingClientRect()
    await expect(Math.round(content.width)).toBe(Math.round(inner))
    await expect(Math.round(content.left)).toBe(
      Math.round(box.left + parseFloat(style.paddingLeft)),
    )
    // No date line above the title; the subtitle is one line from `sm` up.
    await expect(main.querySelector('h1')?.previousElementSibling ?? null).toBeNull()
    const subtitle = main.querySelector<HTMLElement>('[data-page-subtitle]')
    if (subtitle && window.innerWidth >= 640)
      await expect(subtitle.getBoundingClientRect().height).toBeLessThanOrEqual(
        parseFloat(getComputedStyle(subtitle).lineHeight) + 1,
      )
    // From `md` up the pills sit in the true centre of the viewport.
    const nav = canvasElement.querySelector('nav')!.getBoundingClientRect()
    if (window.innerWidth >= 768)
      await expect(
        Math.abs((nav.left + nav.right) / 2 - window.innerWidth / 2),
      ).toBeLessThanOrEqual(2)
  },
})
const dark = (story: Story): Story => ({
  ...story,
  parameters: { ...story.parameters, dark: true },
})
const phone = (story: Story): Story => ({ ...story, globals: { viewport: { value: 'phone' } } })

export const Overview = screen('/', <PortalOverview />, 'Contract.pdf')
export const OverviewDark = dark(Overview)
export const OverviewPhone = phone(Overview)

const P = '/api/v1/public/portal'
const paidOnly = http.get(`${P}/invoices`, () =>
  HttpResponse.json({ data: portalInvoices.filter((i) => i.status === 'paid') }),
)
const noSignatures = http.get(`${P}/signatures`, () => HttpResponse.json({ data: [] }))
const upcoming = (list: ClientSession[]) =>
  http.get(`${P}/scheduling/occurrences`, ({ request }) =>
    HttpResponse.json({
      data: new URL(request.url).searchParams.get('when') === 'past' ? [] : list,
    }),
  )

/** Nothing pending: "Nothing due" among the figures and one friendly line with the next session. */
export const OverviewNothingDue: Story = {
  ...screen('/', <PortalOverview />, 'All set — nothing needs your attention'),
  parameters: {
    nextjs: { navigation: { pathname: '/' } },
    msw: {
      handlers: [
        paidOnly,
        noSignatures,
        upcoming([oneOffSessions[2]!]),
        ...schedulingHandlers,
        ...portalHandlers,
      ],
    },
  },
}
export const OverviewNothingDueDark = dark(OverviewNothingDue)
export const OverviewNothingDuePhone = phone(OverviewNothingDue)

/** A session tomorrow with its Zoom meeting already made, among an invoice due and a document to sign. */
export const OverviewSessionTomorrow: Story = {
  ...screen('/', <PortalOverview />, 'zoom.us/j/81234567890'),
  parameters: {
    nextjs: { navigation: { pathname: '/' } },
    msw: { handlers: [upcoming([tomorrowSession]), ...schedulingHandlers, ...portalHandlers] },
  },
}
export const OverviewSessionTomorrowDark = dark(OverviewSessionTomorrow)
export const OverviewSessionTomorrowPhone = phone(OverviewSessionTomorrow)

export const Invoices = screen('/invoices', <PortalInvoices />, `${new Date().getFullYear()}-014`)
export const InvoicesDark = dark(Invoices)
export const InvoicesPhone = phone(Invoices)

export const Engagements = screen('/engagements', <PortalEngagements />, 'Support retainer')
export const EngagementsDark = dark(Engagements)
export const EngagementsPhone = phone(Engagements)

export const Documents = screen('/documents', <PortalDocuments />, 'Contract.pdf')
export const DocumentsDark = dark(Documents)
export const DocumentsPhone = phone(Documents)

export const Sessions: Story = {
  ...screen('/sessions', <PortalSessions />, 'Strategy call'),
  parameters: {
    nextjs: { navigation: { pathname: '/sessions' } },
    msw: { handlers: [...schedulingHandlers, ...portalHandlers] },
  },
}
export const SessionsDark = dark(Sessions)
export const SessionsPhone = phone(Sessions)

export const Profile = screen('/profile', <PortalProfile />, 'Invoices go to')
export const ProfileDark = dark(Profile)
export const ProfilePhone = phone(Profile)
