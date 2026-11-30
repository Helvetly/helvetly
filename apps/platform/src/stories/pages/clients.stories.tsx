import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, fireEvent, fn, userEvent, waitFor, within } from 'storybook/test'

import { ClientsPage } from '@/components/clients/clients-page'

import { ringClipper } from '../focus-ring'
import { clients, page, resetClientArchive } from './api'
import { filtersPlay } from './filters'
import { closeHeidi, dark, desktop, Frame, pageParameters, phone, shows } from './frame'
import { sameRowMenus } from './menus'
import { dropOpensImport, emptyList, emptyOffersImport, noDropTarget, readOnly } from './page-drop'

const meta = {
  title: 'Pages/Clients',
  beforeEach: () => {
    resetClientArchive()
    closeHeidi()
  },
  parameters: pageParameters('/clients'),
  render: () => (
    <Frame>
      <ClientsPage />
    </Frame>
  ),
  globals: desktop,
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

// Keller asked for a profile change in the portal, so its row carries the badge.
export const List: Story = { play: shows('Keller Holzbau AG', 'Changes pending') }
export const ListDark = dark(List)
export const ListPhone = phone(List)

const changePortal = fn()
const portalAvailability = (enabled: boolean, feature_available: boolean) =>
  http.get('/api/v1/workspace/portal', () =>
    HttpResponse.json({
      data: { slug: 'acme', url: 'https://portal.example/w/acme/', enabled, feature_available },
    }),
  )

export const BulkPortal: Story = {
  parameters: pageParameters('/clients', {}, [
    portalAvailability(true, true),
    http.post<never, { action: string; ids: string[] }>(
      '/api/v1/clients/bulk',
      async ({ request }) => {
        const body = await request.json()
        changePortal(body)
        return HttpResponse.json({
          data: { updated: 1, missing_email: body.action === 'enable_portal' ? 1 : 0 },
        })
      },
    ),
  ]),
  beforeEach: () => {
    changePortal.mockClear()
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const chooseClients = async () => {
      await userEvent.click(
        await body.findByRole(
          'checkbox',
          { name: 'Select Alpenglow Studio GmbH' },
          { timeout: 8000 },
        ),
      )
      await userEvent.click(body.getByRole('checkbox', { name: 'Select Keller Holzbau AG' }))
    }
    const apply = async (label: string, action: string) => {
      const button = await body.findByRole('button', { name: label })
      const bounds = button.getBoundingClientRect()
      await expect(bounds.left).toBeGreaterThanOrEqual(0)
      await expect(bounds.right).toBeLessThanOrEqual(
        canvasElement.ownerDocument.documentElement.clientWidth,
      )
      await userEvent.click(button)
      const dialog = within(await body.findByRole('dialog', { name: label }))
      await userEvent.click(dialog.getByRole('button', { name: label }))
      await waitFor(() =>
        expect(changePortal).toHaveBeenLastCalledWith({ ids: ['cli_1', 'cli_2'], action }),
      )
      await waitFor(() => expect(body.queryByRole('toolbar', { name: 'Selected rows' })).toBeNull())
    }
    await chooseClients()
    await userEvent.click(await body.findByRole('button', { name: 'Enable portal' }))
    await body.findByRole('dialog', { name: 'Enable portal' })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(body.queryByRole('dialog', { name: 'Enable portal' })).toBeNull())
    await expect(changePortal).not.toHaveBeenCalled()
    await apply('Enable portal', 'enable_portal')
    await waitFor(() =>
      expect(body.getByText('1 client skipped because no email address is on file.')).toBeVisible(),
    )
    // Neither has the portal on, so there is nothing to disable.
    await chooseClients()
    await expect(body.queryByRole('button', { name: 'Disable portal' })).toBeNull()
    await expect(body.queryByRole('button', { name: 'Portal' })).toBeNull()
    await expect(changePortal).toHaveBeenCalledTimes(1)
  },
}
export const BulkPortalPhone = phone(BulkPortal)

