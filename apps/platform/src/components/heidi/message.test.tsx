import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'

import { messageTime, Notice } from './message'
import type { ChatMessage } from './use-heidi'

test('shows the clock for today and the day as well for another day', () => {
  const now = new Date(2026, 10, 11, 9, 0)
  expect(messageTime(new Date(2026, 10, 11, 8, 31), now)).toBe('08:31')
  expect(messageTime(new Date(2026, 10, 10, 17, 5), now)).toBe('10 Nov, 17:05')
})

const answer = (change: Partial<ChatMessage>): ChatMessage => ({
  id: 'a1',
  role: 'assistant',
  text: '',
  attachments: [],
  actions: [],
  state: 'done',
  ...change,
})

test('words a notice in the app and shows a refusal reason under its lead', async () => {
  const { rerender } = render(
    <Notice message={answer({ notice: 'truncated' })} busy={false} onRetry={vi.fn<() => void>()} />,
  )
  expect(screen.getByRole('note')).toHaveTextContent('This answer was cut short.')

  rerender(
    <Notice
      message={answer({ notice: 'failed', noticeText: 'The invoice is already sent.' })}
      busy={false}
      onRetry={vi.fn<() => void>()}
    />,
  )
  expect(screen.getByRole('note')).toHaveTextContent('The change was not made:')
  expect(await screen.findByText('The invoice is already sent.')).toBeVisible()

  rerender(<Notice message={answer({})} busy={false} onRetry={vi.fn<() => void>()} />)
  expect(screen.queryByRole('note')).not.toBeInTheDocument()
})

test('without AI approval it offers the approval, then sends the question again', async () => {
  const onRetry = vi.fn<() => void>()
  render(<Notice message={answer({ notice: 'no_approval' })} busy={false} onRetry={onRetry} />)
  expect(screen.getByRole('note')).toHaveTextContent('Nothing was sent.')
  expect(screen.getByRole('link', { name: 'AI approval' })).toHaveAttribute(
    'href',
    expect.stringMatching(/^\/account\/?#ai-approval$/),
  )
  // Outside the approval provider ensure() approves at once.
  await userEvent.click(screen.getByRole('button', { name: 'Approve and send again' }))
  expect(onRetry).toHaveBeenCalledOnce()
})
