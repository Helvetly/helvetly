import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'

import type { HeidiConsent } from '@/lib/heidi'
import { useSwitchWorkspace } from '@/lib/members'
import { queryKeys } from '@/lib/queries'
import { aiConsent, aiNotice } from '@/mocks/ai-notice'

import { AIApprovalProvider, useAIApproval } from './ai-approval'

// The notice the dialog shows, read when it opens.
const server = setupServer(
  http.get('/api/v1/heidi/consent', () =>
    HttpResponse.json({ data: aiConsent(false), notice: aiNotice }),
  ),
)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const empty = {
  period: '2026-11',
  tokens_used: 0,
  tokens_included: 0,
  tokens_purchased: 0,
  tokens_remaining: 0,
}

/** The server's own approval for the signed-in person; puts counts what the modal sent. */
function api(state: { consent: HeidiConsent; available?: boolean }) {
  const puts: unknown[] = []
  server.use(
    http.get('/api/v1/heidi/usage', () =>
      HttpResponse.json({
        ...empty,
        provider_available: state.available ?? true,
        consent: state.consent,
      }),
    ),
    http.put('/api/v1/heidi/consent', async ({ request }) => {
      puts.push(await request.json())
      state.consent = aiConsent(true)
      return HttpResponse.json({ data: state.consent })
    }),
  )
  return puts
}

const notYet = aiConsent(false)

/** Renders the provider with a button that runs one AI action through ensure() and records each answer. */
function setup(workspace = 'ws_a') {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  // the shell loaded the session already; the provider only reads it
  client.setQueryDefaults(queryKeys.session, { staleTime: Infinity })
  client.setQueryData(queryKeys.session, {
    role: 'member',
    user: { id: 'usr_a' },
    workspace: { id: workspace },
  })
  const answers: boolean[] = []
  function Action() {
    const { ensure } = useAIApproval()
    return (
      <button type="button" onClick={() => void ensure().then((ok) => answers.push(ok))}>
        Ask Heidi
      </button>
    )
  }
  render(
    <QueryClientProvider client={client}>
      <AIApprovalProvider>
        <Action />
      </AIApprovalProvider>
    </QueryClientProvider>,
  )
  return {
    client,
    answers,
    act: () => userEvent.click(screen.getByRole('button', { name: 'Ask Heidi' })),
  }
}

test('a person who approved before is never asked', async () => {
  const puts = api({ consent: aiConsent(true) })
  const { answers, act: run } = setup()
  await run()
  await waitFor(() => expect(answers).toEqual([true]))
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(puts).toEqual([])
})

test('without a model on the server nothing asks; the server answers locally', async () => {
  api({ consent: notYet, available: false })
  const { answers, act: run } = setup()
  await run()
  await waitFor(() => expect(answers).toEqual([true]))
  expect(screen.queryByRole('dialog')).toBeNull()
})

test.each([
  ['Not now', () => userEvent.click(screen.getByRole('button', { name: 'Not now' }))],
  ['Escape', () => userEvent.keyboard('{Escape}')],
])('%s sends nothing and the action does not run', async (_, decline) => {
  const puts = api({ consent: notYet })
  const { answers, act: run } = setup()
  await run()
  const dialog = await screen.findByRole('dialog', { name: aiNotice.title })
  expect(dialog).toBeVisible()
  // short phones: the dialog stays within the screen and scrolls, so its buttons stay reachable
  expect(dialog).toHaveClass('max-h-[calc(100svh-2rem)]', 'overflow-y-auto')
  await decline()
  await waitFor(() => expect(answers).toEqual([false]))
  // the dialog has no trigger: focus goes back to what asked
  await waitFor(() => expect(screen.getByRole('button', { name: 'Ask Heidi' })).toHaveFocus())
  expect(puts).toEqual([])
})

test('approving writes only the own approval, runs the action once, and is not asked again', async () => {
  const puts = api({ consent: notYet })
  const { answers, act: run } = setup()
  await run()
  await screen.findByRole('dialog')
  // A second action while asking does not run behind the dialog (the page is inert, so no pointer).
  fireEvent.click(screen.getByRole('button', { name: 'Ask Heidi', hidden: true }))
  await userEvent.click(
    await screen.findByRole('checkbox', { name: /I have read what Helvetly sends/ }),
  )
  await userEvent.click(screen.getByRole('button', { name: 'Approve and continue' }))
  await waitFor(() => expect(answers.toSorted()).toEqual([false, true]))
  // the checkbox approval names the version and the language the notice was served in
  expect(puts).toEqual([
    { granted: true, version: aiNotice.version, language: 'en', method: 'checkbox' },
  ])
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  await run()
  await waitFor(() => expect(answers).toHaveLength(3))
  expect(answers[2]).toBe(true)
  expect(puts).toHaveLength(1)
})

