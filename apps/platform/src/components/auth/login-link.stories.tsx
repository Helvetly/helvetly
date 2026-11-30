import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, within } from 'storybook/test'

import { LoginLink } from './login-link'

const meta = {
  title: 'Auth/LoginLink',
  component: LoginLink,
  args: { token: 'operator-token' },
  parameters: { bare: true, ownMain: true },
} satisfies Meta<typeof LoginLink>
export default meta
type Story = StoryObj<typeof meta>

export const Idle: Story = {
  parameters: {
    msw: {
      handlers: [
        http.post('/api/v1/auth/login-link', () =>
          HttpResponse.json({ csrf_token: 'csrf', next: '/' }, { status: 201 }),
        ),
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('heading', { name: 'Sign in to Helvetly' })).toBeVisible()
    await expect(canvas.queryByRole('alert')).toBeNull()
    const button = canvas.getByRole('button', { name: 'Continue' })
    await userEvent.click(button)
    await expect(button).toBeDisabled()
  },
}

export const Used: Story = {
  parameters: {
    msw: {
      handlers: [
        http.post('/api/v1/auth/login-link', () =>
          HttpResponse.json(
            { error: { code: 'link_invalid', message: 'This link is invalid, used or expired.' } },
            { status: 410 },
          ),
        ),
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(canvas.getByRole('button', { name: 'Continue' }))
    await expect(await canvas.findByRole('alert')).toHaveTextContent(
      'This link is invalid, used or expired.',
    )
    await expect(canvas.queryByRole('button', { name: 'Continue' })).toBeNull()
    await expect(canvas.getByRole('link', { name: 'Sign in another way' })).toBeVisible()
  },
}

export const Incomplete: Story = {
  args: { token: '' },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('alert')).toHaveTextContent(
      'This link is invalid, used or expired.',
    )
    await expect(canvas.queryByRole('button', { name: 'Continue' })).toBeNull()
  },
}

export const Dark: Story = { ...Used, parameters: { ...Used.parameters, dark: true } }