/** "Send portal invitation" asks first, then reports who got it and who was skipped. */
export const BulkPortalInvite: Story = {
  parameters: pageParameters('/clients', {}, [
    portalAvailability(true, true),
    http.get('/api/v1/clients', () =>
      HttpResponse.json(page(clients.map((client) => ({ ...client, portal_enabled: true })))),
    ),
    http.post<never, { action: string; ids: string[] }>(
      '/api/v1/clients/bulk',
      async ({ request }) => {
        changePortal(await request.json())
        return HttpResponse.json({ data: { sent: 1, missing_email: 1, portal_off: 0, failed: 0 } })
      },
    ),
  ]),
  beforeEach: () => {
    changePortal.mockClear()
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      await body.findByRole(
        'checkbox',
        { name: 'Select Alpenglow Studio GmbH' },
        { timeout: 8000 },
      ),
    )
    await userEvent.click(body.getByRole('checkbox', { name: 'Select Keller Holzbau AG' }))
    // Both selected have the portal on: Disable and Send share the Portal menu.
    await userEvent.click(await body.findByRole('button', { name: 'Portal' }))
    await userEvent.click(await body.findByRole('menuitem', { name: 'Send portal invitation' }))
    const dialog = within(await body.findByRole('dialog', { name: 'Send portal invitation' }))
    await expect(
      dialog.getByText(/Email the portal link to 2 selected clients\?/),
    ).toBeInTheDocument()
    await userEvent.click(dialog.getByRole('button', { name: 'Send portal invitation' }))
    await waitFor(() =>
      expect(changePortal).toHaveBeenCalledWith({
        ids: ['cli_1', 'cli_2'],
        action: 'invite_portal',
      }),
    )
    await waitFor(() => expect(body.getByText('Invitation sent to 1 client.')).toBeVisible())
    await waitFor(() =>
      expect(body.getByText('1 client skipped: portal off or no email address.')).toBeVisible(),
    )
  },
}

const unavailablePortal = (enabled: boolean, feature: boolean): Story => ({
  parameters: pageParameters('/clients', {}, [portalAvailability(enabled, feature)]),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      await body.findByRole(
        'checkbox',
        { name: 'Select Alpenglow Studio GmbH' },
        { timeout: 8000 },
      ),
    )
    const toolbar = within(await body.findByRole('toolbar', { name: 'Selected rows' }))
    await expect(toolbar.getByRole('button', { name: 'Status' })).toBeVisible()
    await expect(toolbar.queryByRole('button', { name: 'Enable portal' })).toBeNull()
    await expect(toolbar.queryByRole('button', { name: 'Disable portal' })).toBeNull()
  },
})
export const WorkspacePortalOff = unavailablePortal(false, true)
export const PortalOutsidePlan = unavailablePortal(true, false)

export const Detail: Story = {
  parameters: pageParameters('/clients', { id: 'cli_1' }),
  play: shows('hello@alpenglow.ch'),
}
export const DetailDark = dark(Detail)
export const DetailPhone = phone(Detail)

/** "Add VAT number" in the Billing card turns into an input whose whole focus ring shows. */
export const DetailInlineFocus: Story = {
  parameters: pageParameters('/clients', { id: 'cli_2' }),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await body.findByText('Billing', {}, { timeout: 8000 })
    await userEvent.click(await body.findByRole('button', { name: 'Add VAT number' }))
    const input = body.getByRole('textbox', { name: 'Add VAT number' })
    await expect(input).toHaveFocus()
    await expect(ringClipper(input)).toBeNull()
  },
}