test('switching workspace while asking drops the action', async () => {
  const puts = api({ consent: notYet })
  const { client, answers, act: run } = setup('ws_a')
  await run()
  await screen.findByRole('dialog')
  act(() =>
    client.setQueryData(queryKeys.session, {
      role: 'member',
      user: { id: 'usr_a' },
      workspace: { id: 'ws_b' },
    }),
  )
  await waitFor(() => expect(answers).toEqual([false]))
  // the page changed under the dialog: focus is not taken back to the old action
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(screen.getByRole('button', { name: 'Ask Heidi' })).not.toHaveFocus()
  expect(puts).toEqual([])
})

test('a second action while the first is still checking does not replace or hang the first', async () => {
  const { promise: gate, resolve: release } = Promise.withResolvers<void>()
  server.use(
    http.get('/api/v1/heidi/usage', async () => {
      await gate
      return HttpResponse.json({ ...empty, provider_available: true, consent: notYet })
    }),
  )
  const { answers, act: run } = setup()
  await run()
  await run() // during the first one's fetch
  await waitFor(() => expect(answers).toEqual([false]))
  release()
  expect(await screen.findByRole('dialog')).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Not now' }))
  await waitFor(() => expect(answers).toEqual([false, false]))
})

test('a late approval from the previous workspace neither answers a newer question nor marks it approved', async () => {
  const { promise: gate, resolve: release } = Promise.withResolvers<void>()
  server.use(
    http.get('/api/v1/heidi/usage', () =>
      HttpResponse.json({ ...empty, provider_available: true, consent: notYet }),
    ),
    http.put('/api/v1/heidi/consent', async () => {
      await gate
      return HttpResponse.json({ data: aiConsent(true) })
    }),
  )
  const { client, answers, act: run } = setup('ws_a')
  await run()
  await userEvent.click(
    await screen.findByRole('checkbox', { name: /I have read what Helvetly sends/ }),
  )
  await userEvent.click(await screen.findByRole('button', { name: 'Approve and continue' }))
  act(() =>
    client.setQueryData(queryKeys.session, {
      role: 'member',
      user: { id: 'usr_a' },
      workspace: { id: 'ws_b' },
    }),
  )
  await waitFor(() => expect(answers).toEqual([false]))
  await run() // asked again in the new workspace
  await screen.findByRole('dialog')
  release()
  // the late answer lands (and settles its mutation) inside act
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)))
  expect(answers).toEqual([false])
  expect(screen.getByRole('dialog')).toBeVisible()
})

test('switching workspace while the approval check is still loading drops the action; B is asked afresh', async () => {
  const held = Promise.withResolvers<void>()
  let workspace = 'ws_a'
  let checks = 0
  const puts: unknown[] = []
  server.use(
    http.get('/api/v1/heidi/usage', async () => {
      if (++checks === 1) await held.promise // A's check is still loading when the switch happens
      return HttpResponse.json({ ...empty, provider_available: true, consent: notYet })
    }),
    http.get('/api/v1/session', () =>
      HttpResponse.json({
        role: 'member',
        user: { id: 'usr_a' },
        workspace: { id: workspace, timezone: 'Europe/Zurich' },
        csrf_token: 'csrf',
      }),
    ),
    http.post('/api/v1/session/workspace', () => {
      workspace = 'ws_b'
      return HttpResponse.json({ csrf_token: 'csrf_b' })
    }),
    http.put('/api/v1/heidi/consent', async ({ request }) => {
      puts.push(await request.json())
      return HttpResponse.json({ data: notYet })
    }),
  )
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(queryKeys.session, {
    role: 'member',
    user: { id: 'usr_a' },
    workspace: { id: 'ws_a', timezone: 'Europe/Zurich' },
  })
  const answers: boolean[] = []
  function Actions() {
    const { ensure } = useAIApproval()
    const switchTo = useSwitchWorkspace()
    return (
      <>
        <button type="button" onClick={() => void ensure().then((ok) => answers.push(ok))}>
          Ask Heidi
        </button>
        <button type="button" onClick={() => switchTo.mutate('ws_b')}>
          Switch
        </button>
      </>
    )
  }
  render(
    <QueryClientProvider client={client}>
      <AIApprovalProvider>
        <Actions />
      </AIApprovalProvider>
    </QueryClientProvider>,
  )
  await userEvent.click(screen.getByRole('button', { name: 'Ask Heidi' }))
  await waitFor(() => expect(checks).toBe(1))
  await userEvent.click(screen.getByRole('button', { name: 'Switch' })) // the real switch: new session, every query reset
  await waitFor(() => expect(answers).toEqual([false]))
  held.resolve() // A's late answer changes nothing
  await waitFor(() =>
    expect(
      client.getQueryData<{ workspace: { id: string } }>(queryKeys.session)?.workspace.id,
    ).toBe('ws_b'),
  )
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(puts).toEqual([])

  await userEvent.click(screen.getByRole('button', { name: 'Ask Heidi' })) // B has not approved: asked afresh
  expect(await screen.findByRole('dialog', { name: aiNotice.title })).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Not now' }))
  await waitFor(() => expect(answers).toEqual([false, false]))
  expect(puts).toEqual([])
})

