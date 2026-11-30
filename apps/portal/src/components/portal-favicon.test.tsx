import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, waitFor } from '@testing-library/react'
import { setupServer } from 'msw/node'

import { portalKeys } from '@/lib/portal'
import { portalHandlers, portalScope, scopedPortal } from '@/mocks/portal'

import { PortalFavicon } from './portal-favicon'

const server = setupServer(...portalHandlers)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const defaultIcon = '/icon.svg?v=1'
let nextIcon: HTMLLinkElement
beforeEach(() => {
  document.head.replaceChildren()
  nextIcon = document.createElement('link')
  nextIcon.rel = 'icon'
  nextIcon.type = 'image/svg+xml'
  nextIcon.setAttribute('href', defaultIcon)
  document.head.append(nextIcon)
})

const show = (client = new QueryClient()) => ({
  client,
  ...render(
    <QueryClientProvider client={client}>
      <PortalFavicon />
    </QueryClientProvider>,
  ),
})

const iconHrefs = () =>
  Array.from(
    document.head.querySelectorAll('link[rel~="icon"], link[rel="apple-touch-icon"]'),
    (l) => l.getAttribute('href'),
  )

test('the tab shows the workspace logo, and the default icon again when it goes', async () => {
  const icon = '/w/mueller-treuhand/api/v1/public/portal/scope/icon?v=logo1'
  server.use(scopedPortal({ ...portalScope, logo_url: 'logo', icon_url: icon }))
  const { unmount } = show()
  await waitFor(() => expect(iconHrefs()).toEqual([icon, icon]))
  expect(nextIcon.type).toBe('image/png')
  expect(document.head.querySelector('link[rel="apple-touch-icon"]')).not.toBeNull()
  unmount()
  expect(iconHrefs()).toEqual([defaultIcon])
  expect(nextIcon.type).toBe('image/svg+xml')
})

test.each([
  ['a workspace without a logo', () => server.use(scopedPortal())],
  ['the shared portal', () => {}],
])('%s keeps the portal default icon', async (_, setup) => {
  setup()
  const { client } = show()
  await waitFor(() => expect(client.getQueryState(portalKeys.scope)?.status).toBe('success'))
  expect(iconHrefs()).toEqual([defaultIcon])
})