/** The status view is a page tab; other filters show as removable chips in the search. */
export const Filtered: Story = {
  parameters: pageParameters('/clients', { status: 'active', type: 'company' }),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await expect(
      await body.findByRole('button', { name: 'Remove filter Type: Companies' }, { timeout: 8000 }),
    ).toBeVisible()
    const views = body.getByRole('navigation', { name: 'Views' })
    await expect(within(views).getByRole('button', { name: /^Active/ })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await expect(body.queryByRole('button', { name: 'Remove filter Status: Active' })).toBeNull()
    await expect(body.queryByRole('button', { name: 'Clear all' })).toBeNull()
  },
}

/** All, Active, Drafts and Inactive each show how many clients they hold; a click goes to the URL. */
export const StatusViews: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const views = await body.findByRole('navigation', { name: 'Views' }, { timeout: 8000 })
    await waitFor(() => expect(views).toHaveTextContent('All clientsActive4Drafts1Inactive'))
    await expect(within(views).getByRole('button', { name: /^All clients/ })).toHaveAttribute(
      'aria-current',
      'page',
    )

    await userEvent.click(within(views).getByRole('button', { name: /^Drafts/ }))
    const url = new URL(canvasElement.ownerDocument.location.href)
    await expect(url.searchParams.getAll('status')).toEqual(['draft'])
  },
}

/** Type, Phone and Status sort like the other columns: a header click puts the sort in the URL (the
 * story URL does not re-render the page, so only the URL is checked). */
export const SortableColumns: Story = {
  play: async ({ canvasElement }) => {
    const table = within(await within(canvasElement).findByRole('table', {}, { timeout: 8000 }))
    const sortsBy = async (label: string, field: string) => {
      await userEvent.click(table.getByRole('button', { name: label }))
      await waitFor(() =>
        expect(new URL(canvasElement.ownerDocument.location.href).searchParams.get('sort')).toBe(
          field,
        ),
      )
    }
    await sortsBy('Type', 'type')
    await sortsBy('Phone', 'phone')
    await sortsBy('Status', 'status')
  },
}

/** Two clients archived from the Status menu leave the list at once; Undo in the toast brings them back. */
export const BulkArchive: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const select = async (name: string) =>
      userEvent.click(
        await body.findByRole('checkbox', { name: `Select ${name}` }, { timeout: 8000 }),
      )
    await select('Alpenglow Studio GmbH')
    await select('Keller Holzbau AG')
    const bar = within(body.getByRole('toolbar', { name: 'Selected rows' }))
    await expect(bar.queryByRole('button', { name: 'Archive' })).toBeNull()
    await userEvent.click(bar.getByRole('button', { name: 'Status' }))
    await userEvent.click(await body.findByRole('menuitem', { name: 'Archive' }))
    await waitFor(() => expect(body.getByText('2 clients archived.')).toBeVisible())
    await waitFor(() => expect(body.queryAllByText('Keller Holzbau AG')).toHaveLength(0))
    await userEvent.click(body.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(body.getByText('2 clients unarchived.')).toBeVisible())
    await waitFor(() => expect(body.getAllByText('Keller Holzbau AG')[0]).toBeVisible())
  },
}

/** The Archived tab says what archiving does when nothing is archived. */
export const ArchivedEmpty: Story = {
  parameters: pageParameters('/clients', { status: 'archived' }),
  play: shows('No archived clients'),
}
export const ArchivedEmptyPhone = phone(ArchivedEmpty)

/** The Drafts view lists only clients still missing address details, its counts unchanged. */
export const DraftsView: Story = {
  parameters: pageParameters('/clients', { status: 'draft' }),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const views = await body.findByRole('navigation', { name: 'Views' }, { timeout: 8000 })
    await expect(within(views).getByRole('button', { name: /^Drafts/ })).toHaveAttribute(
      'aria-current',
      'page',
    )
    await waitFor(() => expect(body.getAllByText('Frei Logistik GmbH')[0]).toBeVisible())
    await expect(body.queryAllByText('Keller Holzbau AG')).toHaveLength(0)
    await waitFor(() => expect(views).toHaveTextContent('All clientsActive4Drafts1Inactive'))
  },
}

