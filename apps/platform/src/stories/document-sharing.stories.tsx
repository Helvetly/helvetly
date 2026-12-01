import { Toaster } from '@helvetly/ui/components/sonner'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, fn, spyOn, userEvent, waitFor, within } from 'storybook/test'

import { ItemsView } from '@/components/documents/items-view'
import { Preview } from '@/components/documents/preview'
import { fileKey } from '@/components/documents/selection'
import { ShareDialog } from '@/components/documents/share-dialog'
import type { DocFile, DocumentShare, DocumentShareLink, RecordShare } from '@/lib/documents'

import { desktop, pageParameters } from './pages/frame'

const file = (change: Partial<DocFile> = {}): DocFile => ({
  id: 'doc_1',
  name: '2025-IN-002.pdf',
  folder_id: null,
  folder: null,
  size: 61_000,
  content_type: 'application/pdf',
  kind: 'pdf',
  sha256: null,
  tags: [],
  ai_filing: null,
  previewable: false,
  links: [],
  shared_with: [],
  retained_until: null,
  uploaded_by: null,
  created_at: '2026-11-18T10:00:00Z',
  updated_at: '2026-11-18T10:00:00Z',
  deleted_at: null,
  deleted_by: null,
  purge_at: null,
  ...change,
})

const keller: DocumentShare = {
  client_id: 'cli_1',
  client_name: 'Keller AG',
  shared_at: '2026-11-01T10:00:00Z',
}
const meier: DocumentShare = {
  client_id: 'cli_2',
  client_name: 'Meier GmbH',
  shared_at: '2026-11-10T10:00:00Z',
  expires_at: '2027-01-31T12:00:00Z',
}
const names: Record<string, string> = { cli_1: 'Keller AG', cli_2: 'Meier GmbH' }
const usedLink: DocumentShareLink = {
  id: 'dsl_0',
  created_at: '2026-11-20T09:00:00Z',
  expires_at: null,
  single_use: true,
  used_at: '2026-11-21T09:00:00Z',
}

const clientOf = (request: Request) => new URL(request.url).searchParams.get('client_id')

/** Each handler set's way back to its start, so a story never sees another's writes. */
const resets: (() => void)[] = []

/** What the stories' share endpoints were asked, newest last. */
const calls: { method: string; client?: string | null; body?: unknown }[] = []

