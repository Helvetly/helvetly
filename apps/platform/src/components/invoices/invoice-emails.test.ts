import { describe, expect, it } from 'vitest'

import type { InvoiceEmail } from '@/lib/invoices'

import { emailLook, instalmentOf, timingLabel } from './invoice-emails'

const email = (change: Partial<InvoiceEmail>): InvoiceEmail => ({
  id: 'e',
  kind: 'invoice',
  sent_at: '2027-01-05T09:00:00Z',
  to: [],
  cc: [],
  sent_by: null,
  confirmed: true,
  seq: null,
  level: null,
  levels: null,
  title: null,
  ...change,
})

const scheduled = {
  due_date: '2027-02-01',
  plan: null,
  instalments: {
    interval: 'monthly' as const,
    items: [1, 2, 3].map((seq) => ({
      seq,
      due_date: `2027-0${seq}-01`,
      amount: '1.00',
      effective: '1.00',
      paid: '0.00',
      open: '1.00',
      status: 'open' as const,
      reference: null,
    })),
  },
}

describe('invoice emails', () => {
  it('says when a reminder went against its due date', () => {
    expect(timingLabel('2027-01-01', '2026-12-27')).toBe('5 days before due')
    expect(timingLabel('2027-01-01', '2026-12-31')).toBe('1 day before due')
    expect(timingLabel('2027-01-01', '2027-01-01')).toBe('on the due date')
    expect(timingLabel('2027-01-01', '2027-01-04')).toBe('3 days overdue')
  })

  it('finds the instalment of a schedule or a plan partial', () => {
    expect(instalmentOf(scheduled, 2)).toEqual({ count: 3, due: '2027-02-01' })
    const partial = {
      due_date: '2027-03-10',
      instalments: null,
      plan: { id: 'p', seq: 2, count: 4 },
    }
    expect(instalmentOf(partial, 2)).toEqual({ count: 4, due: '2027-03-10' })
  })

  it('names each kind of email', () => {
    expect(emailLook(email({}), scheduled, false).title).toBe('Invoice sent')
    expect(emailLook(email({}), scheduled, true).title).toBe('Invoice sent again')
    expect(emailLook(email({ kind: 'payment_confirmation' }), scheduled, false).tone).toBe(
      'success',
    )
    const dunning = (level: number) =>
      emailLook(email({ kind: 'dunning', level, levels: 3, title: '2. Mahnung' }), scheduled, false)
    expect(dunning(1).title).toBe('Payment reminder')
    expect(dunning(2)).toMatchObject({ title: 'Reminder 2', detail: '2. Mahnung', tone: 'warning' })
    expect(dunning(3)).toMatchObject({ title: 'Final reminder', tone: 'danger' })
    expect(
      emailLook(email({ kind: 'instalment_reminder', seq: 1 }), scheduled, false),
    ).toMatchObject({
      title: 'Reminder for instalment 1 of 3',
      detail: '4 days overdue',
    })
  })
})