/** A status combination no quick view stands for (from a link) shows as chips, none chosen. */
export const StatusOutsideViews: Story = {
  parameters: pageParameters('/clients', { status: 'complete' }),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await expect(
      await body.findByRole(
        'button',
        { name: 'Remove filter Status: Complete address' },
        { timeout: 8000 },
      ),
    ).toBeVisible()
    const views = body.getByRole('navigation', { name: 'Views' })
    await expect(within(views).queryAllByRole('button', { current: 'page' })).toEqual([])
  },
}

/**
 * The clients list's field terms: the URL's filters show as chips in the search and in the Filters
 * popover alike, and a term picked from the suggestions or a chip's × changes the URL. (The story
 * URL does not re-render the page; data/list-search.stories.tsx plays the whole round trip.)
 */
export const QuerySearch: Story = {
  parameters: pageParameters('/clients', { type: 'person', city: 'bas' }),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const url = () => new URL(canvasElement.ownerDocument.location.href).searchParams
    const search = await body.findByRole('searchbox', { name: 'Search clients' }, { timeout: 8000 })
    await waitFor(() => expect(body.getAllByText('Sophie Meier')[0]).toBeVisible())
    await expect(body.queryAllByText('Keller Holzbau AG')).toHaveLength(0)
    await expect(body.getByRole('button', { name: 'Remove filter Type: People' })).toBeVisible()
    await expect(body.getByRole('button', { name: 'Remove filter City: bas' })).toBeVisible()

    await userEvent.click(body.getByRole('button', { name: /Filters/ }))
    const filters = await body.findByRole('dialog', { name: 'Filters' })
    await expect(within(filters).getByRole('button', { name: /^Type/ })).toHaveTextContent('People')
    await userEvent.keyboard('{Escape}')

    await userEvent.type(search, 'stat')
    const suggestions = body.getByRole('listbox', { name: 'Search suggestions' })
    await userEvent.keyboard('{Enter}')
    await expect(search).toHaveValue('status:')
    await userEvent.type(search, 'complete')
    await expect(within(suggestions).getByRole('option', { selected: true })).toHaveTextContent(
      'Status:Complete address',
    )
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(url().getAll('status')).toEqual(['complete']))
    await expect(url().get('type')).toBe('person')

    await userEvent.click(body.getByRole('button', { name: 'Remove filter City: bas' }))
    await waitFor(() => expect(url().get('city')).toBeNull())
  },
}

/** An invoice opened from the client's drawer stacks on top of it; closing it uncovers the client again. */
export const DetailOpensInvoiceOnTop: Story = {
  parameters: pageParameters('/clients', { id: 'cli_1' }),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole('tab', { name: 'Invoices' }, { timeout: 8000 }))
    await userEvent.click(await body.findByRole('link', { name: /2026-042/ }))

    const invoice = await body.findByRole('dialog', { name: /2026-042/ })
    await waitFor(() =>
      expect(within(invoice).getByRole('link', { name: /Alpenglow Studio GmbH/ })).toBeVisible(),
    )
    await expect(body.getAllByRole('dialog', { hidden: true })).toHaveLength(2)

    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(body.queryByRole('dialog', { name: /2026-042/ })).toBeNull())
    await expect(body.getByRole('tab', { name: 'Invoices' })).toHaveAttribute(
      'aria-selected',
      'true',
    )
    await expect(body.getAllByRole('dialog')).toHaveLength(1)
  },
}

/** A new workspace: next to its first action the empty list offers Import, and a drop anywhere works too. */
export const Empty: Story = {
  parameters: emptyList('/clients', '/api/v1/clients'),
  play: emptyOffersImport('No clients yet'),
}
export const EmptyDark = dark(Empty)
export const EmptyPhone = phone(Empty)