test('the dialog shows the notice from the API, with a default icon for a point it does not know', async () => {
  server.use(
    http.get('/api/v1/heidi/consent', () =>
      HttpResponse.json({
        data: notYet,
        notice: {
          ...aiNotice,
          sections: [
            { id: 'new', title: 'New section', points: [{ id: 'new', text: 'A new point' }] },
          ],
        },
      }),
    ),
  )
  api({ consent: notYet })
  const { act: run } = setup()
  await run()
  const dialog = await screen.findByRole('dialog', { name: aiNotice.title })
  expect(dialog).toHaveAccessibleDescription(aiNotice.lead)
  const point = within(dialog).getByText('A new point').closest('li')
  expect(point?.querySelector('svg.lucide-info')).not.toBeNull()
})

test('a notice that fails to load cannot be approved; trying again shows it', async () => {
  let fail = true
  server.use(
    http.get('/api/v1/heidi/consent', () =>
      fail
        ? HttpResponse.json({ error: { code: 'internal', message: 'Down.' } }, { status: 500 })
        : HttpResponse.json({ data: notYet, notice: aiNotice }),
    ),
  )
  const puts = api({ consent: notYet })
  const { act: run } = setup()
  await run()
  await screen.findByRole('dialog', { name: 'Couldn’t load the AI notice' })
  expect(screen.getByRole('button', { name: 'Approve and continue' })).toBeDisabled()
  fail = false
  await userEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await screen.findByRole('dialog', { name: aiNotice.title })
  expect(screen.getByRole('button', { name: 'Approve and continue' })).toBeDisabled()
  await userEvent.click(screen.getByRole('checkbox', { name: /I have read what Helvetly sends/ }))
  expect(screen.getByRole('button', { name: 'Approve and continue' })).toBeEnabled()
  expect(puts).toEqual([])
})

test('a notice that changed while shown is shown again and approved only when the person approves it', async () => {
  const old = { ...aiNotice, version: '2000-01-01', language: 'de', lead: 'The earlier notice.' }
  let reads = 0
  const puts: { granted: boolean; version: string }[] = []
  server.use(
    http.get('/api/v1/heidi/usage', () =>
      HttpResponse.json({ ...empty, provider_available: true, consent: notYet }),
    ),
    // the tab read the notice before a new one was deployed
    http.get('/api/v1/heidi/consent', () =>
      HttpResponse.json({ data: notYet, notice: ++reads === 1 ? old : aiNotice }),
    ),
    http.put('/api/v1/heidi/consent', async ({ request }) => {
      const body = (await request.json()) as { granted: boolean; version: string }
      puts.push(body)
      return body.version === aiNotice.version
        ? HttpResponse.json({ data: aiConsent(true) })
        : HttpResponse.json(
            {
              error: { code: 'ai_consent_version_changed', message: 'The AI notice has changed.' },
            },
            { status: 409 },
          )
    }),
  )
  const { answers, act: run } = setup()
  await run()
  const dialog = await screen.findByRole('dialog')
  await waitFor(() => expect(dialog).toHaveAccessibleDescription('The earlier notice.'))
  await userEvent.click(
    await screen.findByRole('checkbox', { name: /I have read what Helvetly sends/ }),
  )
  await userEvent.click(screen.getByRole('button', { name: 'Approve and continue' }))
  expect(await within(dialog).findByRole('status')).toHaveTextContent(
    'This notice has changed since it was shown',
  )
  await waitFor(() => expect(dialog).toHaveAccessibleDescription(aiNotice.lead))
  expect(answers).toEqual([]) // never approved on the person's behalf
  expect(puts).toEqual([
    { granted: true, version: '2000-01-01', language: 'de', method: 'checkbox' },
  ])
  await userEvent.click(
    await screen.findByRole('checkbox', { name: /I have read what Helvetly sends/ }),
  )
  await userEvent.click(screen.getByRole('button', { name: 'Approve and continue' }))
  await waitFor(() => expect(answers).toEqual([true]))
  expect(puts).toEqual([
    { granted: true, version: '2000-01-01', language: 'de', method: 'checkbox' },
    { granted: true, version: aiNotice.version, language: 'en', method: 'checkbox' },
  ])
})

test('a refusal that invalidated a cached approval asks again', async () => {
  const puts = api({ consent: notYet })
  const { client, answers, act: run } = setup()
  client.setQueryData(['heidi', 'usage'], {
    ...empty,
    provider_available: true,
    consent: aiConsent(true),
  })
  await client.invalidateQueries({ queryKey: ['heidi', 'usage'], refetchType: 'none' })
  await run()
  expect(await screen.findByRole('dialog', { name: aiNotice.title })).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Not now' }))
  await waitFor(() => expect(answers).toEqual([false]))
  expect(puts).toEqual([])
})
