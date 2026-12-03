import { Button } from '@helvetly/ui/components/button'
import { SidebarProvider, useSidebar } from '@helvetly/ui/components/sidebar'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { getRouter } from '@storybook/nextjs-vite/navigation.mock'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { HeidiPanel } from '@/components/heidi/heidi-panel'
import { HeidiProvider, useHeidi } from '@/components/heidi/heidi-provider'
import type { HeidiAction } from '@/lib/heidi'

import { screenHandlers } from './screen-fixtures'

const scope = 'storybook:client-actions'

// The API answers as Heidi's short-command parser does (apps/api/internal/heidi/client_actions.go).
const replies: Record<string, { text: string; actions: HeidiAction[] }> = {
  'Zmień język na niemiecki': {
    text: 'Przyciskiem poniżej przełączysz Helvetly na **Deutsch**; strona się przeładuje.',
    actions: [{ id: 'set_language', label: 'Deutsch', value: 'de' }],
  },
  'Zeig mir überfällige Rechnungen': {
    text: 'Mit der Schaltfläche unten öffnen Sie **Rechnungen · Überfällig**.',
    actions: [
      { id: 'open_page', label: 'Rechnungen · Überfällig', href: '/invoices?status=overdue' },
    ],
  },
  'hide the sidebar': {
    text: 'Show or hide the sidebar with the button below.',
    actions: [{ id: 'toggle_sidebar', label: 'Show or hide the sidebar' }],
  },
}

const api = [
  ...screenHandlers,
  http.get('/api/v1/heidi/usage', () =>
    HttpResponse.json({
      period: '2026-12',
      tokens_used: 0,
      tokens_included: 0,
      tokens_purchased: 0,
      tokens_remaining: 0,
      mode: 'local',
      usage_uncertain: false,
      can_purchase: false,
    }),
  ),
  http.get('/api/v1/heidi/suggestions', () => HttpResponse.json({ data: [] })),
  http.post('/api/v1/heidi/chat', async ({ request }) => {
    const message = String((await request.formData()).get('message'))
    const reply = replies[message] ?? { text: 'Unknown.', actions: [] }
    const frames = [
      { type: 'text', value: reply.text, generated_by: 'helvetly' },
      { type: 'actions', actions: reply.actions },
      { type: 'done', usage: { tokens: 0 } },
    ]
    return new HttpResponse(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join(''), {
      headers: { 'Content-Type': 'text/event-stream' },
    })
  }),
]

function Open() {
  const heidi = useHeidi()
  return <Button onClick={() => heidi?.setOpen(true)}>Open assistant</Button>
}
function SidebarState() {
  return <output aria-label="Sidebar">{useSidebar().state}</output>
}
function Panel() {
  return (
    <SidebarProvider>
      <HeidiProvider scope={scope}>
        <SidebarState />
        <Open />
        <HeidiPanel />
      </HeidiProvider>
    </SidebarProvider>
  )
}

const meta = {
  title: 'Heidi/Client actions',
  render: () => <Panel />,
  parameters: { msw: { handlers: api } },
  loaders: [() => import('@/components/heidi/markdown')],
  beforeEach: () => {
    getRouter().push.mockClear()
    for (const key of ['helvetly:heidi:panel', `helvetly:heidi:conversation:${scope}`])
      localStorage.removeItem(key)
  },
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

async function ask(canvasElement: HTMLElement, message: string, button: string) {
  const canvas = within(canvasElement)
  await userEvent.click(canvas.getByRole('button', { name: 'Open assistant' }))
  const box = await canvas.findByRole('textbox', { name: 'Message Heidi' })
  await userEvent.type(box, `${message}{Enter}`)
  const log = await canvas.findByRole('log', { name: 'Conversation' })
  const action = await within(log).findByRole('button', { name: button })
  await waitFor(() => expect(action).toBeVisible())
  await waitFor(() => expect(canvas.queryByRole('button', { name: 'Stop' })).toBeNull())
  return action
}

/** "Show me overdue invoices" in German: the button opens Invoices filtered to Overdue. */
export const OpensAFilteredList: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(
      await ask(canvasElement, 'Zeig mir überfällige Rechnungen', 'Rechnungen · Überfällig'),
    )
    await expect(getRouter().push).toHaveBeenCalledWith('/invoices?status=overdue')
  },
}

/** The language button is the language menu's switch; the page reloads in Deutsch when it is clicked. */
export const OffersTheLanguageSwitch: Story = {
  play: async ({ canvasElement }) => {
    const button = await ask(canvasElement, 'Zmień język na niemiecki', 'Deutsch')
    await expect(button).toBeEnabled()
    await expect(within(canvasElement).getByText(/przełączysz Helvetly na/)).toBeVisible()
  },
}

/** The sidebar button does what ⌘B does. */
export const TogglesTheSidebar: Story = {
  play: async ({ canvasElement }) => {
    const state = within(canvasElement).getByRole('status', { name: 'Sidebar' })
    await expect(state).toHaveTextContent('expanded')
    await userEvent.click(await ask(canvasElement, 'hide the sidebar', 'Show or hide the sidebar'))
    await expect(state).toHaveTextContent('collapsed')
  },
}
