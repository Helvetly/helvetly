import { Toaster } from '@helvetly/ui/components/sonner'
import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { useState } from 'react'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'

import { EmailComposer, type Recipients } from '@/components/email-composer'
import { OptionSegments } from '@/components/option-segments'
import { SignaturesView } from '@/components/signatures/signatures-view'
import { FillTemplateDrawer } from '@/components/templates/fill-drawer'
import { TemplatesView } from '@/components/templates/templates-view'
import type { SignatureRequest, SigningOrder } from '@/lib/signatures'
import type { GenerateRequest, Template, TemplateInput } from '@/lib/templates'
import { emailTextHandlers } from '@/mocks/email-texts'
import { sampleClient } from '@/test/invoice-fixtures'

import { emptyPage, sessionHandler } from './screen-fixtures'

const meta = { title: 'Shared flows/Sending documents' } satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const body = () => within(document.body)

// ---- the composer ----

function Composer() {
  const [recipients, setRecipients] = useState<Recipients>({
    to: 'hello@alpenglow.ch',
    cc: '',
    bcc: '',
  })
  return (
    <div className="grid w-[560px] gap-4">
      <EmailComposer
        id="story"
        recipients={recipients}
        onRecipients={setRecipients}
        email={{
          subject: 'Agreement from Muster AG',
          message: 'Hello\n\nPlease find the agreement attached.\n\nKind regards\nMuster AG',
        }}
        replyTo="billing@muster.ch"
        errors={{}}
        attachments={['Agreement.pdf']}
      />
      <Toaster />
    </div>
  )
}

/**
 * Cc and Bcc wait behind their toggles; the email is Helvetly's, shown read-only with where replies go: nobody
 * writes its subject or message.
 */
export const ComposerCopiesAndStandardEmail: Story = {
  parameters: { msw: { handlers: [sessionHandler()] } },
  render: () => <Composer />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.queryByRole('textbox', { name: /^Cc/ })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Cc' }))
    await expect(canvas.getByRole('textbox', { name: /^Cc/ })).toHaveFocus()
    await userEvent.click(canvas.getByRole('button', { name: 'Bcc' }))
    await expect(canvas.getByRole('textbox', { name: /^Bcc/ })).toBeVisible()
    await expect(canvas.getByText('Agreement.pdf')).toBeVisible()

    await expect(canvas.queryByRole('textbox', { name: /^Subject/ })).toBeNull()
    await expect(canvas.queryByRole('textbox', { name: /^Message/ })).toBeNull()
    const email = canvas.getByRole('region', { name: 'Email preview' })
    await expect(within(email).getByText('Agreement from Muster AG')).toBeVisible()
    await expect(within(email).getByText(/Please find the agreement attached/)).toBeVisible()
    await expect(email).toHaveTextContent('Replies go to billing@muster.ch')
  },
}

// ---- options with a description ----

function Order() {
  const [order, setOrder] = useState<SigningOrder>('parallel')
  return (
    <div className="w-[520px]">
      <OptionSegments
        label="Signing order"
        value={order}
        onChange={setOrder}
        options={[
          { value: 'parallel', label: 'Everyone at once', text: 'All signers get their link now.' },
          {
            value: 'sequential',
            label: 'One after another',
            text: 'Each gets their link when the one before has signed.',
          },
        ]}
      />
    </div>
  )
}

/** Both options start their text at the same left offset and use the same sizes, whichever is chosen. */
export const OptionsShareTheirLayout: Story = {
  render: () => <Order />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const offsets = () =>
      canvas.getAllByRole('button').map((button) => {
        const title = button.querySelector<HTMLElement>('[data-slot="option-title"]')
        const text = button.querySelector<HTMLElement>('[data-slot="option-text"]')
        if (!title || !text) throw new Error('an option without its title and text')
        const left = button.getBoundingClientRect().left
        return {
          title: title.getBoundingClientRect().left - left,
          text: text.getBoundingClientRect().left - left,
          titleSize: getComputedStyle(title).fontSize,
          textSize: getComputedStyle(text).fontSize,
        }
      })
    const same = async () => {
      const [first, second] = offsets()
      if (!first || !second) throw new Error('two options expected')
      await expect(Math.abs(first.title - second.title)).toBeLessThanOrEqual(1)
      await expect(Math.abs(first.text - second.text)).toBeLessThanOrEqual(1)
      await expect(Math.abs(first.title - first.text)).toBeLessThanOrEqual(1)
      await expect(first.titleSize).toBe(second.titleSize)
      await expect(first.textSize).toBe(second.textSize)
    }
    await same()
    await userEvent.click(canvas.getByRole('button', { name: /^One after another/ }))
    await same()
  },
}

// ---- a document from a template, opened from a client ----

