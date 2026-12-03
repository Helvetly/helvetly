import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { ConfirmDialog } from './confirm-dialog'

const renderDialog = () => {
  const onDecide = vi.fn<(approved: boolean) => void>()
  const view = render(
    <ConfirmDialog
      title="Delete Weber Design?"
      body="This removes the client."
      confirmLabel="Delete client"
      tone="destructive"
      onDecide={onDecide}
    />,
  )
  return { onDecide, view }
}

test('approving sends one decision, even when the dialog closes afterwards', async () => {
  const { onDecide } = renderDialog()

  await userEvent.click(screen.getByRole('button', { name: 'Delete client' }))
  await userEvent.keyboard('{Escape}')

  expect(onDecide.mock.calls).toEqual([[true]])
})

test('closing without approving declines once', async () => {
  const { onDecide } = renderDialog()

  await userEvent.keyboard('{Escape}')
  await userEvent.click(screen.getByRole('button', { name: 'Keep it' }))

  expect(onDecide.mock.calls).toEqual([[false]])
})

const renderWithAlternative = () => {
  const onDecide = vi.fn<(approved: boolean) => void>()
  const onChoose = vi.fn<() => void>()
  render(
    <ConfirmDialog
      title="Issue this credit note?"
      body="They will be owed CHF 200.00 back."
      confirmLabel="Issue credit note"
      tone="default"
      onDecide={onDecide}
      alternative={{
        label: 'Issue and record refund now',
        menuLabel: 'More ways to issue',
        onChoose,
      }}
    />,
  )
  return { onDecide, onChoose }
}

test('the split button issues from its main part', async () => {
  const { onDecide, onChoose } = renderWithAlternative()

  await userEvent.click(screen.getByRole('button', { name: 'Issue credit note' }))

  expect(onDecide.mock.calls).toEqual([[true]])
  expect(onChoose).not.toHaveBeenCalled()
})

test('the chevron offers the alternative by keyboard, and choosing it decides nothing else', async () => {
  const { onDecide, onChoose } = renderWithAlternative()

  act(() => screen.getByRole('button', { name: 'More ways to issue' }).focus())
  await userEvent.keyboard('{Enter}')
  await userEvent.click(
    await screen.findByRole('menuitem', { name: 'Issue and record refund now' }),
  )
  await userEvent.keyboard('{Escape}')

  expect(onChoose).toHaveBeenCalledOnce()
  expect(onDecide).not.toHaveBeenCalled()
})
