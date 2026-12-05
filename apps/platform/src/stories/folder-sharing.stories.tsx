import { Toaster } from '@helvetly/ui/components/sonner'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, userEvent, waitFor, within } from 'storybook/test'

import { FolderBrowser, PublicFolder, type SharedTree } from '@/app/share/folder/public-folder'
import { ShareDialog } from '@/components/documents/share-dialog'
import type { DocumentShare, DocumentShareLink, ShareOwner } from '@/lib/documents'

import { dark, desktop, pageParameters, phone } from './pages/frame'

const keller: ShareOwner = { client_id: 'cli_1', client_name: 'Keller AG' }
const names: Record<string, string> = { cli_1: 'Keller AG', cli_2: 'Meier GmbH' }

/** What the stories' folder share endpoints were asked, newest last. */
const calls: { method: string; body?: unknown }[] = []
const resets: (() => void)[] = []

/** The folder's share endpoints over in-memory lists, so a story sees its own writes. */
const folderHandlers = (owners: ShareOwner[]) => {
  let shares: DocumentShare[] = []
  let links: DocumentShareLink[] = []
  resets.push(() => {
    shares = []
    links = []
  })
  const answer = () => HttpResponse.json({ data: shares, participants: [], owners })
  return pageParameters('/documents', {}, [
    http.get('/api/v1/documents/folders/fld_1/shares', answer),
    http.post<never, { client_id: string }>(
      '/api/v1/documents/folders/fld_1/shares',
      async ({ request }) => {
        const body = await request.json()
        calls.push({ method: 'POST', body })
        shares = [
          {
            client_id: body.client_id,
            client_name: names[body.client_id] ?? body.client_id,
            shared_at: '2026-12-01T10:00:00Z',
          },
          ...shares,
        ]
        return answer()
      },
    ),
    http.get('/api/v1/clients', () =>
      HttpResponse.json({
        data: [
          { id: 'cli_1', name: 'Keller AG', city: 'Zürich', contacts: [] },
          { id: 'cli_2', name: 'Meier GmbH', city: 'Bern', contacts: [] },
        ],
      }),
    ),
    http.get('/api/v1/documents/folders/fld_1/share-links', () =>
      HttpResponse.json({ data: links }),
    ),
    http.post('/api/v1/documents/folders/fld_1/share-links', async ({ request }) => {
      calls.push({ method: 'POST link', body: await request.json() })
      const link = {
        id: 'fsl_1',
        single_use: false,
        created_at: new Date().toISOString(),
        expires_at: null,
        used_at: null,
      }
      links = [link, ...links]
      return HttpResponse.json({ data: { ...link, token: 'A'.repeat(43) } }, { status: 201 })
    }),
  ])
}

