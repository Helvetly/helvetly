import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { expect, fn, userEvent, within } from 'storybook/test'

import { HeidiConfirmCard } from '@/components/heidi/confirm-card'
import type { HeidiConfirmation } from '@/lib/heidi'

const meta = { title: 'Heidi/Confirmation' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const deleteClient: HeidiConfirmation = {
  type: 'confirmation',
  id: 'cnf_delete',
  title: 'Delete client',
  body: 'Alba GmbH has no open invoices. Its invoices stay in your records.',
  confirm_label: 'Delete client',
  tone: 'destructive',
  digest: 'dgst_delete',
  target: 'Alba GmbH',
  effects: [
    { kind: 'delete', detail: 'Alba GmbH' },
    { kind: 'portal_sign_out' },
    { kind: 'sessions_cancelled' },
  ],
}

const recordRefund: HeidiConfirmation = {
  type: 'confirmation',
  id: 'cnf_refund',
  title: 'Record refund',
  body: 'Record the refund of the last 3 instalments on 2026/IN/020.',
  confirm_label: 'Record refund',
  tone: 'default',
  digest: 'dgst_refund',
  target: '2026/IN/020 · Hana Janekova',
  changes: [
    { field: 'amount', to: 'CHF 805.80' },
    { field: 'due_date', from: '2026-12-01', to: '2026-12-15' },
  ],
  effects: [{ kind: 'financial' }],
}

const decideDelete = fn()
const decideRefund = fn()

/** A destructive write: its record and every consequence are listed, and the confirm button is destructive. */
export const DeleteClient: Story = {
  render: () => <HeidiConfirmCard confirmation={deleteClient} onDecide={decideDelete} />,
  play: async () => {
    decideDelete.mockClear()
    const page = within(document.body)
    const dialog = within(await page.findByRole('dialog', { name: 'Heidi will: Delete client' }))
    await expect(dialog.getByText('Alba GmbH', { selector: 'span' })).toBeVisible()
    const effects = within(dialog.getByRole('list', { name: 'What else happens' }))
    await expect(effects.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Deletes Alba GmbH',
      'Signs the client out of the client portal',
      'Cancels the client’s upcoming sessions without emailing them',
    ])
    const confirm = dialog.getByRole('button', { name: 'Delete client' })
    await expect(confirm).toHaveAttribute('data-variant', 'destructive')
    await userEvent.click(confirm)
    await expect(decideDelete).toHaveBeenCalledOnce()
    await expect(decideDelete).toHaveBeenCalledWith(true)
  },
}

/** Values the write sets, old → new where the record had one; Cancel declines. */
export const RecordRefund: Story = {
  render: () => <HeidiConfirmCard confirmation={recordRefund} onDecide={decideRefund} />,
  play: async () => {
    decideRefund.mockClear()
    const page = within(document.body)
    const dialog = within(await page.findByRole('dialog', { name: 'Heidi will: Record refund' }))
    const changes = within(dialog.getByRole('list', { name: 'What changes' }))
    await expect(changes.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'Amount: CHF 805.80',
      'Due date: 2026-12-01 → 2026-12-15',
    ])
    await expect(dialog.getByText('2026-12-01').tagName).toBe('DEL')
    await expect(
      dialog.getByText('Records it in the financial log, which cannot be edited later'),
    ).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Record refund' })).not.toHaveAttribute(
      'data-variant',
      'destructive',
    )
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await expect(decideRefund).toHaveBeenCalledOnce()
    await expect(decideRefund).toHaveBeenCalledWith(false)
  },
}
