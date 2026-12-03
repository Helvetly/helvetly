import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { expect, spyOn, userEvent, waitFor, within } from 'storybook/test'

import { Message } from '@/components/heidi/message'

const meta = { title: 'Heidi/Steps' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const must = <T,>(value: T | undefined): T => {
  if (value === undefined) throw new Error('missing element')
  return value
}

const answer = [
  'Issue a credit note for the cancelled half of `2026/IN/020`: CHF 805.80, VAT 8.1% included.',
  '',
  '1. Open the invoice `2026/IN/020`.',
  '2. Open the **…** menu and click **Create credit note**.',
  '3. Set the amount to **CHF 805.80** and click **Issue**.',
  '',
  'Shall I create and issue it for you?',
].join('\n')

/**
 * Steps in an answer: a recommendation, then one numbered step per line with UI labels in bold, then the offer.
 * Identifiers are quiet chips that copy themselves.
 */
export const NumberedSteps: Story = {
  render: () => (
    <ul className="max-w-md rounded-xl border bg-card p-4">
      <Message
        message={{
          id: 'steps',
          role: 'assistant',
          text: answer,
          attachments: [],
          actions: [],
          state: 'done',
        }}
        busy={false}
        highlighted={false}
        onRetry={() => {}}
        onSubmitForm={() => {}}
        onQuote={() => {}}
      />
    </ul>
  ),
  play: async ({ canvasElement }) => {
    // The answer's text is revealed after mount.
    const list = await waitFor(() => {
      const ol = canvasElement.querySelector('ol')
      if (!ol) throw new Error('no numbered list yet')
      return ol
    })
    // Visible numbers, not a run-on paragraph.
    await expect(getComputedStyle(list).listStyleType).toBe('decimal')
    const steps = within(list).getAllByRole('listitem')
    await expect(steps).toHaveLength(3)
    const [first, second] = [must(steps[0]), must(steps[1])]
    await expect(second).toHaveTextContent('Open the … menu and click Create credit note.')
    // Space between steps, and the labels stand out.
    await expect(
      second.getBoundingClientRect().top - first.getBoundingClientRect().bottom,
    ).toBeGreaterThanOrEqual(4)
    const label = within(second).getByText('Create credit note')
    await expect(Number(getComputedStyle(label).fontWeight)).toBeGreaterThanOrEqual(600)
    // The offer follows the steps as its own paragraph.
    await expect(list.nextElementSibling).toHaveTextContent('Shall I create and issue it for you?')
    // An identifier is a chip: a click copies it.
    const writeText = spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    const chip = must(within(canvasElement).getAllByRole('button', { name: 'Copy 2026/IN/020' })[0])
    await expect(getComputedStyle(chip).fontFamily).toMatch(/mono/i)
    await userEvent.click(chip)
    await expect(writeText).toHaveBeenCalledWith('2026/IN/020')
    await waitFor(() => expect(chip).toHaveAttribute('data-copied', 'true'))
    chip.blur()
    writeText.mockRestore()
  },
}

export const NumberedStepsDark: Story = { ...NumberedSteps, parameters: { dark: true } }
