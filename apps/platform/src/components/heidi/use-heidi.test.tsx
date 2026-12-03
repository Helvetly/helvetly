import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { delay, http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import type { ReactNode } from 'react'

import { heidiApi } from '@/lib/heidi'

import { affectedQueries, RESUME_MS, useHeidiChat } from './use-heidi'

const transcript = [
  { id: 'm1', role: 'user', text: 'Which invoices are overdue?' },
  {
    id: 'm2',
    role: 'assistant',
    text: 'Three are overdue.',
    created_at: '2026-11-11T08:31:00Z',
    actions: [{ id: 'list_overdue_invoices', label: 'Show them' }],
    records: [{ kind: 'client', id: 'c1', title: 'John', status: 'active' }],
  },
]
const server = setupServer(
  http.get('/api/v1/heidi/conversations/:id', ({ params }) =>
    params.id === 'conv1'
      ? HttpResponse.json({ data: transcript })
      : HttpResponse.json({ error: { code: 'not_found', message: 'Gone.' } }, { status: 404 }),
  ),
)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => {
  localStorage.clear()
  server.resetHandlers()
})
afterAll(() => server.close())

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
)

const store = (minutesAgo: number) =>
  localStorage.setItem(
    'helvetly:heidi:conversation:user:workspace',
    JSON.stringify({ id: 'conv1', at: Date.now() - minutesAgo * 60_000 }),
  )

test('resumes a conversation used within five minutes, with its actions and records', async () => {
  store(4)
  const { result } = renderHook(() => useHeidiChat('invoices', 'user:workspace'), { wrapper })

  await waitFor(() => expect(result.current.restoring).toBe(false))
  expect(result.current.conversationId).toBe('conv1')
  expect(result.current.messages.map((message) => message.text)).toEqual([
    'Which invoices are overdue?',
    'Three are overdue.',
  ])
  expect(result.current.messages[1]?.actions).toEqual([
    { id: 'list_overdue_invoices', label: 'Show them' },
  ])
  expect(result.current.messages[1]?.records).toEqual([
    { kind: 'client', id: 'c1', title: 'John', status: 'active' },
  ])
  expect(result.current.messages[1]?.at?.toISOString()).toBe('2026-11-11T08:31:00.000Z')
  expect(result.current.messages[0]?.at).toBeUndefined()
})

test('starts over after five minutes', async () => {
  store(RESUME_MS / 60_000 + 1)
  const { result } = renderHook(() => useHeidiChat('invoices', 'user:workspace'), { wrapper })

  await waitFor(() => expect(result.current.restoring).toBe(false))
  expect(result.current.conversationId).not.toBe('conv1')
  expect(result.current.messages).toEqual([])
})

test('opens an older conversation from the history and remembers it', async () => {
  const { result } = renderHook(() => useHeidiChat('invoices', 'user:workspace'), { wrapper })
  act(() => result.current.open('conv1'))

  await waitFor(() => expect(result.current.messages).toHaveLength(2))
  expect(result.current.conversationId).toBe('conv1')
  expect(result.current.restoring).toBe(false)
  expect(localStorage.getItem('helvetly:heidi:conversation:user:workspace')).toContain('conv1')
})

test('a conversation that is gone from the history starts a fresh chat', async () => {
  const { result } = renderHook(() => useHeidiChat('invoices', 'user:workspace'), { wrapper })
  act(() => result.current.open('gone'))

  await waitFor(() => expect(result.current.conversationId).not.toBe('gone'))
  expect(result.current.restoring).toBe(false)
  expect(result.current.messages).toEqual([])
})

test('only writes refetch, and only what they touched', () => {
  expect(affectedQueries(['Looking up overdue invoices'])).toEqual([])
  expect(affectedQueries(['Finding the client', 'Deleting the client'])).toEqual([['clients']])
  expect(affectedQueries(['Sending the invoice'])).toEqual([['invoices'], ['dashboard']])
  expect(affectedQueries(['Recorded engagement entry'])).toEqual([['engagements']])
})

test('restores a pending confirmation so reloading does not strand the turn', async () => {
  store(1)
  server.use(
    http.get('/api/v1/heidi/conversations/:id', () =>
      HttpResponse.json({
        data: [
          ...transcript.slice(0, 1),
          {
            ...transcript[1],
            confirmation: {
              type: 'confirmation',
              id: 'cnf_pending',
              title: 'Log work?',
              body: 'Record two hours.',
              confirm_label: 'Log it',
              tone: 'default',
            },
          },
        ],
      }),
    ),
  )
  const { result } = renderHook(() => useHeidiChat('invoices', 'user:workspace'), { wrapper })
  await waitFor(() => expect(result.current.restoring).toBe(false))
  expect(result.current.confirmation?.id).toBe('cnf_pending')
  expect(result.current.messages[1]?.state).toBe('paused')
})

