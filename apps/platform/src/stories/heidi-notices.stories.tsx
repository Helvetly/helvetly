import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { expect, fn, userEvent, within } from 'storybook/test'

import { Message } from '@/components/heidi/message'
import type { ChatMessage } from '@/components/heidi/use-heidi'

const meta = { title: 'Heidi/Notices' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const answer = (id: string, change: Partial<ChatMessage>): ChatMessage => ({
  id,
  role: 'assistant',
  text: '',
  attachments: [],
  actions: [],
  state: 'done',
  ...change,
})

const retry = fn()

function Answers({ messages }: { messages: ChatMessage[] }) {
  return (
    <ul className="grid max-w-md gap-6 rounded-xl border bg-card p-4">
      {messages.map((message) => (
        <Message
          key={message.id}
          message={message}
          busy={false}
          highlighted={false}
          onRetry={retry}
          onSubmitForm={() => {}}
          onQuote={() => {}}
        />
      ))}
    </ul>
  )
}

/** Notices are the app's words in the reader's language, muted under or instead of Heidi's answer. */
export const Notices: Story = {
  render: () => (
    <Answers
      messages={[
        answer('truncated', {
          text: 'Three invoices are overdue: `2026/IN/014`, `2026/IN/017` and',
          notice: 'truncated',
        }),
        answer('declined', { notice: 'declined' }),
        answer('submitted', { notice: 'submitted' }),
        answer('done', { notice: 'done' }),
        answer('failed', {
          notice: 'failed',
          noticeText: 'An issued invoice cannot be edited. Create a credit note instead.',
        }),
        answer('withheld', { notice: 'withheld' }),
        answer('no_model', { notice: 'no_model' }),
        answer('empty', { notice: 'empty' }),
      ]}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const notes = canvas.getAllByRole('note')
    await expect(notes).toHaveLength(8)
    await expect(notes[0]).toHaveTextContent('This answer was cut short.')
    // The partial answer stays above its notice.
    const partial = await canvas.findByText(/Three invoices are overdue/)
    await expect(
      partial.compareDocumentPosition(notes[0] as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    await expect(notes[4]).toHaveTextContent('The change was not made:')
    await expect(
      await within(notes[4] as HTMLElement).findByText(/credit note instead/),
    ).toBeVisible()
    await expect(notes[6]).toHaveTextContent('Nothing was sent.')
    // Quiet: muted words, no shadow.
    await expect(getComputedStyle(notes[1] as HTMLElement).boxShadow).toBe('none')
  },
}

/** Without AI approval: the approval runs from the notice, then the question goes again. */
export const NoApproval: Story = {
  render: () => <Answers messages={[answer('no_approval', { notice: 'no_approval' })]} />,
  play: async ({ canvasElement }) => {
    retry.mockClear()
    const note = within(canvasElement).getByRole('note')
    await expect(note).toHaveTextContent('Approve and continue')
    await expect(within(note).getByRole('link', { name: 'AI approval' })).toHaveAttribute(
      'href',
      expect.stringMatching(/^\/account\/?#ai-approval$/),
    )
    await userEvent.click(within(note).getByRole('button', { name: 'Approve and send again' }))
    await expect(retry).toHaveBeenCalledOnce()
  },
}

export const NoApprovalDark: Story = {
  ...NoApproval,
  parameters: { dark: true },
}