/** The share endpoints over an in-memory list, so a story sees its own writes; `hr` answers like an HR file. */
const shareHandlers = (
  start: DocumentShare[],
  {
    links: startLinks = [],
    hr = false,
    doc,
    records = [],
  }: { links?: DocumentShareLink[]; hr?: boolean; doc?: DocFile; records?: RecordShare[] } = {},
) => {
  let shares = [...start]
  let links = [...startLinks]
  resets.push(() => {
    shares = [...start]
    links = [...startLinks]
  })
  return pageParameters('/documents', {}, [
    ...(doc ? [http.get('/api/v1/documents/doc_1', () => HttpResponse.json({ data: doc }))] : []),
    ...(hr
      ? [
          http.get('/api/v1/documents/doc_1/shares', () =>
            HttpResponse.json(
              { error: { code: 'not_found', message: 'Not found.' } },
              { status: 404 },
            ),
          ),
          http.get('/api/v1/documents/doc_1/share-links', () =>
            HttpResponse.json(
              { error: { code: 'not_found', message: 'Not found.' } },
              { status: 404 },
            ),
          ),
        ]
      : []),
    http.get('/api/v1/documents/doc_1/shares', () => HttpResponse.json({ data: shares, records })),
    http.get('/api/v1/clients', () =>
      HttpResponse.json({
        data: [
          { id: 'cli_1', name: 'Keller AG', city: 'Zürich', contacts: [] },
          { id: 'cli_2', name: 'Meier GmbH', city: 'Bern', contacts: [] },
        ],
      }),
    ),
    http.post<never, { client_id: string; expires_in_seconds?: number }>(
      '/api/v1/documents/doc_1/shares',
      async ({ request }) => {
        const body = await request.json()
        calls.push({ method: 'POST', client: body.client_id, body })
        shares = [
          {
            client_id: body.client_id,
            client_name: names[body.client_id] ?? body.client_id,
            shared_at: '2026-11-23T10:00:00Z',
            expires_at: body.expires_in_seconds
              ? new Date(Date.now() + body.expires_in_seconds * 1000).toISOString()
              : undefined,
          },
          ...shares,
        ]
        return new HttpResponse(null, { status: 204 })
      },
    ),
    http.put<never, { expires_in_seconds: number | null }>(
      '/api/v1/documents/doc_1/shares',
      async ({ request }) => {
        const body = await request.json()
        const client = clientOf(request)
        calls.push({ method: 'PUT', client, body })
        shares = shares.map((share) =>
          share.client_id === client
            ? {
                ...share,
                expires_at: body.expires_in_seconds
                  ? new Date(Date.now() + body.expires_in_seconds * 1000).toISOString()
                  : undefined,
              }
            : share,
        )
        return new HttpResponse(null, { status: 204 })
      },
    ),
    http.delete('/api/v1/documents/doc_1/shares', ({ request }) => {
      const client = clientOf(request)
      calls.push({ method: 'DELETE', client })
      shares = shares.filter((share) => share.client_id !== client)
      return new HttpResponse(null, { status: 204 })
    }),
    http.get('/api/v1/documents/doc_1/share-links', () => HttpResponse.json({ data: links })),
    http.post<never, { single_use: boolean; expires_in_seconds?: number }>(
      '/api/v1/documents/doc_1/share-links',
      async ({ request }) => {
        const body = await request.json()
        const now = new Date()
        const link = {
          id: 'dsl_1',
          single_use: body.single_use,
          created_at: now.toISOString(),
          expires_at: body.expires_in_seconds
            ? new Date(now.getTime() + body.expires_in_seconds * 1000).toISOString()
            : null,
          used_at: null,
        }
        links = [link, ...links]
        return HttpResponse.json({ data: { ...link, token: 'A'.repeat(43) } }, { status: 201 })
      },
    ),
    http.delete('/api/v1/documents/doc_1/share-links', ({ request }) => {
      const id = new URL(request.url).searchParams.get('id')
      links = links.filter((link) => link.id !== id)
      return new HttpResponse(null, { status: 204 })
    }),
  ])
}

const linkedToMeier = file({
  links: [{ type: 'client', id: 'cli_2', label: 'Meier GmbH', retains: false }],
})

