import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { delay, http, HttpResponse } from 'msw'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'

import { FolderPickerDialog } from '@/components/documents/dialogs'
import type { Folder, OrganizeItem, OrganizeProposal } from '@/lib/documents'

import { sessionHandler } from './screen-fixtures'

const meta = {
  title: 'Shared flows/Move with a suggestion',
  parameters: { layout: 'fullscreen' },
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const body = () => within(document.body)

const folder = (id: string, name: string, parent: string | null = null): Folder => ({
  id,
  name,
  parent_id: parent,
  file_count: 0,
  size: 0,
  total_files: 0,
  total_size: 0,
  starred: false,
  created_by: null,
  created_at: '2026-01-05T09:00:00Z',
  updated_at: '2026-01-05T09:00:00Z',
})

const folders = [
  folder('fld_c', 'Contracts'),
  folder('fld_i', 'Insurance'),
  folder('fld_i25', '2025', 'fld_i'),
  folder('fld_i26', '2026', 'fld_i'),
]

const proposal = (folderPath: string, reason: string): OrganizeProposal => ({
  document_id: 'doc_1',
  name: 'policy-2026.pdf',
  from_folder: null,
  folder: folderPath,
  tags: ['insurance'],
  reason,
  change: true,
})

let asked: unknown = null
let applied: OrganizeItem[] = []
const onPick = fn()

const organize = (answer: () => Promise<Response> | Response) =>
  http.post('/api/v1/documents/organize', async ({ request }) => {
    asked = await request.json()
    return answer()
  })

const picker = () => (
  <FolderPickerDialog
    title="Move 1 item"
    action="Move"
    folders={folders}
    initial={null}
    moving={[]}
    suggestFor={['doc_1']}
    onPick={onPick}
    onClose={() => {}}
  />
)

/** Heidi is asked about the files being moved: the button waits, then her folder is selected (its parent opened) with her reason. */
export const SuggestsAFolder: Story = {
  beforeEach: () => {
    asked = null
    onPick.mockClear()
  },
  parameters: {
    msw: {
      handlers: [
        sessionHandler(),
        organize(async () => {
          await delay(400)
          return HttpResponse.json({
            data: {
              proposals: [proposal('Insurance/2026', 'A 2026 insurance policy.')],
              considered: 1,
            },
          })
        }),
      ],
    },
  },
  render: picker,
  play: async () => {
    const suggest = await body().findByRole('button', { name: 'Suggest' })
    await userEvent.click(suggest)
    await waitFor(() => expect(suggest).toBeDisabled())
    await expect(await body().findByText('A 2026 insurance policy.')).toBeVisible()
    await expect(asked).toEqual({ document_ids: ['doc_1'] })
    await expect(body().getByRole('button', { name: '2026', pressed: true })).toBeVisible()
    await userEvent.click(body().getByRole('button', { name: /Move to 2026/ }))
    await expect(onPick).toHaveBeenCalledWith('fld_i26')
  },
}

/** A folder that does not exist yet: offered to create, which moves the file there with Heidi's tags. */
export const SuggestsANewFolder: Story = {
  beforeEach: () => {
    applied = []
  },
  parameters: {
    msw: {
      handlers: [
        sessionHandler(),
        organize(() =>
          HttpResponse.json({
            data: {
              proposals: [proposal('Insurance/2027', 'A policy starting in 2027.')],
              considered: 1,
            },
          }),
        ),
        http.post<never, { items: OrganizeItem[] }>(
          '/api/v1/documents/organize/apply',
          async ({ request }) => {
            applied = (await request.json()).items
            return HttpResponse.json({
              data: { moved: 1, tagged: 1, undo: { previous: [], created_folders: [] } },
            })
          },
        ),
      ],
    },
  },
  render: picker,
  play: async () => {
    await userEvent.click(await body().findByRole('button', { name: 'Suggest' }))
    await expect(await body().findByText(/Suggested new folder: Insurance › 2027/)).toBeVisible()
    await userEvent.click(body().getByRole('button', { name: 'Create and move' }))
    await waitFor(() =>
      expect(applied).toEqual([
        { document_id: 'doc_1', folder: 'Insurance/2027', tags: ['insurance'] },
      ]),
    )
  },
}

/** The request fails: the reason shows under the tree and the button can be pressed again. */
export const SuggestionFails: Story = {
  parameters: {
    msw: {
      handlers: [
        sessionHandler(),
        organize(() =>
          HttpResponse.json(
            { error: { code: 'ai_unavailable', message: "AI isn't available on this server." } },
            { status: 503 },
          ),
        ),
      ],
    },
  },
  render: picker,
  play: async () => {
    const suggest = await body().findByRole('button', { name: 'Suggest' })
    await userEvent.click(suggest)
    await expect(await body().findByText("AI isn't available on this server.")).toBeVisible()
    await expect(suggest).toBeEnabled()
    await expect(body().getByRole('button', { name: /Move to All documents/ })).toBeVisible()
  },
}