const template = (change: Partial<Template> = {}): Template => ({
  id: 'tpl_1',
  name: 'Service agreement',
  description: null,
  document: { id: 'doc_tpl', name: 'Service agreement.pdf' },
  signers: [],
  fields: [
    {
      id: 'tfd_1',
      kind: 'client.name',
      signer: null,
      label: null,
      page: 1,
      x: 0.1,
      y: 0.1,
      w: 0.4,
      h: 0.03,
    },
  ],
  used_count: 0,
  last_used_at: null,
  created_at: '2026-11-01T10:00:00Z',
  updated_at: '2026-11-01T10:00:00Z',
  ...change,
})

let generated: GenerateRequest | null = null
const generateHandler = http.post<{ id: string }, GenerateRequest>(
  '/api/v1/templates/:id/documents',
  async ({ request }) => {
    generated = await request.json()
    return HttpResponse.json(
      {
        data: {
          document: { id: 'doc_new', name: 'Service agreement.pdf' },
          signature_request_id: null,
          emailed_to: 'hello@alpenglow.ch',
        },
      },
      { status: 201 },
    )
  },
)

/**
 * Opened from a client: the client is fixed (with Change), the email has a step of its own with Helvetly's real
 * email beside it, and sends it as shown.
 */
export const FillFromClientThenEmail: Story = {
  beforeEach: () => {
    generated = null
  },
  parameters: {
    msw: {
      handlers: [
        sessionHandler(),
        generateHandler,
        ...emailTextHandlers,
        http.get('/api/v1/templates', () => HttpResponse.json({ data: [template()] })),
        http.get('/api/v1/clients', () => HttpResponse.json(emptyPage)),
      ],
    },
  },
  render: () => (
    <FillTemplateDrawer
      template={template()}
      client={sampleClient({ language: 'en' })}
      onClose={() => {}}
    />
  ),
  play: async () => {
    const sheet = within(await body().findByRole('dialog'))
    // Opened from a client: that client is already chosen; the document type is still asked for.
    await expect(sheet.getByRole('button', { name: /^Client / })).toHaveTextContent(
      'Alpenglow Studio GmbH',
    )
    await userEvent.click(sheet.getByRole('button', { name: /^Document type/ }))
    await userEvent.click(await body().findByRole('option', { name: 'Contract' }))

    await userEvent.click(sheet.getByRole('button', { name: 'Next' }))
    await userEvent.click(await sheet.findByRole('button', { name: 'Next' }))
    await userEvent.click(await sheet.findByRole('button', { name: /^Email it to the client/ }))
    await userEvent.click(sheet.getByRole('button', { name: 'Next' }))

    const title = 'Service agreement – Alpenglow Studio GmbH'
    await expect(await sheet.findByRole('textbox', { name: /^To/ })).toHaveValue(
      'hello@alpenglow.ch',
    )
    // Helvetly's email, beside the form: nobody writes its subject or message.
    await expect(sheet.queryByRole('textbox', { name: /^Subject/ })).toBeNull()
    await expect(sheet.queryByRole('textbox', { name: /^Message/ })).toBeNull()
    await waitFor(() =>
      expect(body().getByTitle('Email preview')).toHaveAttribute(
        'srcdoc',
        expect.stringContaining(`Please find “${title}” attached`),
      ),
    )
    await expect(sheet.getByText(`${title}.pdf`)).toBeVisible()
    await userEvent.click(sheet.getByRole('button', { name: 'Cc' }))
    await userEvent.type(sheet.getByRole('textbox', { name: /^Cc/ }), 'office@alpenglow.ch')

    await userEvent.click(sheet.getByRole('button', { name: 'Send email' }))
    await waitFor(() => expect(generated).not.toBeNull())
    await expect(generated?.document_type).toBe('contract')
    await expect(generated?.delivery).toMatchObject({
      type: 'email',
      to: 'hello@alpenglow.ch',
      cc: ['office@alpenglow.ch'],
      language: 'en',
    })
    await expect(generated?.delivery).not.toHaveProperty('subject')
    await expect(generated?.delivery).not.toHaveProperty('message')
  },
}

// ---- the lists' menus ----

const contextMenu = (target: Element) => fireEvent.contextMenu(target)

let created: TemplateInput | null = null