test('rapid send submits one message while the first request is starting', async () => {
  let calls = 0
  server.use(
    http.post('/api/v1/heidi/chat', async () => {
      calls++
      await delay(50)
      return new HttpResponse(
        'data: {"type":"text","value":"Answer"}\n\ndata: {"type":"done","usage":{"tokens":0}}\n\n',
        { headers: { 'Content-Type': 'text/event-stream' } },
      )
    }),
  )
  const { result } = renderHook(() => useHeidiChat('invoices', 'user:workspace'), { wrapper })
  await act(async () => {
    // The second send waits on nothing: the first is already in flight.
    await Promise.all([result.current.send('Question'), result.current.send('Question')])
  })
  await waitFor(() => expect(result.current.busy).toBe(false))
  expect(calls).toBe(1)
})

test('an off-topic refusal is an ordinary answer with its actions', async () => {
  const refusal =
    'I can only help with Helvetly and your business: invoices, clients, expenses, VAT and the like. Try asking:\n\n- Which invoices are overdue?'
  server.use(
    http.post(
      '/api/v1/heidi/chat',
      () =>
        new HttpResponse(
          `data: ${JSON.stringify({ type: 'text', value: refusal })}\n\ndata: {"type":"actions","actions":[{"id":"list_overdue_invoices","label":"Show overdue invoices"}]}\n\ndata: {"type":"done","usage":{"tokens":0}}\n\n`,
          { headers: { 'Content-Type': 'text/event-stream' } },
        ),
    ),
  )
  const { result } = renderHook(() => useHeidiChat('invoices', 'user:workspace'), { wrapper })
  await act(() => result.current.send('Write C++ code for Fibonacci'))
  await waitFor(() => expect(result.current.busy).toBe(false))
  const answer = result.current.messages[1]
  expect(answer?.role).toBe('assistant')
  expect(answer?.text).toBe(refusal)
  expect(answer?.actions).toEqual([{ id: 'list_overdue_invoices', label: 'Show overdue invoices' }])
})

test('the chat is the same object until something it uses changes', async () => {
  // One client for every render: the shared wrapper makes a new one each time.
  const client = new QueryClient()
  const fixed = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  let page = ''
  let path = ''
  let lang = ''
  window.history.pushState({}, '', '/books/')
  server.use(
    http.post('/api/v1/heidi/chat', async ({ request }) => {
      const form = await request.formData()
      page = String(form.get('page'))
      path = String(form.get('path'))
      lang = String(form.get('lang'))
      return new HttpResponse('data: {"type":"done","usage":{"tokens":0}}\n\n', {
        headers: { 'Content-Type': 'text/event-stream' },
      })
    }),
  )
  const { result, rerender } = renderHook(
    ({ on }: { on: 'invoices' | 'clients' }) => useHeidiChat(on, 'user:workspace'),
    { wrapper: fixed, initialProps: { on: 'invoices' } },
  )
  const first = result.current

  rerender({ on: 'invoices' })
  expect(result.current).toBe(first)
  expect(result.current.send).toBe(first.send)

  rerender({ on: 'clients' })
  expect(result.current).not.toBe(first)
  expect(result.current.send).not.toBe(first.send)
  expect(result.current.stop).toBe(first.stop)
  await act(() => result.current.send('Question'))
  await waitFor(() => expect(result.current.busy).toBe(false))
  expect(page).toBe('clients')
  expect(lang).toBe('en')
  // The screen the question is asked from goes along, so "what is this page?" has an answer.
  expect(path).toBe('/books/')
  window.history.pushState({}, '', '/')
})

test('a different workspace does not restore the previous workspace transcript', async () => {
  store(1)
  const { result } = renderHook(() => useHeidiChat('invoices', 'user:other-workspace'), { wrapper })
  expect(result.current.restoring).toBe(false)
  expect(result.current.messages).toEqual([])
  expect(result.current.conversationId).not.toBe('conv1')
})

const frame = (event: object) => `data: ${JSON.stringify(event)}\n\n`

test('keeps the steps of a turn and how long it took', async () => {
  server.use(
    http.post('/api/v1/heidi/chat', async () => {
      await delay(30)
      return new HttpResponse(
        frame({ type: 'status', label: 'Checking the question' }) +
          frame({ type: 'status', label: 'Writing the answer' }) +
          frame({ type: 'text', value: 'Three are overdue.' }) +
          frame({ type: 'done', usage: { tokens: 5 } }),
        { headers: { 'Content-Type': 'text/event-stream' } },
      )
    }),
  )
  const { result } = renderHook(() => useHeidiChat('invoices', 'user:workspace'), { wrapper })
  await act(() => result.current.send('Summarize my receivables'))
  await waitFor(() => expect(result.current.messages[1]?.startedAt).toBeTypeOf('number'))
  await waitFor(() => expect(result.current.busy).toBe(false))
  const answer = result.current.messages[1]
  expect(answer?.steps).toEqual(['Checking the question', 'Writing the answer'])
  expect(answer?.status).toBeUndefined()
  expect(answer?.startedAt).toBeUndefined()
  expect(answer?.workedMs).toBeGreaterThanOrEqual(25)
})

