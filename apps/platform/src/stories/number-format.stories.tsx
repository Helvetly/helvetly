import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { GeneralCard } from '@/components/settings/workspace-settings'

const session = {
  user: { id: 'usr_story', email: 'anna@example.com', name: 'Anna Muster', avatar_url: null },
  workspace: { id: 'wrk_story', name: 'Muster AG', timezone: 'Europe/Zurich' },
  role: 'owner',
  scopes: ['*:*'],
  onboarded: true,
  csrf_token: 'storybook-only',
}

let saved: unknown

const meta = {
  title: 'Settings/Number and date format',
  parameters: {
    msw: {
      handlers: [
        http.get('/api/v1/session', () => HttpResponse.json(session)),
        http.patch('/api/v1/workspace', async ({ request }) => {
          saved = await request.json()
          return HttpResponse.json({ data: { ...session.workspace, number_format: 'pl-PL' } })
        }),
      ],
    },
  },
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const field = (canvasElement: HTMLElement) => {
  const button = canvasElement.querySelector<HTMLElement>('#workspace-number-format')
  if (!button) throw new Error('No number format field')
  return button
}

/** Automatic by default: the browser's format as a live sample (a browser without a region: the Swiss one). */
export const Automatic: Story = {
  render: () => <GeneralCard name="Muster AG" timezone="Europe/Zurich" membershipRole="owner" />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(field(canvasElement)).toHaveTextContent('Automatic (browser)')
    await expect(field(canvasElement)).toHaveTextContent('1’234.56 · 31.12.2026')
    await expect(canvas.queryByText(/separators, currency position/)).toBeNull()
    await userEvent.hover(canvas.getByRole('button', { name: 'About Number and date format' }))
    const body = within(canvasElement.ownerDocument.body)
    await waitFor(() =>
      expect(body.getByRole('tooltip')).toHaveTextContent(
        /separators, currency position and date order/,
      ),
    )
  },
}

/** A chosen region, named in the interface language, with its own sample. */
export const ChosenRegion: Story = {
  render: () => (
    <GeneralCard
      name="Muster AG"
      timezone="Europe/Zurich"
      numberFormat="en-US"
      membershipRole="owner"
    />
  ),
  play: async ({ canvasElement }) => {
    await expect(field(canvasElement)).toHaveTextContent('American English')
    await expect(field(canvasElement)).toHaveTextContent('1,234.56 · 12/31/2026')
  },
}

/** Searching the list and saving sends the tag; Automatic would send null. */
export const ChooseAndSave: Story = {
  render: () => <GeneralCard name="Muster AG" timezone="Europe/Zurich" membershipRole="owner" />,
  play: async ({ canvasElement }) => {
    saved = undefined
    const canvas = within(canvasElement)
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(field(canvasElement))
    await userEvent.type(await body.findByPlaceholderText(/Search/), 'Polish')
    await userEvent.click(await body.findByRole('option', { name: /Polish \(Poland\)/ }))
    await expect(field(canvasElement)).toHaveTextContent('1234,56 · 31.12.2026')
    await userEvent.click(canvas.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(saved).toEqual({ number_format: 'pl-PL' }))
  },
}

/** A member sees the format but cannot change it. */
export const Member: Story = {
  render: () => (
    <GeneralCard
      name="Muster AG"
      timezone="Europe/Zurich"
      numberFormat="de-DE"
      membershipRole="member"
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByText('Only an owner or admin can change the format.')).toBeVisible()
    await expect(canvas.getByDisplayValue('German (Germany)')).toBeDisabled()
  },
}