/** Files dropped anywhere on the page open its import with them chosen. */
export const DropStartsImport: Story = {
  parameters: emptyList('/clients', '/api/v1/clients'),
  play: dropOpensImport(
    'No clients yet',
    'Drop to read these files into new clients',
    'clients',
    new File(['name,email\nKeller,info@keller.ch'], 'clients.csv', { type: 'text/csv' }),
  ),
}

/** Whoever may only read has no drop target and no hint. */
export const ReadOnlyNoDrop: Story = {
  parameters: readOnly('/clients'),
  play: noDropTarget('Keller Holzbau AG', 'clients'),
}

/** One click on a client's name opens the client: no card in between. */
export const NameOpensClient: Story = {
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(
      await body.findByRole('button', { name: /^Alpenglow Studio/ }, { timeout: 8000 }),
    )
    // The drawer follows ?id= (Storybook's search params do not follow the History API).
    await waitFor(() =>
      expect(new URL(canvasElement.ownerDocument.location.href).searchParams.get('id')).toBe(
        'cli_1',
      ),
    )
    await expect(body.queryByRole('dialog')).toBeNull()
    await expect(body.queryByRole('button', { name: 'Open' })).toBeNull()
  },
}

/** Drags a column's handle by `dx` pixels, as a mouse would: moves and up on the document. */
async function drag(handle: HTMLElement, dx: number) {
  handle.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  const box = handle.getBoundingClientRect()
  const x = box.left + box.width / 2
  const y = box.top + box.height / 2
  fireEvent.mouseDown(handle, { button: 0, clientX: x, clientY: y })
  fireEvent.mouseMove(document, { clientX: x + dx / 2, clientY: y })
  await new Promise(requestAnimationFrame)
  fireEvent.mouseMove(document, { clientX: x + dx, clientY: y })
  fireEvent.mouseUp(document, { clientX: x + dx, clientY: y })
}

/** Runs `step` for each item in turn, each after the one before has finished. */
const inTurn = <T,>(items: readonly T[], step: (item: T) => Promise<void>) =>
  items.reduce<Promise<void>>((done, item) => done.then(() => step(item)), Promise.resolve())

const STORAGE = 'helvetly.table.clients.'
const WIDTHS_KEY = `${STORAGE}columns.v2`

const widthOf = (element: Element) => Math.round(element.getBoundingClientRect().width)
const whole = (badge: HTMLElement) => badge.scrollWidth <= badge.clientWidth
const headers = (table: HTMLTableElement) =>
  [...table.querySelectorAll<HTMLElement>('thead th:not([aria-hidden])')].map((head) => ({
    name: head.getAttribute('aria-label') ?? head.textContent?.trim() ?? '',
    width: widthOf(head),
  }))
const columnsWidth = (table: HTMLTableElement) =>
  headers(table).reduce((sum, head) => sum + head.width, 0)

/**
 * Every column with a handle, Name too, follows the pointer 1:1: +80 then -40 changes only that
 * column and the table's width by the same; the list scrolls sideways once wider than its box.
 * Badge columns stop with their badges whole; the widths are kept per column.
 */
