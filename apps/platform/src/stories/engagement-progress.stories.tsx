import { Toaster } from '@helvetly/ui/components/sonner'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'

import { ClientEngagements } from '@/components/clients/client-engagements'
import { EngagementStatusBadge, ProgressBar } from '@/components/engagements/engagement-bits'
import { EngagementStatusMenu } from '@/components/engagements/engagement-status-menu'
import { QuickLog } from '@/components/engagements/entry-log'
import type { Engagement } from '@/lib/engagements'

import { engagement, period } from './pages/api'
import { emptyPage } from './screen-fixtures'

const meta = {
  title: 'Shared flows/Engagement progress and status',
  parameters: { layout: 'padded' },
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const members = http.get('/api/v1/members', () => HttpResponse.json({ data: [] }))

/** 5 h agreed for November, all of it used. */
const usedUp = period({ quantity: '5', available: '5', used: '5', remaining: '0', expected: '5' })

/** The entries route: refuses past the agreed 5 h unless allow_overage, as the API does; records what it got. */
function entriesRoute(sent: unknown[], refusal: { over: string; done: boolean }) {
  return http.post('/api/v1/engagements/:id/entries', async ({ request }) => {
    const body = (await request.json()) as Record<string, unknown>
    sent.push(body)
    if (body.allow_overage !== true)
      return HttpResponse.json(
        {
          error: {
            code: 'beyond_engagement',
            message: 'This goes beyond what was agreed for the period.',
            details: { over: refusal.over, agreed: '5', done: refusal.done },
          },
        },
        { status: 409 },
      )
    return HttpResponse.json(
      {
        data: {
          entry: { id: 'ent_new', quantity: String(body.quantity) },
          period: { ...usedUp, invoices: [] },
        },
      },
      { status: 201 },
    )
  })
}

const logForm = (status: Engagement['status'] = 'active') => (
  <div className="w-[560px]">
    <QuickLog
      engagement={engagement({ status, start_date: '2026-01-01', current_period: usedUp })}
      current={usedUp}
    />
    <Toaster />
  </div>
)

const overageSent: unknown[] = []

/** Enter on a quantity past what is left asks first; Cancel logs nothing, Log anyway sends allow_overage. */
export const LogBeyondAgreedAsksFirst: Story = {
  parameters: {
    msw: { handlers: [members, entriesRoute(overageSent, { over: '2', done: false })] },
  },
  render: () => logForm(),
  play: async ({ canvasElement }) => {
    overageSent.length = 0
    const canvas = within(canvasElement)
    const quantity = canvas.getByRole('textbox', { name: 'Quantity' })
    await userEvent.type(quantity, '2{Enter}')
    const dialog = await screen.findByRole('dialog', { name: 'Log beyond the engagement?' })
    await expect(dialog).toHaveTextContent(
      'This goes 2 h beyond the 5 h agreed for this period. Log it anyway?',
    )
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(overageSent).toHaveLength(1)
    await expect(quantity).toHaveValue('2')

    await userEvent.type(quantity, '{Enter}')
    const again = await screen.findByRole('dialog', { name: 'Log beyond the engagement?' })
    await userEvent.click(within(again).getByRole('button', { name: 'Log anyway' }))
    await waitFor(() => expect(quantity).toHaveValue(''))
    await expect(overageSent).toHaveLength(3)
    await expect(overageSent[2]).toMatchObject({ quantity: '2', allow_overage: true })
  },
}

const doneSent: unknown[] = []

/** An engagement marked done asks before any more work, even with nothing over. */
export const LogOnDoneEngagementAsksFirst: Story = {
  parameters: { msw: { handlers: [members, entriesRoute(doneSent, { over: '0', done: true })] } },
  render: () => logForm('done'),
  play: async ({ canvasElement }) => {
    doneSent.length = 0
    const canvas = within(canvasElement)
    await userEvent.type(canvas.getByRole('textbox', { name: 'Quantity' }), '1')
    await userEvent.click(canvas.getByRole('button', { name: /Log 1/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Log beyond the engagement?' })
    await expect(dialog).toHaveTextContent('This engagement is marked done. Log it anyway?')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Log anyway' }))
    await waitFor(() => expect(doneSent).toHaveLength(2))
    await expect(doneSent[1]).toMatchObject({ allow_overage: true })
  },
}

const bars = {
  under: period({ quantity: '5', available: '5', used: '3', remaining: '2' }),
  used: usedUp,
  over: period({ quantity: '5', available: '5', used: '7', remaining: '0', overage: '2' }),
}

/** Below what was agreed: brand; all of it used: green; past it: the overage in warning, never red. */
export const BarColours: Story = {
  render: () => (
    <div className="grid w-80 gap-6">
      {Object.entries(bars).map(([name, p]) => (
        <div key={name} data-testid={name}>
          <ProgressBar period={p} unit="hour" size="lg" />
        </div>
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const meter = (id: string) => canvas.getByTestId(id).querySelector('[data-slot="meter"]')
    await expect(meter('under')).toHaveAttribute('data-tone', 'brand')
    await expect(meter('used')).toHaveAttribute('data-tone', 'success')
    await expect(meter('over')).toHaveAttribute('data-tone', 'success')
    await expect(meter('over')?.querySelector('[data-part="overage"]')).toHaveAttribute(
      'data-tone',
      'warning',
    )
    await expect(meter('used')?.querySelector('[data-part="overage"]')).toBeNull()
    await expect(canvasElement.querySelector('.bg-destructive')).toBeNull()
  },
}

/** One mapping everywhere: active blue, done green, scheduled violet. */
export const StatusChipTones: Story = {
  render: () => (
    <div className="flex gap-2">
      {(['scheduled', 'active', 'done', 'ended', 'cancelled'] as const).map((status) => (
        <EngagementStatusBadge key={status} status={status} />
      ))}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Active')).toHaveAttribute('data-tone', 'blue')
    await expect(canvas.getByText('Done')).toHaveAttribute('data-tone', 'green')
    await expect(canvas.getByText('Scheduled')).toHaveAttribute('data-tone', 'violet')
  },
}

const onChange = fn()

/** The chip opens the status changes: Mark as done for an active one, Reopen for a done one. */
export const StatusMenu: Story = {
  render: () => (
    <div className="flex gap-3">
      <EngagementStatusMenu
        engagement={engagement({ status: 'active' })}
        privileged
        pending={false}
        onChange={onChange}
      />
      <EngagementStatusMenu
        engagement={engagement({ id: 'eng_2', number: 2, status: 'done' })}
        privileged={false}
        pending={false}
        onChange={onChange}
      />
    </div>
  ),
  play: async ({ canvasElement }) => {
    onChange.mockClear()
    const canvas = within(canvasElement)
    const active = canvas.getByRole('button', { name: 'Change status: Active' })
    await expect(active).toHaveAttribute('data-tone', 'blue')
    await userEvent.click(active)
    const menu = await screen.findByRole('menu')
    await expect(within(menu).getByRole('menuitem', { name: 'Cancel engagement' })).toBeVisible()
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Mark as done' }))
    await expect(onChange).toHaveBeenLastCalledWith('complete')
    // The closing menu keeps the rest of the page aria-hidden until it is gone.
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())

    const done = await canvas.findByRole('button', { name: 'Change status: Done' })
    await expect(done).toHaveAttribute('data-tone', 'green')
    await userEvent.click(done)
    const reopen = await screen.findByRole('menuitem', { name: 'Reopen' })
    // Cancel is for owners and admins only.
    await expect(screen.queryByRole('menuitem', { name: 'Cancel engagement' })).toBeNull()
    await userEvent.click(reopen)
    await expect(onChange).toHaveBeenLastCalledWith('reopen')
    // As above: the accessibility check runs after the play and would find the page still aria-hidden.
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
  },
}

const clientRows: Engagement[] = [
  engagement({
    id: 'eng_1',
    number: 1,
    title: 'Lesson sheet',
    status: 'done',
    done_on: '2026-11-20',
    current_period: usedUp,
  }),
  engagement({
    id: 'eng_2',
    number: 2,
    title: 'Lesson sheet',
    status: 'active',
    recurrence: 'none',
    end_date: '2026-11-30',
    current_period: usedUp,
  }),
  engagement({
    id: 'eng_4',
    number: 4,
    title: 'Lesson sheet',
    status: 'scheduled',
    recurrence: 'none',
    start_date: '2026-12-02',
    end_date: '2027-02-28',
    current_period: null,
    next_period: period({
      id: 'epr_4',
      starts_on: '2026-12-02',
      ends_on: '2027-02-28',
      quantity: '5',
      available: '5',
      used: '0',
      remaining: '5',
      expected: '0',
      state: 'upcoming',
    }),
  }),
]

/** Same titles told apart by number; running before done, the one ending later first; a scheduled one shows its period. */
export const ClientEngagementsTab: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get('/api/v1/engagements', ({ request }) =>
          new URL(request.url).searchParams.get('status')?.includes('done')
            ? HttpResponse.json({ ...emptyPage, data: clientRows })
            : HttpResponse.json(emptyPage),
        ),
      ],
    },
  },
  render: () => (
    <div className="w-[560px]">
      <ClientEngagements clientId="cli_1" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByText('#4')
    const rows = canvas.getAllByRole('listitem')
    await expect(rows.map((row) => within(row).getByText(/^#\d+$/).textContent)).toEqual([
      '#4',
      '#2',
      '#1',
    ])
    const scheduled = within(rows[0] as HTMLElement)
    await expect(scheduled.getByText('Scheduled')).toHaveAttribute('data-tone', 'violet')
    await expect(scheduled.getByText(/2\. Dec 2026 – 28\. Feb 2027/)).toBeVisible()
    await expect(scheduled.getByText(/Starts 2\. Dec 2026/)).toBeVisible()
    await expect(rows[0]?.querySelector('[data-slot="meter"]')).toHaveAttribute(
      'data-tone',
      'brand',
    )
    // All used: green, not red.
    await expect(rows[1]?.querySelector('[data-slot="meter"]')).toHaveAttribute(
      'data-tone',
      'success',
    )
    await expect(within(rows[2] as HTMLElement).getByText('Done')).toHaveAttribute(
      'data-tone',
      'green',
    )
  },
}