const meta = {
  title: 'Documents/Share folder',
  parameters: folderHandlers([keller]),
  globals: desktop,
  beforeEach: () => {
    calls.length = 0
    for (const reset of resets) reset()
  },
  render: () => (
    <>
      <ShareDialog
        folder={{ id: 'fld_1', name: 'Contracts', system_kind: 'contracts' }}
        onClose={() => {}}
      />
      <Toaster />
    </>
  ),
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const body = () => within(document.body)
const dialog = async () => within(await body().findByRole('dialog', { name: 'Share folder' }))

/** The folder's chip names it; the client it belongs to (its Clients/<client> folder) is preselected and shared. */
export const DefaultsToItsClient: Story = {
  play: async () => {
    const view = await dialog()
    await expect(view.getByText('Contracts')).toBeVisible()
    await expect(await view.findByText(/No client sees this folder yet/)).toBeVisible()
    const picker = view.getByRole('button', { name: /^Client/ })
    await waitFor(() => expect(picker).toHaveTextContent('Keller AG'))
    await userEvent.click(picker)
    const first = (await body().findAllByRole('option'))[0]
    await expect(first).toHaveTextContent('Its client')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(view.getByRole('button', { name: 'Share' }))
    const access = view.getByRole('region', { name: 'People with access' })
    await expect(await within(access).findByRole('link', { name: 'Keller AG' })).toBeVisible()
    await expect(calls).toEqual([{ method: 'POST', body: { client_id: 'cli_1' } }])
  },
}

/** Another client than the folder's asks first: "Not now" shares nothing, "Share" goes ahead. */
export const OtherClientConfirms: Story = {
  play: async () => {
    const view = await dialog()
    const picker = view.getByRole('button', { name: /^Client/ })
    await waitFor(() => expect(picker).toHaveTextContent('Keller AG'))
    await userEvent.click(picker)
    await userEvent.click(await body().findByRole('option', { name: /Meier GmbH/ }))
    await userEvent.click(view.getByRole('button', { name: 'Share' }))
    const confirm = within(await body().findByRole('dialog', { name: 'Share with Meier GmbH?' }))
    await expect(confirm.getByText('This folder belongs to Keller AG.')).toBeVisible()
    await userEvent.click(confirm.getByRole('button', { name: 'Not now' }))
    await expect(calls).toEqual([])
    await userEvent.click(view.getByRole('button', { name: 'Share' }))
    const again = within(await body().findByRole('dialog', { name: 'Share with Meier GmbH?' }))
    await userEvent.click(again.getByRole('button', { name: 'Share' }))
    await waitFor(() => expect(calls).toEqual([{ method: 'POST', body: { client_id: 'cli_2' } }]))
  },
}

/** A folder that belongs to no client: nothing preselected, no question asked. */
export const NoOwner: Story = {
  parameters: folderHandlers([]),
  play: async () => {
    const view = await dialog()
    await expect(await view.findByText(/No client sees this folder yet/)).toBeVisible()
    const picker = view.getByRole('button', { name: /^Client/ })
    await waitFor(() => expect(picker).toBeEnabled())
    await expect(view.getByRole('button', { name: 'Share' })).toBeDisabled()
    await userEvent.click(picker)
    await userEvent.click(await body().findByRole('option', { name: /Meier GmbH/ }))
    await userEvent.click(view.getByRole('button', { name: 'Share' }))
    await waitFor(() => expect(calls).toEqual([{ method: 'POST', body: { client_id: 'cli_2' } }]))
  },
}

/** A link to the folder opens its page; it is never one-time. */
export const FolderLink: Story = {
  play: async () => {
    const view = await dialog()
    await userEvent.click(view.getByRole('radio', { name: 'Share by link' }))
    await expect(view.queryByRole('switch', { name: 'One-time download' })).not.toBeInTheDocument()
    await expect(view.getByText(/open this folder and its subfolders/)).toBeVisible()
    await userEvent.click(view.getByRole('button', { name: 'Create link' }))
    await expect(await view.findByRole('textbox', { name: 'Share by link' })).toHaveValue(
      new URL(`/share/folder#${'A'.repeat(43)}`, window.location.origin).href,
    )
    await expect(calls).toEqual([{ method: 'POST link', body: { expires_in_seconds: 604_800 } }])
  },
}

export const FolderLinkPhone = phone(FolderLink)
export const DefaultsToItsClientDark = dark(DefaultsToItsClient)

const tree: SharedTree = {
  folders: [
    { id: 'fld_1', name: 'Handover', parent_id: null, system_kind: null },
    { id: 'fld_2', name: 'Plans', parent_id: 'fld_1', system_kind: null },
  ],
  files: [
    {
      id: 'doc_1',
      name: 'Brief.pdf',
      folder_id: 'fld_1',
      size: 61_000,
      content_type: 'application/pdf',
    },
    {
      id: 'doc_2',
      name: 'Ground floor plan with a long name.pdf',
      folder_id: 'fld_2',
      size: 1_200_000,
      content_type: 'application/pdf',
    },
  ],
}
const token = 'B'.repeat(43)

/** The link's page: subfolders open in place, the path leads back, each file downloads by a POST with the token. */
export const PublicFolderPage: Story = {
  parameters: pageParameters('/share/folder', {}, [
    http.post('/api/v1/public/folder-share', async ({ request }) =>
      new URLSearchParams(await request.text()).get('token') === token
        ? HttpResponse.json(tree)
        : new HttpResponse('This link is invalid, expired, or revoked.', { status: 404 }),
    ),
  ]),
  beforeEach: () => {
    const before = window.location.href
    window.history.replaceState(null, '', `#${token}`)
    return () => window.history.replaceState(null, '', before)
  },
  render: () => <PublicFolder />,
  play: async ({ canvasElement }) => {
    const page = within(canvasElement)
    await expect(await page.findByRole('heading', { name: 'Shared folder' })).toBeVisible()
    await expect(await page.findByText('Brief.pdf')).toBeVisible()
    const form = page.getByRole('button', { name: 'Download Brief.pdf' }).closest('form')
    await expect(form).toHaveAttribute('action', '/api/v1/public/folder-share/download')
    await expect(form?.querySelector('input[name="token"]')).toHaveValue(token)
    await expect(form?.querySelector('input[name="document_id"]')).toHaveValue('doc_1')
    await userEvent.click(page.getByRole('button', { name: 'Plans' }))
    await expect(await page.findByText('Ground floor plan with a long name.pdf')).toBeVisible()
    await expect(page.queryByText('Brief.pdf')).not.toBeInTheDocument()
    const path = within(page.getByRole('navigation', { name: 'Folder path' }))
    await userEvent.click(path.getByRole('button', { name: 'Handover' }))
    await expect(await page.findByText('Brief.pdf')).toBeVisible()
  },
}

export const PublicFolderPagePhone = phone(PublicFolderPage)
export const PublicFolderPageDark = dark(PublicFolderPage)

/** A link that no longer opens anything says so, as every invalid, expired or revoked one does. */
export const PublicFolderRevoked: Story = {
  ...PublicFolderPage,
  parameters: pageParameters('/share/folder', {}, [
    http.post('/api/v1/public/folder-share', () => new HttpResponse('Gone', { status: 404 })),
  ]),
  play: async ({ canvasElement }) => {
    await expect(
      await within(canvasElement).findByText('This link is invalid, expired, or revoked.'),
    ).toBeVisible()
  },
}

/** An empty folder. */
export const PublicFolderEmpty: Story = {
  render: () => (
    <FolderBrowser
      tree={{
        folders: [{ id: 'fld_1', name: 'Empty', parent_id: null, system_kind: null }],
        files: [],
      }}
      token={token}
    />
  ),
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).getByText('This folder is empty.')).toBeVisible()
  },
}