export const ResizeColumns: Story = {
  beforeEach: () => {
    for (const key of Object.keys(localStorage))
      if (key.startsWith(STORAGE)) localStorage.removeItem(key)
  },
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const name = await body.findByRole('columnheader', { name: 'Name' }, { timeout: 8000 })
    await canvasElement.ownerDocument.fonts.ready
    const table = name.closest('table')
    const scroller = table?.parentElement
    if (!table || !scroller) throw new Error('The list has no table')
    // On first load the columns fill the box exactly.
    await expect(columnsWidth(table)).toBe(scroller.clientWidth)

    const handles = body.getAllByRole('button', { name: /^Resize / })
    await expect(handles.map((handle) => handle.getAttribute('aria-label'))).toContain(
      'Resize Name',
    )
    await expect(body.queryByRole('button', { name: 'Resize Status' })).not.toBeNull()
    await expect(body.queryByRole('button', { name: 'Resize Added' })).not.toBeNull()
    await inTurn(handles, (handle) => {
      const column = handle.getAttribute('aria-label')?.replace('Resize ', '') ?? ''
      return inTurn([80, -40], async (dx) => {
        const before = headers(table)
        await drag(handle, dx)
        const expected = before.map((head) =>
          head.name === column ? { ...head, width: head.width + dx } : head,
        )
        await waitFor(() => expect(headers(table)).toEqual(expected))
        await expect(columnsWidth(table)).toBe(
          before.reduce((sum, head) => sum + head.width, 0) + dx,
        )
      })
    })
    await expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth)

    const type = body.getByRole('columnheader', { name: 'Type' })
    await drag(body.getByRole('button', { name: 'Resize Type' }), -1000)
    await waitFor(() => expect(widthOf(type)).toBeLessThan(110))
    const badges = [...table.querySelectorAll<HTMLElement>('tbody [data-slot=badge]')]
    await expect(badges.length).toBeGreaterThan(0)
    await expect(badges.filter((badge) => !whole(badge))).toEqual([])
    // Smaller than its minimum is not possible by keyboard either.
    const least = widthOf(type)
    body.getByRole('button', { name: 'Resize Type' }).focus()
    await userEvent.keyboard('{Shift>}{ArrowLeft}{/Shift}')
    await expect(widthOf(type)).toBe(least)

    const stored: unknown = JSON.parse(localStorage.getItem(WIDTHS_KEY) ?? 'null')
    await expect(stored).toMatchObject({ type: least, name: widthOf(name) })
    // Back to the start: the drags scrolled the list sideways, wherever the last handle sat.
    scroller.scrollLeft = 0
  },
}
export const ResizeColumnsDark = dark(ResizeColumns)

/** Customize moves a column in the list and Reset puts it back; the order is kept per browser. */
export const ReorderColumns: Story = {
  beforeEach: () => localStorage.removeItem(`${STORAGE}order`),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    const name = await body.findByRole('columnheader', { name: 'Name' }, { timeout: 8000 })
    const table = name.closest('table')
    if (!table) throw new Error('The list has no table')
    const names = () => headers(table).map((head) => head.name)
    const city = names().indexOf('City')
    await userEvent.click(body.getByRole('button', { name: 'Customize' }))
    await userEvent.click(await body.findByRole('button', { name: 'Move City up' }))
    await waitFor(() => expect(names().indexOf('City')).toBe(city - 1))
    await expect(localStorage.getItem(`${STORAGE}order`)).toContain('city')
    await userEvent.click(body.getByRole('button', { name: 'Reset to default' }))
    await waitFor(() => expect(names().indexOf('City')).toBe(city))
    await expect(localStorage.getItem(`${STORAGE}order`)).toBeNull()
  },
}

/** The Filters popover and the search's chips show the URL's filters; a pick and "Clear all" go to the URL. */
export const Filters: Story = {
  parameters: pageParameters('/clients', { created: '30d' }),
  play: filtersPlay({
    chips: ['Created: Last 30 days'],
    pick: { control: /^Type/, option: 'Companies', key: 'type', value: 'company' },
    cleared: ['created', 'type'],
  }),
}

/** A client's "…" and its right-click menu are the same: open, status, edit, then Delete alone and last. */
export const RowMenu: Story = {
  play: async (context) => {
    await shows('Keller Holzbau AG')?.(context)
    const body = within(context.canvasElement.ownerDocument.body)
    const button = await body.findByRole('button', { name: /^Actions for .*Keller Holzbau AG/ })
    const order = await sameRowMenus(button)
    await expect(order[0]).toMatch(/^#\d+ · Keller Holzbau AG$/)
    await expect(order.slice(1).join(', ')).toMatch(
      /^Open details, \|, (Deactivate|Activate), Archive, \|, Edit, \|, Delete$/,
    )
  },
}
