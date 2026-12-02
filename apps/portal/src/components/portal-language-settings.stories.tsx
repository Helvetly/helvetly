import { Toaster } from '@helvetly/ui/components/sonner'
import { setCsrfToken } from '@helvetly/ui/lib/http'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { delay, http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { portalHandlers, portalPreferences, portalSession } from '@/mocks/portal'

import { PortalLanguageSettings } from './portal-language-settings'

const meta = {
  title: 'Portal/Language settings',
  parameters: { msw: { handlers: portalHandlers } },
  beforeEach: () => setCsrfToken(portalSession.csrf_token),
  render: () => (
    <>
      <PortalLanguageSettings />
      <Toaster />
    </>
  ),
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const P = '/api/v1/public/portal/preferences'
let sent: unknown

/** Both languages in their own names: the portal's in the interface language, the emails' in the client's. */
export const Shows: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByLabelText('Portal language')).toHaveTextContent('English')
    await expect(canvas.getByLabelText('Emails and documents')).toHaveTextContent('Deutsch')
  },
}

export const ShowsDark: Story = { ...Shows, parameters: { ...meta.parameters, dark: true } }

export const ShowsPhone: Story = {
  ...Shows,
  parameters: {
    ...meta.parameters,
    viewport: {
      options: { phone: { name: 'Phone', styles: { width: '390px', height: '844px' } } },
    },
  },
  globals: { viewport: { value: 'phone' } },
}

/** The emails' language saves at once (no approval), the fields locked while it does; a toast confirms it. */
export const SavesEmailLanguage: Story = {
  parameters: {
    msw: {
      handlers: [
        http.put(P, async ({ request }) => {
          sent = await request.json()
          await delay(300)
          return HttpResponse.json({ ...portalPreferences, email_language: 'fr' })
        }),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const page = within(canvasElement.ownerDocument.body)
    // Only the four languages emails are written in.
    await userEvent.click(await canvas.findByLabelText('Emails and documents'))
    await expect(page.getAllByRole('option')).toHaveLength(4)
    await userEvent.click(page.getByRole('option', { name: /Français/ }))
    await expect(canvas.getByLabelText('Portal language')).toBeDisabled()
    await expect(
      await page.findByText('Language of emails and documents saved'),
    ).toBeInTheDocument() // the toast
    await expect(sent).toEqual({ email_language: 'fr' })
    await waitFor(() =>
      expect(canvas.getByLabelText('Emails and documents')).toHaveTextContent('Français'),
    )
    await expect(canvas.getByLabelText('Portal language')).toBeEnabled()
  },
}

/** A refused save says why and keeps the page in its language (no reload). */
export const PortalLanguageRefused: Story = {
  parameters: {
    msw: {
      handlers: [
        http.put(P, () =>
          HttpResponse.json(
            { error: { code: 'preview_read_only', message: 'This is a read-only preview.' } },
            { status: 403 },
          ),
        ),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const page = within(canvasElement.ownerDocument.body)
    await userEvent.click(await canvas.findByLabelText('Portal language'))
    await expect(page.getAllByRole('option')).toHaveLength(7)
    await userEvent.click(page.getByRole('option', { name: /Svenska/ }))
    await expect(await page.findByText('This is a read-only preview.')).toBeInTheDocument() // the toast
    await expect(canvas.getByLabelText('Portal language')).toHaveTextContent('English')
  },
}

/** Loading the languages failed: the section offers to try again. */
export const LoadError: Story = {
  parameters: {
    msw: {
      handlers: [
        http.get(P, () =>
          HttpResponse.json({ error: { code: 'x', message: 'x' } }, { status: 500 }),
        ),
        ...portalHandlers,
      ],
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('button', { name: /try again/i })).toBeVisible()
  },
}
