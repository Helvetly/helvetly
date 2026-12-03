import {
  createEventParser,
  heidiErrorText,
  heidiStepLabel,
  toHeidiEvent,
  type HeidiEvent,
} from './heidi'

const parseAll = (chunks: string[]) => {
  const events: HeidiEvent[] = []
  const parse = createEventParser((event) => events.push(event))
  chunks.forEach(parse)
  return events
}

test('joins a frame cut across chunks', () => {
  expect(
    parseAll([
      'data: {"type":"te',
      'xt","value":"Hi"}\n',
      '\ndata: {"type":"status",',
      '"label":"Looking"}\n\n',
    ]),
  ).toEqual([
    { type: 'text', value: 'Hi' },
    { type: 'status', label: 'Looking' },
  ])
})

test('skips unknown, malformed and invalid frames', () => {
  const events = parseAll([
    'data: {"type":"thinking","value":"x"}\n\n',
    'data: not json\n\n',
    ': keep-alive comment\n\n',
    'data: {"type":"text"}\n\n',
    'data: {"type":"actions","actions":[{"id":"open_client","label":"Open"},{"id":"create_invoice","label":"New"}]}\n\n',
    'data: {"type":"done","usage":{"tokens":42}}\n\n',
  ])
  expect(events).toEqual([
    // open_client without client_id is dropped, the valid action stays.
    { type: 'actions', actions: [{ id: 'create_invoice', label: 'New' }] },
    { type: 'done', usage: { tokens: 42 } },
  ])
})

test('keeps an unfinished frame until its end arrives', () => {
  const events: HeidiEvent[] = []
  const parse = createEventParser((event) => events.push(event))
  parse('data: {"type":"text","value":"a"}')
  expect(events).toHaveLength(0)
  parse('\r\n\r\n')
  expect(events).toEqual([{ type: 'text', value: 'a' }])
})

test('keeps valid records and drops malformed ones', () => {
  const records = [
    { kind: 'client', id: 'c1', title: 'John', detail: 'Client 1', status: 'active' },
    { kind: 'client', id: 'c2', title: 'Ann', status: 'archived' },
    {
      kind: 'invoice',
      id: 'i1',
      title: '2026-001',
      status: 'overdue',
      amount: '12.50',
      currency: 'CHF',
    },
    { kind: 'invoice', id: 'i2', title: '2026-002', status: 'overdue', currency: 'CHF' },
    { kind: 'invoice', id: 'i3', title: '2026-003', status: 'lost', amount: '1', currency: 'CHF' },
    { kind: 'engagement', id: 'e1', title: 'Retainer' },
    {
      kind: 'engagement',
      id: 'e2',
      title: 'Support',
      progress: { used: '1', available: '4', unit: 'hour' },
    },
    { kind: 'engagement', id: 'e3', title: 'Bad', progress: { used: 1 } },
    { kind: 'expense', id: 'x1', title: 'Lunch' },
    { kind: 'client', id: 'c3', title: 'Detail', detail: 3, status: 'active' },
  ]
  const [event] = parseAll([`data: ${JSON.stringify({ type: 'records', records })}\n\n`])
  expect(event).toEqual({
    type: 'records',
    records: [
      { kind: 'client', id: 'c1', title: 'John', detail: 'Client 1', status: 'active' },
      {
        kind: 'invoice',
        id: 'i1',
        title: '2026-001',
        detail: undefined,
        status: 'overdue',
        amount: '12.50',
        currency: 'CHF',
      },
      { kind: 'engagement', id: 'e1', title: 'Retainer', detail: undefined },
      {
        kind: 'engagement',
        id: 'e2',
        title: 'Support',
        detail: undefined,
        progress: { used: '1', available: '4', unit: 'hour' },
      },
    ],
  })
})

test('caps the records of one answer', () => {
  const records = Array.from({ length: 30 }, (_, index) => ({
    kind: 'client',
    id: `c${index}`,
    title: `Client ${index}`,
    status: 'active',
  }))
  const [event] = parseAll([`data: ${JSON.stringify({ type: 'records', records })}\n\n`])
  expect(event?.type === 'records' && event.records).toHaveLength(20)
})

test('keeps who generated an answer and drops an unknown marker', () => {
  expect(toHeidiEvent({ type: 'text', value: 'a', generated_by: 'model' })).toEqual({
    type: 'text',
    value: 'a',
    generated_by: 'model',
  })
  expect(toHeidiEvent({ type: 'text', value: 'a', generated_by: 'helvetly' })).toEqual({
    type: 'text',
    value: 'a',
    generated_by: 'helvetly',
  })
  expect(toHeidiEvent({ type: 'text', value: 'a', generated_by: 'gpt' })).toEqual({
    type: 'text',
    value: 'a',
  })
})