/** A template row's right-click and "…" menus hold the same actions; without its PDF, those needing it say why. */
export const TemplateMenus: Story = {
  beforeEach: () => {
    created = null
  },
  parameters: {
    msw: {
      handlers: [
        sessionHandler(),
        http.get('/api/v1/templates', () =>
          HttpResponse.json({
            data: [template(), template({ id: 'tpl_2', name: 'Old offer', document: null })],
          }),
        ),
        http.post<never, TemplateInput>('/api/v1/templates', async ({ request }) => {
          created = await request.json()
          return HttpResponse.json({ data: template({ id: 'tpl_3', name: created.name }) })
        }),
      ],
    },
  },
  render: () => (
    <>
      <TemplatesView onEdit={() => {}} onFill={() => {}} />
      <Toaster />
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    contextMenu(await canvas.findByText('Service agreement'))
    const menu = within(await body().findByRole('menu'))
    await Promise.all(
      ['Use template', 'Edit template', 'Rename', 'Duplicate', 'Download source PDF', 'Delete'].map(
        (name) => expect(menu.getByRole('menuitem', { name: new RegExp(name) })).toBeVisible(),
      ),
    )
    await userEvent.click(menu.getByRole('menuitem', { name: 'Duplicate' }))
    await waitFor(() => expect(created?.name).toBe('Service agreement (copy)'))

    await userEvent.click(canvas.getByRole('button', { name: 'More for Old offer' }))
    const more = within(await body().findByRole('menu'))
    const use = more.getByRole('menuitem', { name: 'Use template' })
    await expect(use).toHaveAttribute('aria-disabled', 'true')
    await userEvent.hover(use)
    await expect(await body().findByRole('tooltip')).toHaveTextContent(
      'Its PDF was deleted: choose another in the editor.',
    )
    // choosing it does nothing, and closes the tooltip so Escape reaches the menu
    await userEvent.click(use)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(body().queryByRole('menu')).toBeNull())
  },
}

const request = (change: Partial<SignatureRequest> = {}): SignatureRequest => ({
  id: 'sig_1',
  title: 'Lease 2027',
  message: null,
  status: 'pending',
  signing_order: 'parallel',
  document: { id: 'doc_lease', name: 'Lease 2027.pdf' },
  signed_document: null,
  folder_id: null,
  original_sha256: 'a'.repeat(64),
  final_sha256: null,
  page_count: 2,
  expires_at: '2026-12-23T10:00:00Z',
  created_by: { id: 'usr_story', name: 'Anna Muster' },
  created_at: '2026-11-20T10:00:00Z',
  completed_at: null,
  signers: [
    {
      id: 'sgr_1',
      position: 1,
      name: 'Luc Romand',
      email: 'luc@example.ch',
      status: 'sent',
      sent_at: '2026-11-20T10:00:00Z',
      viewed_at: null,
      signed_at: null,
      declined_at: null,
      decline_reason: null,
    },
  ],
  fields: [],
  ...change,
})

let reminded: string[] = []

/** A request's menu: reminding only while someone waits, revoking only while it waits; a finished one downloads the
 * signed PDF. */
export const SignatureMenus: Story = {
  beforeEach: () => {
    reminded = []
  },
  parameters: {
    msw: {
      handlers: [
        sessionHandler(),
        http.get('/api/v1/signatures', () =>
          HttpResponse.json({
            data: [
              request(),
              request({
                id: 'sig_2',
                title: 'NDA',
                status: 'completed',
                signed_document: { id: 'doc_nda_signed', name: 'NDA (signed).pdf' },
                completed_at: '2026-11-21T10:00:00Z',
              }),
            ],
          }),
        ),
        http.post<{ id: string }>('/api/v1/signatures/:id/remind', ({ params }) => {
          reminded.push(params.id)
          return HttpResponse.json({ data: request() })
        }),
      ],
    },
  },
  render: () => (
    <>
      <SignaturesView onOpen={() => {}} onShowDocument={() => {}} />
      <Toaster />
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    contextMenu(await canvas.findByText('Lease 2027'))
    let menu = within(await body().findByRole('menu'))
    await Promise.all(
      ['Open', 'Send reminder', 'Download original PDF', 'Open in Documents', 'Revoke'].map(
        (name) =>
          expect(menu.getByRole('menuitem', { name: new RegExp(`^${name}$`) })).toBeVisible(),
      ),
    )
    await userEvent.click(menu.getByRole('menuitem', { name: 'Send reminder' }))
    await waitFor(() => expect(reminded).toEqual(['sig_1']))

    await userEvent.click(canvas.getByRole('button', { name: 'More for NDA' }))
    menu = within(await body().findByRole('menu'))
    // Nobody is waiting on a completed request: no reminder to send.
    await expect(menu.queryByRole('menuitem', { name: /^Send reminder/ })).toBeNull()
    await expect(menu.getByRole('menuitem', { name: /^Revoke/ })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await expect(menu.getByRole('menuitem', { name: 'Download signed PDF' })).toHaveAttribute(
      'href',
      expect.stringContaining('/documents/doc_nda_signed/download'),
    )
    await userEvent.keyboard('{Escape}')
  },
}
