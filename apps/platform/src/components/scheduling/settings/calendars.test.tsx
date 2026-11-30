import { SidebarProvider } from '@helvetly/ui/components/sidebar'
import { TooltipProvider } from '@helvetly/ui/components/tooltip'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'

import { billingFixture } from '@/components/billing/billing-fixture'
import { queryKeys } from '@/lib/queries'
import { handlers } from '@/mocks/handlers'
import { resetSchedulingSettings, schedulingSettingsHandlers } from '@/mocks/scheduling-settings'

import { Calendars } from './calendars'

const server = setupServer(...schedulingSettingsHandlers, ...handlers)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const feed = {
  url: 'https://app.example.com/api/v1/public/calendar/token.ics',
  created_at: '2026-11-01T09:00:00Z',
  last_fetched_at: null,
}

function wrap(billing: ReturnType<typeof billingFixture>) {
  server.use(http.get('/api/v1/billing', () => HttpResponse.json({ data: billing })))
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  client.setQueryData(queryKeys.session, {
    role: 'owner',
    scopes: ['*:*'],
    user: { id: 'usr_test' },
    workspace: { id: 'wrk_test', name: 'Test AG', timezone: 'Europe/Zurich' },
  })
  render(
    <QueryClientProvider client={client}>
      <TooltipProvider>
        <SidebarProvider>
          <Calendars userId="usr_test" />
        </SidebarProvider>
      </TooltipProvider>
    </QueryClientProvider>,
  )
}

test('on Free one callout covers calendar sync and the feed, with the plan name in bold', async () => {
  resetSchedulingSettings({ providers: ['google'] })
  wrap(billingFixture())
  const plan = await screen.findByText('Basic', { selector: 'strong' })
  expect(plan.closest('[data-slot="callout"], div')?.textContent).toContain(
    'Calendar sync and your iCal feed come with the Basic plan. Sessions work on every plan.',
  )
  expect(screen.getAllByText(/come with the/)).toHaveLength(1)
  expect(await screen.findByRole('button', { name: 'Create feed' })).toBeDisabled()
  // Google Calendar and Zoom
  const connects = screen.getAllByRole('button', { name: 'Connect' })
  expect(connects).toHaveLength(2)
  for (const connect of connects) expect(connect).toBeDisabled()
})

test('on Free an existing feed can be removed, not copied or rotated', async () => {
  resetSchedulingSettings({ providers: ['google'], feed })
  wrap(billingFixture())
  expect(await screen.findByRole('button', { name: 'Rotate address' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Copy feed address' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Remove feed' })).toBeEnabled()
})

test('on a paid plan there is no callout and the feed can be made', async () => {
  resetSchedulingSettings({ providers: ['google'] })
  wrap(billingFixture({ plan: 'basic', status: 'active', locked: false }))
  expect(await screen.findByRole('button', { name: 'Create feed' })).toBeEnabled()
  expect(screen.queryByText(/come with the/)).toBeNull()
})