describe('heidi errors', () => {
  it('keeps the code of an error frame', () => {
    expect(toHeidiEvent({ type: 'error', code: 'heidi_busy', message: 'Busy.' })).toEqual({
      type: 'error',
      code: 'heidi_busy',
      message: 'Busy.',
    })
    expect(toHeidiEvent({ type: 'error', message: 'Old server.' })).toEqual({
      type: 'error',
      message: 'Old server.',
    })
  })
  it.each([
    [
      'heidi_provider_unavailable',
      "Heidi couldn't answer right now. Nothing was changed. Try again in a moment.",
    ],
    ['heidi_busy', 'Heidi is busy right now. Try again in a minute.'],
    ['heidi_ai_misconfigured', 'AI is not configured correctly. Check the model settings.'],
    ['heidi_paused', "Heidi's AI answers are paused for now. Try again later."],
  ])("words %s in the reader's language", (code, text) =>
    expect(heidiErrorText(code, 'Server words.')).toBe(text),
  )
  it('shows the server words for an unknown code', () =>
    expect(heidiErrorText('quota_exceeded', 'Allowance used.')).toBe('Allowance used.'))
})

test('reads session records and the open_session action', () => {
  const records = [
    {
      kind: 'session',
      id: 'soc_1',
      title: 'Coaching',
      detail: 'Tue 1 Dec 2026, 09:00 · Müller AG',
      status: 'cancelled_late',
    },
    { kind: 'session', id: 'soc_2', title: 'Unknown status', status: 'gone' },
  ]
  const actions = [
    { id: 'open_session', occurrence_id: 'soc_1', label: 'Open session' },
    { id: 'open_session', label: 'No id' },
  ]
  const [recordsEvent, actionsEvent] = parseAll([
    `data: ${JSON.stringify({ type: 'records', records })}\n\n`,
    `data: ${JSON.stringify({ type: 'actions', actions })}\n\n`,
  ])
  expect(recordsEvent).toEqual({ type: 'records', records: [records[0]] })
  expect(actionsEvent).toEqual({ type: 'actions', actions: [actions[0]] })
})

test('keeps a confirmation’s digest, changes and known effects, and drops malformed ones', () => {
  const event = toHeidiEvent({
    type: 'confirmation',
    id: 'cnf_1',
    title: 'Record refund',
    body: 'Refund the last 3 instalments.',
    confirm_label: 'Record refund',
    tone: 'default',
    digest: 'abc',
    target: '2026/IN/020',
    changes: [
      { field: 'amount', to: 'CHF 805.80' },
      { field: 'name', from: 'A', to: 'B' },
      { to: 'x' },
    ],
    effects: [{ kind: 'financial' }, { kind: 'email', detail: 'a@b.test' }, { kind: 'launch' }],
  })
  expect(event).toEqual({
    type: 'confirmation',
    id: 'cnf_1',
    title: 'Record refund',
    body: 'Refund the last 3 instalments.',
    confirm_label: 'Record refund',
    tone: 'default',
    digest: 'abc',
    target: '2026/IN/020',
    changes: [
      { field: 'amount', to: 'CHF 805.80' },
      { field: 'name', from: 'A', to: 'B' },
    ],
    effects: [{ kind: 'financial' }, { kind: 'email', detail: 'a@b.test' }],
  })
})

const frame = (actions: unknown[]) => `data: ${JSON.stringify({ type: 'actions', actions })}\n\n`

const actions = (list: unknown[]) => {
  const [event] = parseAll([frame(list)])
  return event?.type === 'actions' ? event.actions.map((action) => action.id) : []
}

test('keeps only client actions the platform can run safely', () => {
  expect(
    actions([
      { id: 'set_language', label: 'Deutsch', value: 'de' },
      { id: 'open_page', label: 'Overdue', href: '/invoices?status=overdue' },
    ]),
  ).toEqual(['set_language', 'open_page'])
  expect(
    actions([
      { id: 'set_language', label: 'Polski', value: 'pl' },
      { id: 'set_theme', label: 'Neon', value: 'neon' },
      { id: 'open_page', label: 'Away', href: 'https://evil.test/invoices' },
      { id: 'open_page', label: 'Key', href: '/invoices?next=/x' },
    ]),
  ).toEqual([])
  expect(
    actions([
      { id: 'set_theme', label: 'Dark', value: 'dark' },
      { id: 'toggle_sidebar', label: 'Sidebar' },
    ]),
  ).toEqual(['set_theme', 'toggle_sidebar'])
})

test('a text frame keeps a known notice and drops an unknown one', () => {
  expect(
    parseAll([
      'data: {"type":"text","value":"","notice":"no_model","generated_by":"helvetly"}\n\n',
      'data: {"type":"text","value":"Hi","notice":"<script>"}\n\n',
      'data: {"type":"text","value":"Hi","notice":7}\n\n',
    ]),
  ).toEqual([
    { type: 'text', value: '', notice: 'no_model', generated_by: 'helvetly' },
    { type: 'text', value: 'Hi' },
    { type: 'text', value: 'Hi' },
  ])
})

test('shows known step labels in the reader language and others as sent', () => {
  expect(heidiStepLabel('Checking the question')).toBe('Checking the question')
  expect(heidiStepLabel('Reading invoice.pdf')).toBe('Reading invoice.pdf')
  expect(heidiStepLabel('Reading 3 attachments')).toBe('Reading 3 attachments')
  expect(heidiStepLabel('Looking up clients')).toBe('Looking up clients')
  expect(heidiStepLabel('constructor')).toBe('constructor')
})