const meta = {
  title: 'Documents/Share with client',
  parameters: shareHandlers([]),
  globals: desktop,
  beforeEach: () => {
    calls.length = 0
    for (const reset of resets) reset()
  },
  render: () => (
    <>
      <ShareDialog file={linkedToMeier} onClose={() => {}} />
      <Toaster />
    </>
  ),
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const body = () => within(document.body)
const dialog = async () => within(await body().findByRole('dialog', { name: 'Share document' }))

/** Nobody yet, as it opens. */
export const Empty: Story = {
  play: async () => {
    const view = await dialog()
    await expect(await view.findByText(/No client sees this file yet/)).toBeVisible()
  },
}

/** Nobody yet: one friendly line; the linked client is suggested first and preselected. */
export const ShareWithLinkedClient: Story = {
  play: async () => {
    const view = await dialog()
    await expect(await view.findByText(/No client sees this file yet/)).toBeVisible()
    await expect(view.getByText('2025-IN-002.pdf')).toBeVisible()
    await expect(view.getByText('61 KB')).toBeVisible()
    const share = view.getByRole('button', { name: 'Share' })
    await waitFor(() => expect(share).toBeEnabled())
    await userEvent.click(view.getByRole('button', { name: /^Client/ }))
    const first = (await body().findAllByRole('option'))[0]
    await expect(first).toHaveTextContent('Meier GmbH')
    await expect(first).toHaveTextContent('Linked')
    await userEvent.keyboard('{Escape}')
    await userEvent.click(share)
    const access = view.getByRole('region', { name: 'People with access' })
    await expect(await within(access).findByRole('link', { name: 'Meier GmbH' })).toHaveAttribute(
      'href',
      '/clients/?id=cli_2',
    )
    await expect(within(access).getByText('Visible in portal')).toBeVisible()
    await expect(within(access).getByRole('button', { name: 'View as client' })).toBeVisible()
    await expect(calls).toEqual([{ method: 'POST', client: 'cli_2', body: { client_id: 'cli_2' } }])
  },
}

/** A chosen expiry goes with the share. */
export const ShareForThirtyDays: Story = {
  play: async () => {
    const view = await dialog()
    await waitFor(() => expect(view.getByRole('button', { name: 'Share' })).toBeEnabled())
    await userEvent.click(view.getByRole('button', { name: /^Visible for/ }))
    await userEvent.click(await body().findByRole('option', { name: '30 days' }))
    await userEvent.click(view.getByRole('button', { name: 'Share' }))
    await expect(
      await view.findByRole('button', { name: /^Until .*: change for Meier GmbH/ }),
    ).toBeVisible()
    await expect(calls[0]?.body).toEqual({ client_id: 'cli_2', expires_in_seconds: 2_592_000 })
  },
}

/** Two clients, one until a date: the expiry changes from its menu; Stop sharing is at once, with Undo. */
export const TwoClients: Story = {
  parameters: shareHandlers([keller, meier]),
  play: async () => {
    const view = await dialog()
    const access = within(view.getByRole('region', { name: 'People with access' }))
    await userEvent.click(
      await access.findByRole('button', { name: 'No expiry: change for Keller AG' }),
    )
    await userEvent.click(await body().findByRole('menuitem', { name: '7 days' }))
    await waitFor(() =>
      expect(calls).toEqual([
        { method: 'PUT', client: 'cli_1', body: { expires_in_seconds: 604_800 } },
      ]),
    )
    await expect(
      await access.findByRole('button', { name: /^Until .*: change for Keller AG/ }),
    ).toBeVisible()

    await userEvent.click(access.getByRole('button', { name: 'Stop sharing with Meier GmbH' }))
    await waitFor(() => expect(access.queryByText('Meier GmbH')).not.toBeInTheDocument())
    await waitFor(() => expect(body().getByText('Stopped sharing with Meier GmbH.')).toBeVisible())
    await userEvent.click(body().getByRole('button', { name: 'Undo' }))
    await expect(await access.findByText('Meier GmbH')).toBeVisible()
    const undo = calls.at(-1)
    await expect(undo).toMatchObject({ method: 'POST', client: 'cli_2' })
  },
}

/** Links: a new one is shown to copy (with a toast); the list keeps used ones until revoked, at once. */
export const LinkTab: Story = {
  parameters: shareHandlers([], { links: [usedLink] }),
  play: async () => {
    const write = spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
    const view = await dialog()
    await userEvent.click(view.getByRole('radio', { name: 'Share by link' }))
    const list = within(await view.findByRole('region', { name: 'Created links' }))
    await expect(await list.findByText(/Used/)).toBeVisible()
    await userEvent.click(view.getByRole('switch', { name: 'One-time download' }))
    await userEvent.click(view.getByRole('button', { name: 'Create link' }))
    const url = await view.findByRole('textbox', { name: 'Share by link' })
    const address = new URL(`/share#${'A'.repeat(43)}`, window.location.origin).href
    await expect(url).toHaveValue(address)
    await waitFor(() => expect(list.getAllByText('One-time link')).toHaveLength(2))
    await userEvent.click(list.getByRole('button', { name: 'Copy link' }))
    await expect(write).toHaveBeenCalledWith(address)
    await waitFor(() => expect(body().getByText('Link copied.')).toBeVisible())
    const revokeUsed = list.getAllByRole('button', { name: 'Revoke link' }).at(-1)
    if (!revokeUsed) throw new Error('No link to revoke')
    await userEvent.click(revokeUsed)
    await waitFor(() => expect(list.queryByText(/Used/)).not.toBeInTheDocument())
    await waitFor(() => expect(body().getByText('Link revoked.')).toBeVisible())
    await expect(url).toBeVisible()
    write.mockRestore()
  },
}

/** An HR file: the server does not know it here, so nothing can be shared, and the dialog says why. */
export const HRFile: Story = {
  parameters: shareHandlers([], { hr: true }),
  play: async () => {
    const view = await dialog()
    await expect(await view.findByText('This file can’t be shared')).toBeVisible()
    await expect(view.getByText(/HR files stay private/)).toBeVisible()
    await expect(view.getByRole('button', { name: 'Share' })).toBeDisabled()
    await userEvent.click(view.getByRole('radio', { name: 'Share by link' }))
    await expect(await view.findByText('This file can’t be shared')).toBeVisible()
    await expect(view.getByRole('button', { name: 'Create link' })).toBeDisabled()
  },
}

const previewCommands = {
  rename: fn(),
  move: fn(),
  copy: fn(),
  trash: fn(),
  restore: fn(),
  link: fn(),
  unlink: fn(),
  openFolder: fn(),
  sign: fn(),
  extract: fn(),
}

const preview = (
  <>
    <Preview id="doc_1" siblings={[]} commands={previewCommands} onNavigate={fn()} onClose={fn()} />
    <Toaster />
  </>
)
const sidebar = async () => {
  const heading = await body().findByRole('heading', { name: 'Clients' })
  return within(heading.closest<HTMLElement>('section') ?? heading)
}

/** Preview sidebar, linked but not shared: the switch makes it visible in the portal (no email). */
export const SidebarLinkedNotShared: Story = {
  parameters: shareHandlers([], { doc: linkedToMeier }),
  render: () => preview,
  play: async () => {
    const panel = await sidebar()
    await expect(await panel.findByText('Not in portal')).toBeVisible()
    const toggle = panel.getByRole('switch', { name: 'Visible in Meier GmbH’s portal' })
    await waitFor(() => expect(toggle).toBeEnabled())
    await expect(toggle).not.toBeChecked()
    await userEvent.hover(toggle)
    await expect(await body().findByRole('tooltip')).toHaveTextContent('no email is sent')
    await userEvent.click(toggle)
    await waitFor(() => expect(toggle).toBeChecked())
    await expect(calls).toEqual([{ method: 'POST', client: 'cli_2', body: { client_id: 'cli_2' } }])
    await expect(
      await panel.findByRole('button', { name: 'No expiry: change for Meier GmbH' }),
    ).toBeVisible()
    await userEvent.click(toggle)
    await waitFor(() => expect(toggle).not.toBeChecked())
    await waitFor(() => expect(calls.at(-1)).toEqual({ method: 'DELETE', client: 'cli_2' }))
  },
}

/** Linked and shared until a date: off stops sharing and Undo brings it back; the expiry changes from the row. */
export const SidebarLinkedAndShared: Story = {
  parameters: shareHandlers([meier], { doc: { ...linkedToMeier, shared_with: [meier] } }),
  render: () => preview,
  play: async () => {
    const panel = await sidebar()
    const toggle = panel.getByRole('switch', { name: 'Visible in Meier GmbH’s portal' })
    await waitFor(() => expect(toggle).toBeChecked())
    await userEvent.click(toggle)
    await waitFor(() => expect(toggle).not.toBeChecked())
    await waitFor(() => expect(body().getByText('Stopped sharing with Meier GmbH.')).toBeVisible())
    await userEvent.click(body().getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(toggle).toBeChecked())
    await userEvent.click(panel.getByRole('button', { name: /^Until .*: change for Meier GmbH/ }))
    await userEvent.click(await body().findByRole('menuitem', { name: 'No expiry' }))
    await expect(
      await panel.findByRole('button', { name: 'No expiry: change for Meier GmbH' }),
    ).toBeVisible()
    await userEvent.click(panel.getByRole('button', { name: 'No expiry: change for Meier GmbH' }))
    await userEvent.click(await body().findByRole('menuitem', { name: '90 days' }))
    await waitFor(() =>
      expect(calls.map((call) => call.method)).toEqual(['DELETE', 'POST', 'PUT', 'PUT']),
    )
    await expect(
      await panel.findByRole('button', { name: /^Until .*: change for Meier GmbH/ }),
    ).toBeVisible()
  },
}

/** An issued invoice's PDF: the client sees it with the invoice, so the switch is on and locked. */
export const SidebarSeenWithItsInvoice: Story = {
  parameters: shareHandlers([], {
    doc: linkedToMeier,
    records: [{ client_id: 'cli_2', client_name: 'Meier GmbH', via: 'invoice' }],
  }),
  render: () => preview,
  play: async () => {
    const panel = await sidebar()
    // One short line: the record it comes with is the help icon's tooltip.
    const status = await panel.findByText('In portal')
    await expect(status).toBeVisible()
    const line = status.parentElement ?? status
    await expect(line).toHaveTextContent(/^Linked·In portal$/)
    const lineHeight = Number.parseFloat(getComputedStyle(line).lineHeight)
    await expect(line.getBoundingClientRect().height).toBeLessThanOrEqual(
      Math.max(lineHeight, 16) + 1,
    )
    const toggle = panel.getByRole('switch', { name: 'Visible in Meier GmbH’s portal' })
    await expect(toggle).toBeChecked()
    await expect(toggle).toBeDisabled()
    await expect(panel.queryByText('Not in portal')).not.toBeInTheDocument()
    await userEvent.hover(panel.getByRole('button', { name: 'In the portal with the invoice' }))
    await expect(await body().findByRole('tooltip')).toHaveTextContent(
      'In the portal with the invoice',
    )
    await userEvent.hover(toggle.parentElement ?? toggle)
    await waitFor(() =>
      expect(body().getByRole('tooltip')).toHaveTextContent('not shared separately'),
    )
  },
}

/** Shared with a client it is not linked to: listed too, switch on. */
export const SidebarSharedNotLinked: Story = {
  parameters: shareHandlers([keller], { doc: file({ shared_with: [keller] }) }),
  render: () => preview,
  play: async () => {
    const panel = await sidebar()
    const toggle = await panel.findByRole('switch', { name: 'Visible in Keller AG’s portal' })
    await waitFor(() => expect(toggle).toBeChecked())
    await expect(panel.queryByText('Linked')).not.toBeInTheDocument()
    await expect(panel.getByRole('link', { name: 'Keller AG' })).toHaveAttribute(
      'href',
      '/clients/?id=cli_1',
    )
  },
}

function Grid({ files, selected }: { files: DocFile[]; selected: string[] }) {
  return (
    <div className="w-[720px] p-6">
      <ItemsView
        canWrite
        layout="grid"
        folders={[]}
        files={files}
        selected={new Set(selected.map(fileKey))}
        focused={null}
        renaming={null}
        showLocation={false}
        from={null}
        sort="name"
        desc={false}
        onSort={() => {}}
        onClick={() => {}}
        onToggle={() => {}}
        onToggleAll={() => {}}
        onRenameDone={() => {}}
        onContext={() => {}}
        menu={() => null}
        onBand={() => {}}
        onBackground={() => {}}
        collapsed={new Set()}
        onToggleSection={() => {}}
      />
    </div>
  )
}

const intersects = (a: DOMRect, b: DOMRect) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom

/**
 * A selected card keeps its selected look under the cursor (no grey hover), and the share button sits in its own
 * column: it never covers the size and date, and stays shown (pressed) while the file is shared.
 */
export const GridCards: Story = {
  render: () => (
    <Grid
      files={[
        file(),
        file({
          id: 'doc_2',
          name: 'Contract with a very long name for Keller AG.pdf',
          shared_with: [keller],
        }),
      ]}
      selected={['doc_1']}
    />
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const selected = canvasElement.querySelector<HTMLElement>('[data-selected]')
    await expect(selected).not.toBeNull()
    // Hover styles apply only to unselected cards.
    await expect(selected?.className).not.toMatch(/(^|\s)hover:/)
    await expect(selected?.className).toContain('data-selected:hover:ring-primary')

    const shared = canvas.getByRole('button', {
      name: 'Share Contract with a very long name for Keller AG.pdf',
    })
    await expect(shared).toHaveAttribute('aria-pressed', 'true')
    await expect(getComputedStyle(shared.parentElement ?? shared).opacity).toBe('1')
    await userEvent.hover(shared)
    await expect(await body().findByRole('tooltip')).toHaveTextContent('Shared with Keller AG')

    const overlaps = canvas.getAllByRole('button', { name: /^Share / }).map((button) => {
      const card = button.closest<HTMLElement>('.group\\/card')
      const details = card ? within(card).getByText(/2026/) : null
      return details
        ? intersects(button.getBoundingClientRect(), details.getBoundingClientRect())
        : null
    })
    await expect(overlaps).toEqual([false, false])
  },
}