const stream = (event: unknown) =>
  new HttpResponse('data: ' + JSON.stringify(event) + '\n\n', {
    headers: { 'Content-Type': 'text/event-stream' },
  })

test('a successful approved change refreshes the open workspace view', async () => {
  let customers = ['Ana']
  const pending = {
    type: 'confirmation',
    id: 'cnf_add',
    title: 'Add Mika?',
    body: 'Add Mika',
    confirm_label: 'Add',
    tone: 'default',
  }
  server.use(
    http.post('/api/v1/heidi/chat', () => stream(pending)),
    http.post('/api/v1/heidi/chat/confirm', () => {
      customers = [...customers, 'Mika']
      return stream({ type: 'done', usage: { tokens: 0 } })
    }),
  )
  const { result } = renderHook(
    () => ({
      view: useQuery({ queryKey: ['clients', 'open-view'], queryFn: async () => [...customers] })
        .data,
      heidi: useHeidiChat('clients', 'user:workspace'),
    }),
    { wrapper },
  )
  await waitFor(() => expect(result.current.view).toEqual(['Ana']))
  await act(() => result.current.heidi.send('Add Mika'))
  await waitFor(() => expect(result.current.heidi.confirmation?.id).toBe('cnf_add'))
  await act(() => result.current.heidi.decide(true))
  await waitFor(() => expect(result.current.view).toEqual(['Ana', 'Mika']))
})

test('files always go with the message, whatever it says: the model decides on an import', async () => {
  const chat = vi.spyOn(heidiApi, 'chat').mockResolvedValue(
    new HttpResponse('data: {"type":"done","usage":{"tokens":0}}\n\n', {
      headers: { 'Content-Type': 'text/event-stream' },
    }),
  )
  const { result } = renderHook(() => useHeidiChat('invoices', 'user:workspace'), { wrapper })
  const pdf = new File(['x'], 'invoices.pdf', { type: 'application/pdf' })
  await act(() => result.current.send('Import these', [pdf]))
  await waitFor(() => expect(result.current.busy).toBe(false))
  const form = chat.mock.calls[0]?.[0]
  expect(form?.getAll('files[]')).toEqual([pdf])
  expect(form?.has('import_id')).toBe(false)
  // Nothing came back: the app's own notice, not words put in Heidi's mouth.
  expect(result.current.messages[1]).toMatchObject({ text: '', notice: 'empty' })
  chat.mockRestore()
})

const frames = (...events: object[]) =>
  new HttpResponse(
    [...events, { type: 'done', usage: { tokens: 0 } }]
      .map((event) => `data: ${JSON.stringify(event)}\n\n`)
      .join(''),
    { headers: { 'Content-Type': 'text/event-stream' } },
  )

test('keeps notices from the stream, a refusal reason apart from the answer, and ignores unknown codes', async () => {
  const replies = [
    frames({ type: 'text', value: 'Partial answer', notice: 'truncated', generated_by: 'model' }),
    frames({ type: 'text', value: 'Invoice is locked.', notice: 'failed' }),
    frames({ type: 'text', value: 'Hi', notice: 'shout' }),
  ]
  server.use(http.post('/api/v1/heidi/chat', () => replies.shift()))
  const { result } = renderHook(() => useHeidiChat('invoices', 'user:workspace'), { wrapper })
  for (const question of ['One', 'Two', 'Three']) {
    await act(() => result.current.send(question))
    await waitFor(() => expect(result.current.busy).toBe(false))
  }
  const answers = result.current.messages.filter((message) => message.role === 'assistant')
  expect(answers[0]).toMatchObject({ text: 'Partial answer', notice: 'truncated' })
  expect(answers[1]).toMatchObject({ text: '', notice: 'failed', noticeText: 'Invoice is locked.' })
  expect(answers[2]?.text).toBe('Hi')
  expect(answers[2]?.notice).toBeUndefined()
})

test('a stored conversation keeps its notices', async () => {
  store(1)
  server.use(
    http.get('/api/v1/heidi/conversations/:id', () =>
      HttpResponse.json({
        data: [
          { id: 'm1', role: 'assistant', text: '', notice: 'withheld', generated_by: 'helvetly' },
          { id: 'm2', role: 'assistant', text: 'Already sent.', notice: 'failed' },
          { id: 'm3', role: 'assistant', text: 'Hello', notice: 'bogus' },
        ],
      }),
    ),
  )
  const { result } = renderHook(() => useHeidiChat('invoices', 'user:workspace'), { wrapper })
  await waitFor(() => expect(result.current.messages).toHaveLength(3))
  expect(result.current.messages[0]).toMatchObject({ text: '', notice: 'withheld' })
  expect(result.current.messages[1]).toMatchObject({
    text: '',
    notice: 'failed',
    noticeText: 'Already sent.',
  })
  expect(result.current.messages[2]?.notice).toBeUndefined()
})
