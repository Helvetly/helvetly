import { SidebarProvider } from '@helvetly/ui/components/sidebar'
import { TooltipProvider } from '@helvetly/ui/components/tooltip'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'

import { billingFixture } from '@/components/billing/billing-fixture'
import { WorkspaceSwitcher } from '@/components/shell/app-sidebar'

import { screenHandlers, storySession } from './screen-fixtures'

const handlers = (plan: 'basic' | 'pro' | 'business', status = 'active') => [
  http.get('/api/v1/billing', () =>
    HttpResponse.json({ data: billingFixture({ enabled: true, locked: false, plan, status }) }),
  ),
  http.get('/api/v1/session/workspaces', () =>
    HttpResponse.json({
      data: [
        { ...storySession.workspace, role: 'owner', current: true, plan },
        { id: 'wrk_basic', name: 'Basic AG', role: 'owner', current: false, plan: 'basic' },
        { id: 'wrk_pro', name: 'Pro AG', role: 'owner', current: false, plan: 'pro' },
        { id: 'wrk_biz', name: 'Business AG', role: 'owner', current: false, plan: 'business' },
      ],
    }),
  ),
  ...screenHandlers,
]

const meta = {
  title: 'Design system/Workspace switcher',
  render: () => (
    <TooltipProvider>
      <SidebarProvider keyboardShortcut={false}>
        <div className="w-64 p-2">
          <WorkspaceSwitcher session={storySession} />
        </div>
      </SidebarProvider>
    </TooltipProvider>
  ),
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const open = (plan: 'basic' | 'pro' | 'business'): Story => ({
  parameters: { msw: { handlers: handlers(plan) } },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: /Muster AG/ })
    const badge = await within(trigger).findByTestId('workspace-plan')
    await waitFor(() => expect(badge).toHaveAttribute('data-plan', plan))
    // The trial lives in the plan card, never in the badge.
    await expect(badge).not.toHaveTextContent('Trial')
    await expect(badge.getBoundingClientRect().height).toBe(16)
    await userEvent.click(trigger)
    const row = await screen.findByRole('menuitem', { name: /Business AG/ })
    const rowBadge = row.querySelector('[data-slot="plan-badge"]')
    await expect(rowBadge).toHaveAttribute('data-plan', 'business')
    await expect(rowBadge?.getBoundingClientRect().height).toBe(16)
    // Close the menu again so the accessibility check sees the page, not Radix's aria-hidden siblings.
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  },
})

export const BasicPlan: Story = open('basic')
export const ProPlan: Story = open('pro')
export const BusinessPlan: Story = open('business')

/** A logo drawn on white: the muted 1px gap and the ring still frame it, in both themes. */
const whiteLogo = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#fff"/><circle cx="32" cy="32" r="16" fill="#0f766e"/></svg>',
)}`
const logoSession = {
  ...storySession,
  workspace: { ...storySession.workspace, logo_url: whiteLogo },
}

/** The logo sits 1px inside its frame with a radius 1px smaller, so the corners are concentric. */
const expectInset = async (frame: Element | null | undefined) => {
  const img = frame?.querySelector('img')
  if (!frame || !img) throw new Error('workspace logo not rendered')
  const outer = frame.getBoundingClientRect()
  const inner = img.getBoundingClientRect()
  await expect(inner.left - outer.left).toBeCloseTo(1, 1)
  await expect(outer.right - inner.right).toBeCloseTo(1, 1)
  await expect(getComputedStyle(img).objectFit).toBe('cover')
  await expect(parseFloat(getComputedStyle(img).borderTopLeftRadius)).toBeCloseTo(
    parseFloat(getComputedStyle(frame).borderTopLeftRadius) - 1,
    1,
  )
}

export const WhiteLogo: Story = {
  render: () => (
    <TooltipProvider>
      <SidebarProvider keyboardShortcut={false}>
        <div className="w-64 p-2">
          <WorkspaceSwitcher session={logoSession} />
        </div>
      </SidebarProvider>
    </TooltipProvider>
  ),
  parameters: {
    msw: {
      handlers: [
        http.get('/api/v1/session/workspaces', () =>
          HttpResponse.json({
            data: [
              { ...logoSession.workspace, role: 'owner', current: true, plan: 'pro' },
              {
                id: 'wrk_logo',
                name: 'Logo AG',
                role: 'owner',
                current: false,
                logo_url: whiteLogo,
              },
            ],
          }),
        ),
        ...handlers('pro'),
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: /Muster AG/ })
    await waitFor(() => expect(trigger.querySelector('img')).not.toBeNull())
    await expectInset(trigger.querySelector('img')?.parentElement)
    await userEvent.click(trigger)
    const row = await screen.findByRole('menuitem', { name: /Logo AG/ })
    await waitFor(() => expect(row.querySelector('img')).not.toBeNull())
    await expectInset(row.querySelector('img')?.parentElement)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  },
}

export const WhiteLogoDark: Story = {
  ...WhiteLogo,
  parameters: { ...WhiteLogo.parameters, dark: true },
}
