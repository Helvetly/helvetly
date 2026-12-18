import type { Meta, StoryObj } from '@storybook/nextjs-vite'
import { http, HttpResponse } from 'msw'
import { expect, fireEvent, spyOn, userEvent, waitFor, within } from 'storybook/test'

import { HOURS_KEY } from '@/components/scheduling/hours-menu'
import { SchedulingPage } from '@/components/scheduling/scheduling-page'
import { instantOf } from '@/lib/scheduling'
import {
  emptyState,
  event,
  fatimaBusy,
  LUCA,
  ME,
  occurrence,
  sampleBusy,
  sampleState,
  schedulingHandlers,
  STORY_NOW,
  TEAM,
  type SchedulingState,
} from '@/mocks/scheduling'

import { engagement, page as listPage } from './api'
import { closeHeidi, dark, desktop, Frame, pageParameters, phone } from './frame'

const team = http.get('/api/v1/members', () => HttpResponse.json({ data: TEAM }))
const shared = sampleState()
const toastShows = (text: string) =>
  waitFor(() => expect(within(document.body).getByText(text)).toBeVisible())
const withState = (state: SchedulingState, query: Record<string, string> = {}) =>
  pageParameters('/scheduling', query, [team, ...schedulingHandlers(state)])

const meta = {
  title: 'Pages/Scheduling',
  // Every story starts from the same sessions, whatever the last one wrote.
  beforeEach: () => {
    closeHeidi()
    Object.assign(shared, sampleState())
    localStorage.removeItem(VIEW_KEY)
    localStorage.removeItem(LAYOUT_KEY)
    localStorage.removeItem(HOURS_KEY)
    localStorage.removeItem(CANCELLED_KEY)
    localStorage.removeItem(DAYS_KEY)
  },
  parameters: withState(shared),
  render: () => (
    <Frame>
      <SchedulingPage now={STORY_NOW} />
    </Frame>
  ),
  globals: desktop,
} satisfies Meta
export default meta
type Story = StoryObj<typeof meta>

const VIEW_KEY = 'helvetly.scheduling.view'
const LAYOUT_KEY = 'helvetly.scheduling.layout'
const CANCELLED_KEY = 'helvetly.scheduling.showCancelled'
const DAYS_KEY = 'helvetly.scheduling.days'
const body = () => within(document.body)
const pastCount = () => document.querySelectorAll('[data-past]').length
/** Opens the one view menu, named by the current view. */
const viewMenu = async () => {
  await userEvent.click(await body().findByRole('button', { name: /^Calendar view:/ }))
  return within(await body().findByRole('menu'))
}
const pickView = async (name: string) => {
  await userEvent.click((await viewMenu()).getByRole('menuitemradio', { name }))
}
const peopleMenu = async () => {
  await userEvent.click(await body().findByRole('button', { name: /^Hosts:/ }))
  return within(await body().findByRole('menu'))
}
const closeMenu = async () => {
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(body().queryByRole('menu')).not.toBeInTheDocument())
}
/** The page header's "…" menu. */
const moreMenu = async () => {
  await userEvent.click(body().getByRole('button', { name: 'More' }))
  return within(await body().findByRole('menu'))
}
/** Exports through the "…" menu and answers the CSV it downloaded. */
const exportedCsv = async () => {
  const blobs: Blob[] = []
  const create = spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
    if (blob instanceof Blob) blobs.push(blob)
    return 'blob:sessions'
  })
  const click = spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
  await userEvent.click((await moreMenu()).getByRole('menuitem', { name: 'Export CSV' }))
  create.mockRestore()
  click.mockRestore()
  const [blob] = blobs
  if (!blob) throw new Error('Nothing exported')
  return blob.text()
}
const everyone = async () => {
  await userEvent.click((await peopleMenu()).getByRole('menuitemradio', { name: 'Everyone' }))
}
/** Text on the primary fill uses its foreground token, so it reads in light and dark. */
const readsOnPrimary = (element: Element | null) => {
  if (!element) throw new Error('No element on the primary fill')
  expect(element).toHaveClass('bg-primary', 'text-primary-foreground')
  const style = getComputedStyle(element)
  expect(style.color).not.toBe(style.backgroundColor)
}

/** My week: my sessions by colour, a busy block from my calendar, the requests and "to mark" strips on top. */
export const Week: Story = {
  play: async () => {
    const page = body()
    await expect(
      await page.findByRole('heading', { name: '30 Nov 2026 – 6 Dec 2026' }),
    ).toBeVisible()
    await expect(await page.findByRole('button', { name: /Strategy session/ })).toBeVisible()
    // Another host's session is not mine.
    await expect(page.queryByRole('button', { name: /Design review/ })).not.toBeInTheDocument()
    // Busy times, requests and sessions to mark are requests of their own: wait for each.
    // Only the one ahead: Tuesday's busy hour is over and not drawn.
    await expect(
      await page.findByRole('button', {
        name: 'DDC online Clark from a connected calendar, 13:00–14:30',
      }),
    ).toBeVisible()
    await expect(page.getAllByRole('button', { name: /from a connected calendar/ })).toHaveLength(1)
    await expect(await page.findByRole('button', { name: '2 requests waiting' })).toBeVisible()
    await expect(await page.findByRole('button', { name: '1 session to mark' })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Calendar view:/ })).toHaveTextContent('Week')
    await expect(page.getByRole('button', { name: /^Hosts:/ })).toHaveTextContent('My sessions')
    // The now pill on the blue line: white text on the primary fill.
    readsOnPrimary(document.querySelector('[data-now-pill]'))
    // Monday, Tuesday and the morning of Wednesday (09:30 in Zurich) are past and hatched.
    await expect(pastCount()).toBe(3)
    // A past slot is no place for a new session: 09:00 is offered Thursday to Sunday, 09:30 from Wednesday.
    await expect(
      page.getAllByRole('button', { name: /^New session on .* at 09:00$/ }),
    ).toHaveLength(4)
    await expect(
      page.getAllByRole('button', { name: /^New session on .* at 09:30$/ }),
    ).toHaveLength(5)
  },
}
export const WeekDark = dark(Week)

/** My calendar's access was withdrawn at Google: opening Scheduling finds it, and its busy time leaves the week. */
export const CalendarRevokedOutside: Story = {
  parameters: withState(sampleState({ connected: ['google'], revokedOutside: true })),
  play: async () => {
    const page = body()
    const name = 'DDC online Clark from a connected calendar, 13:00–14:30'
    await expect(await page.findByRole('button', { name })).toBeVisible()
    await waitFor(() => expect(page.queryByRole('button', { name })).not.toBeInTheDocument())
    await expect(page.getByRole('button', { name: /Strategy session/ })).toBeVisible()
  },
}

const calendarEvent = (name: string) =>
  body().findByRole('button', { name: `${name} from a connected calendar, 08:00–09:00` })
const popover = async () => within(await body().findByRole('dialog'))
/** The busy times with their calendars' colours, as Google gives them. */
const coloured = () =>
  sampleState({
    busy: sampleBusy().map((block) => ({
      ...block,
      color: block.host_id === LUCA.id ? '#33b679' : '#7986cb',
    })),
  })

/** My own calendar's event: title and place on the block in its calendar's colour, the details in a popover. */
export const CalendarEventOwner: Story = {
  parameters: withState(coloured()),
  play: async () => {
    const block = await body().findByRole('button', {
      name: 'DDC online Clark from a connected calendar, 13:00–14:30',
    })
    await expect(block).toHaveTextContent('Lüssiweg 2B, 6300 Zug')
    // The calendar's own colour on the edge, not grey.
    await expect(getComputedStyle(block).borderLeftColor).toBe('rgb(121, 134, 203)')
    await userEvent.click(block)
    const details = await popover()
    await expect(details.getByText('DDC online Clark')).toBeVisible()
    await expect(details.getByText(/13:00–14:30/)).toBeVisible()
    await expect(details.getByText('Lüssiweg 2B, 6300 Zug')).toBeVisible()
    await expect(details.getByRole('link', { name: 'Open in Maps' })).toHaveAttribute(
      'href',
      expect.stringContaining('openstreetmap.org'),
    )
    await expect(details.getByText(/Bring the signed offer\./)).toBeVisible()
    // A meeting link in the description is a link that opens in a new tab.
    const meeting = details.getByRole('link', { name: 'https://zoom.us/j/3372456163' })
    await expect(meeting).toHaveAttribute('href', 'https://zoom.us/j/3372456163')
    await expect(meeting).toHaveAttribute('target', '_blank')
    await expect(details.getByText('anna@muster.ch')).toBeVisible()
    await expect(details.getByRole('link', { name: 'Open in Google Calendar' })).toHaveAttribute(
      'href',
      'https://calendar.google.com/calendar/event?eid=ev_story',
    )
  },
}
export const CalendarEventOwnerDark = dark(CalendarEventOwner)

/** Another host's calendar they do not share: "Busy" in its colour, and whose calendar it is. */
export const CalendarEventOtherPrivate: Story = {
  parameters: withState(coloured()),
  play: async () => {
    await everyone()
    const block = await calendarEvent('Busy')
    await expect(getComputedStyle(block).borderLeftColor).toBe('rgb(51, 182, 121)')
    await userEvent.click(block)
    const details = await popover()
    await expect(
      details.getByText('Busy in Luca Rossi’s calendar. The details are private.'),
    ).toBeVisible()
    await expect(details.queryByRole('link')).not.toBeInTheDocument()
  },
}

/** Another host shares their calendar's details: members see them as the host does. */
export const CalendarEventOtherShared: Story = {
  parameters: withState(
    sampleState({
      busy: [
        {
          host_id: LUCA.id,
          starts_at: instantOf('2026-12-03', 8 * 60, 'Europe/Zurich').toISOString(),
          ends_at: instantOf('2026-12-03', 9 * 60, 'Europe/Zurich').toISOString(),
          color: null,
          details: {
            title: 'Client workshop',
            calendar: 'Work',
            provider: 'microsoft',
            url: 'https://outlook.office365.com/owa/?itemid=x',
          },
        },
      ],
    }),
  ),
  play: async () => {
    await everyone()
    await userEvent.click(await calendarEvent('Client workshop'))
    const details = await popover()
    await expect(details.getByText('Client workshop')).toBeVisible()
    await expect(details.getByText('Work')).toBeVisible()
    await expect(details.getByRole('link', { name: 'Open in Outlook' })).toBeVisible()
  },
}

/** An event in its own colour (Google's Tangerine over its calendar's Lavender) with its guests. */
const withGuests = () =>
  withState(
    sampleState({
      busy: [
        {
          host_id: ME.id,
          starts_at: instantOf('2026-12-03', 8 * 60, 'Europe/Zurich').toISOString(),
          ends_at: instantOf('2026-12-03', 9 * 60, 'Europe/Zurich').toISOString(),
          color: '#7986cb',
          details: {
            title: 'DDC online Marco',
            color: '#f4511e',
            calendar: 'anna@muster.ch',
            provider: 'google',
            url: 'https://calendar.google.com/calendar/event?eid=ev_marco',
            guests: [
              {
                email: 'anna@muster.ch',
                name: 'Anna Muster',
                response: 'accepted',
                organizer: true,
                self: true,
              },
              {
                email: 'marco@keller-holzbau.ch',
                name: 'Marco Keller',
                response: 'accepted',
                client: {
                  id: 'cli_2',
                  name: 'Keller Holzbau AG',
                  archived: false,
                  participant: null,
                },
              },
              {
                email: 'lorenzo@eurochem.example',
                name: 'Lorenzo Percic',
                response: 'tentative',
                client: {
                  id: 'cli_eurochem',
                  name: 'EuroChem Group AG',
                  archived: false,
                  participant: { id: 'con_lorenzo', name: 'Lorenzo Percic' },
                },
              },
              {
                email: 'old@example.com',
                response: 'declined',
                client: {
                  id: 'cli_old',
                  name: 'Old Client GmbH',
                  archived: true,
                  participant: null,
                },
              },
            ],
          },
        },
      ],
    }),
  )

/** The event's card lists its guests: the organiser first, each one's answer, and the guests who are clients linked. */
export const CalendarEventGuests: Story = {
  parameters: withGuests(),
  play: async () => {
    const block = await calendarEvent('DDC online Marco')
    // The event's own colour, not its calendar's.
    await expect(getComputedStyle(block).borderLeftColor).toBe('rgb(244, 81, 30)')
    await userEvent.click(block)
    const details = await popover()
    await expect(details.getByText('4 guests')).toBeVisible()
    await expect(details.getByText('· Organizer')).toBeVisible()
    // Each guest's answer, read out before the name.
    await expect(details.getByText('Maybe:')).toBeInTheDocument()
    await expect(details.getByText('Declined:')).toBeInTheDocument()
    await expect(
      details.getByRole('link', { name: 'Client: Old Client GmbH · Archived' }),
    ).toBeVisible()
    await expect(details.getByRole('link', { name: 'Client: EuroChem Group AG' })).toBeVisible()
    // The organiser is no client: three links for four guests.
    await expect(details.getAllByRole('link', { name: /^Client:/ })).toHaveLength(3)
  },
}
export const CalendarEventGuestsDark = dark(CalendarEventGuests)

/** A guest's client opens in its drawer over the calendar, in place: the card closes, the page stays. */
export const CalendarEventGuestOpensClient: Story = {
  parameters: withGuests(),
  play: async () => {
    await userEvent.click(await calendarEvent('DDC online Marco'))
    const details = await popover()
    const path = window.location.pathname
    await userEvent.click(details.getByRole('link', { name: 'Client: Keller Holzbau AG' }))
    await waitFor(() =>
      expect(new URLSearchParams(window.location.search).getAll('drawer')).toEqual([
        'client:cli_2',
      ]),
    )
    await expect(window.location.pathname).toBe(path)
    await expect(await body().findByRole('dialog', { name: 'Keller Holzbau AG' })).toBeVisible()
    await expect(body().queryByText('4 guests')).not.toBeInTheDocument()
  },
}

/** Per day heading: whether its left and right edges are within 1 px of its column's under it. */
const aligned = () =>
  [...document.querySelectorAll<HTMLElement>('[data-day-heading]')].map((heading) => {
    const top = heading.getBoundingClientRect()
    const bottom = document
      .querySelector(`[data-day-column="${heading.dataset.dayHeading}"]`)
      ?.getBoundingClientRect()
    return (
      !!bottom && Math.abs(top.left - bottom.left) <= 1 && Math.abs(top.right - bottom.right) <= 1
    )
  })

/** Each day heading sits exactly over its column, scrollbar or not: heading and body share one column template. */
export const HeadingsAlignWithColumns: Story = {
  play: async () => {
    const page = body()
    await page.findByRole('button', { name: /Strategy session/ })
    await expect(aligned()).toEqual(Array(7).fill(true))
    await everyone()
    await page.findByRole('button', { name: /Design review/ })
    await expect(aligned()).toEqual(Array(7).fill(true))
    await pickView('Day')
    await page.findByRole('heading', { name: 'Wednesday, 2 December 2026' })
    await expect(aligned()).toEqual([true])
  },
}

/** Working hours 11:00–14:00: sessions outside them are counted at the column's edge, and a count shows the full day. */
export const WorkingHours: Story = {
  beforeEach: () => {
    localStorage.setItem(HOURS_KEY, JSON.stringify({ mode: 'work', work: { from: 11, to: 14 } }))
  },
  play: async () => {
    const page = body()
    const menu = await viewMenu()
    await expect(menu.getByRole('menuitemradio', { name: /^Working hours/ })).toHaveTextContent(
      '11:00–14:00',
    )
    await expect(menu.getByRole('menuitemradio', { name: /^Working hours/ })).toBeChecked()
    await closeMenu()
    await waitFor(() => expect(page.getAllByRole('button', { name: '1 earlier' })).toHaveLength(3))
    // Monday's 14:00 kick-off and Thursday's 15:00 intro call.
    await expect(page.getAllByRole('button', { name: '1 later' })).toHaveLength(2)
    await expect(page.queryByRole('button', { name: /Strategy session/ })).not.toBeInTheDocument()
    await expect(
      page.queryAllByRole('button', { name: /^New session on .* at 10:30$/ }),
    ).toHaveLength(0)
    await expect(
      page.getAllByRole('button', { name: /^New session on .* at 13:30$/ }),
    ).toHaveLength(5)
    await userEvent.click(page.getAllByRole('button', { name: '1 earlier' })[0]!)
    await expect(await page.findByRole('button', { name: /Strategy session/ })).toBeVisible()
    await expect((await viewMenu()).getByRole('menuitemradio', { name: 'Full day' })).toBeChecked()
    await closeMenu()
    await expect(page.queryByRole('button', { name: '1 earlier' })).not.toBeInTheDocument()
    await expect(JSON.parse(localStorage.getItem(HOURS_KEY) ?? '{}')).toMatchObject({
      mode: 'full',
      work: { from: 11, to: 14 },
    })
  },
}

/** The view menu holds the hours: the full day by default; Working hours suggests 06:00–22:00, whole hours, end after start. */
export const ChooseHours: Story = {
  parameters: withState(sampleState(), { view: 'day' }),
  play: async () => {
    const page = body()
    await expect(
      await page.findByRole('button', { name: /^New session on .* at 23:30$/ }),
    ).toBeVisible()
    let menu = await viewMenu()
    await expect(menu.getByRole('menuitemradio', { name: 'Full day' })).toBeChecked()
    const work = menu.getByRole('menuitemradio', { name: /^Working hours/ })
    await userEvent.click(work)
    // The menu stays open for the range.
    await expect(work).toBeChecked()
    await expect(work).toHaveTextContent('06:00–22:00')
    await userEvent.selectOptions(menu.getByRole('combobox', { name: 'From' }), '08:00')
    await userEvent.selectOptions(menu.getByRole('combobox', { name: 'To' }), '18:00')
    await expect(work).toHaveTextContent('08:00–18:00')
    await closeMenu()
    await expect(
      page.queryByRole('button', { name: /^New session on .* at 18:00$/ }),
    ).not.toBeInTheDocument()
    await expect(page.getByRole('button', { name: /^New session on .* at 17:30$/ })).toBeVisible()
    // A start at or after the end moves the end one hour past it.
    menu = await viewMenu()
    await userEvent.selectOptions(menu.getByRole('combobox', { name: 'From' }), '20:00')
    await expect(menu.getByRole('menuitemradio', { name: /^Working hours/ })).toHaveTextContent(
      '20:00–21:00',
    )
    await expect(JSON.parse(localStorage.getItem(HOURS_KEY) ?? '{}')).toEqual({
      mode: 'work',
      work: { from: 20, to: 21 },
    })
    await closeMenu()
  },
}

/** The grid's geometry: the space under the day headings, the hours' height, and whether it scrolls. */
const grid = () => {
  const scroller = document.querySelector<HTMLElement>('[data-grid-scroller]')
  const hours = document.querySelector<HTMLElement>('[data-grid-body]')
  const heading = scroller?.firstElementChild
  if (!scroller || !hours || !(heading instanceof HTMLElement)) throw new Error('No time grid')
  return {
    scroller,
    space: scroller.clientHeight - heading.offsetHeight,
    height: hours.offsetHeight,
    scrolls: scroller.scrollHeight > scroller.clientHeight + 1,
  }
}
const workingHours = (from: number, to: number) => () => {
  localStorage.setItem(HOURS_KEY, JSON.stringify({ mode: 'work', work: { from, to } }))
  localStorage.setItem(LAYOUT_KEY, 'calendar')
}
const label = (hour: number) => document.querySelector(`[data-hour-label="${hour}"]`)
const clockOf = (hour: number) => `${String(hour % 24).padStart(2, '0')}:00`
/** The chosen hours fill the space exactly, or (too little room) scroll from a readable minimum; never a blank band. */
const fillsTheSpace = async (from: number, to: number) => {
  await waitFor(() => expect(document.querySelector('[data-grid-body]')).not.toBeNull())
  await waitFor(() => {
    const { space, height, scrolls } = grid()
    expect(height).toBeGreaterThanOrEqual(space - 1)
    if (scrolls) expect(height / (to - from)).toBe(40)
    else expect(height).toBeLessThanOrEqual(space + 1)
  })
  // Every hour is labelled, the first under the headings and the last above the bottom edge.
  await expect(label(from)).toHaveTextContent(clockOf(from))
  await expect(label(to)).toHaveTextContent(clockOf(to))
}

/** Working hours 07:00–18:00 fill the calendar from the 07:00 line to the 18:00 line, with no band above or below. */
export const FitsWorkingHours: Story = {
  beforeEach: workingHours(7, 18),
  play: async () => {
    await fillsTheSpace(7, 18)
    await expect(grid().scrolls).toBe(false)
    const last = document.querySelector('[data-hour-label="18"]')?.getBoundingClientRect()
    await expect(last?.bottom ?? Infinity).toBeLessThanOrEqual(
      grid().scroller.getBoundingClientRect().bottom + 1,
    )
  },
}
export const FitsWorkingHoursPhone = phone(FitsWorkingHours)

/** 06:00–22:00, a longer range: fits a tall window, scrolls from a readable minimum in a short one. */
export const FitsLongDay: Story = {
  beforeEach: workingHours(6, 22),
  play: () => fillsTheSpace(6, 22),
}
export const FitsLongDayPhone = phone(FitsLongDay)

/** The day view fills the space the same way. */
export const FitsDay: Story = {
  beforeEach: () => {
    workingHours(7, 18)()
    localStorage.setItem(VIEW_KEY, 'day')
  },
  play: async () => {
    await expect(await body().findByRole('heading', { name: /2 December 2026/ })).toBeVisible()
    await fillsTheSpace(7, 18)
    await expect(grid().scrolls).toBe(false)
  },
}

const weekendSession = occurrence({
  id: 'soc_weekend',
  title: 'Saturday workshop',
  starts_at: instantOf('2026-12-05', 10 * 60, 'Europe/Zurich').toISOString(),
  ends_at: instantOf('2026-12-05', 11 * 60, 'Europe/Zurich').toISOString(),
})
const withWeekend = () =>
  withState(sampleState({ occurrences: [...sampleState().occurrences, weekendSession] }))

/** Weekdays only: Monday to Friday, the title says so, and the hidden weekend's session is counted in a chip that
 * brings the whole week back. The choice is remembered. */
export const WeekdaysOnly: Story = {
  parameters: withWeekend(),
  play: async () => {
    const page = body()
    await page.findByRole('button', { name: /Saturday workshop/ })
    await expect(document.querySelectorAll('[data-day-heading]')).toHaveLength(7)
    await userEvent.click((await viewMenu()).getByRole('menuitemradio', { name: 'Weekdays only' }))
    await closeMenu()
    await expect(
      await page.findByRole('heading', { name: '30 Nov 2026 – 4 Dec 2026' }),
    ).toBeVisible()
    await expect(document.querySelectorAll('[data-day-heading]')).toHaveLength(5)
    await expect(page.queryByRole('button', { name: /Saturday workshop/ })).not.toBeInTheDocument()
    await expect(localStorage.getItem(DAYS_KEY)).toBe('weekdays')
    // The next week keeps Monday to Friday.
    await userEvent.click(page.getByRole('button', { name: 'Next' }))
    await expect(
      await page.findByRole('heading', { name: '7 Dec 2026 – 11 Dec 2026' }),
    ).toBeVisible()
    await userEvent.click(page.getByRole('button', { name: 'Previous' }))
    await userEvent.click(await page.findByRole('button', { name: '+1 on the weekend' }))
    await expect(
      await page.findByRole('heading', { name: '30 Nov 2026 – 6 Dec 2026' }),
    ).toBeVisible()
    await expect(await page.findByRole('button', { name: /Saturday workshop/ })).toBeVisible()
    await expect(localStorage.getItem(DAYS_KEY)).toBe('all')
  },
}

/** On a phone the remembered weekdays choice opens Monday to Friday with the weekend's count. */
export const WeekdaysOnlyPhone = phone({
  parameters: withWeekend(),
  beforeEach: () => {
    localStorage.setItem(DAYS_KEY, 'weekdays')
    localStorage.setItem(LAYOUT_KEY, 'calendar')
  },
  play: async () => {
    await expect(
      await body().findByRole('heading', { name: '30 Nov 2026 – 4 Dec 2026' }),
    ).toBeVisible()
    await expect(document.querySelectorAll('[data-day-heading]')).toHaveLength(5)
    await expect(await body().findByRole('button', { name: '+1 on the weekend' })).toBeVisible()
  },
} satisfies Story)

/** One menu switches the period and the layout; the choice goes into the URL and is remembered. Month has no hours. */
export const ViewMenuSwitches: Story = {
  play: async () => {
    const page = body()
    await page.findByRole('button', { name: /Strategy session/ })
    await pickView('Month')
    await expect(await page.findByRole('heading', { name: 'December 2026' })).toBeVisible()
    await expect(page.getByRole('button', { name: /^Calendar view:/ })).toHaveTextContent('Month')
    const menu = await viewMenu()
    await expect(menu.queryByRole('menuitemradio', { name: 'Full day' })).not.toBeInTheDocument()
    await userEvent.click(menu.getByRole('menuitemradio', { name: 'List' }))
    await expect(await page.findByRole('button', { name: /^Filters/ })).toBeVisible()
    // Export is in the header's "…" menu, not in the list's toolbar.
    await expect(page.queryByRole('button', { name: 'Export CSV' })).not.toBeInTheDocument()
    await expect(localStorage.getItem(LAYOUT_KEY)).toBe('list')
    await expect(new URLSearchParams(window.location.search).get('layout')).toBe('list')
    await pickView('Day')
    await expect(
      await page.findByRole('heading', { name: 'Wednesday, 2 December 2026', level: 2 }),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: /^Filters/ })).toBeVisible()
    await userEvent.click((await viewMenu()).getByRole('menuitemradio', { name: 'Calendar' }))
    await expect(await page.findByRole('button', { name: /Strategy session/ })).toBeVisible()
    await expect(page.queryByRole('button', { name: /^Filters/ })).not.toBeInTheDocument()
    // The calendar exports the sessions of the range it shows.
    await expect(await exportedCsv()).toContain('Strategy session')
    await expect(localStorage.getItem(VIEW_KEY)).toBe('day')
  },
}

/** Cancelled sessions stay off the calendar until the view menu shows them; the choice is remembered. */
export const CancelledHiddenOnCalendar: Story = {
  parameters: withState(
    sampleState({
      events: [event()],
      occurrences: [
        occurrence({ id: 'soc_1', starts_at: '2026-12-02T10:00:00Z' }),
        occurrence({
          id: 'soc_2',
          title: 'Called off',
          starts_at: '2026-12-02T13:00:00Z',
          status: 'cancelled_on_time',
        }),
      ],
    }),
  ),
  play: async () => {
    const page = body()
    await page.findByRole('button', { name: /Strategy session/ })
    await expect(page.queryByRole('button', { name: /Called off/ })).not.toBeInTheDocument()
    await userEvent.click(
      (await viewMenu()).getByRole('menuitemcheckbox', { name: 'Show cancelled sessions' }),
    )
    await expect(await page.findByRole('button', { name: /Called off/ })).toBeVisible()
    await expect(localStorage.getItem(CANCELLED_KEY)).toBe('true')
    await closeMenu()
  },
}

/** One people filter: my sessions by default, everyone, or the hosts ticked (two side by side). */
export const PeopleFilter: Story = {
  play: async () => {
    const page = body()
    await page.findByRole('button', { name: /Strategy session/ })
    let menu = await peopleMenu()
    await expect(menu.getByRole('menuitemradio', { name: 'My sessions' })).toBeChecked()
    await userEvent.click(menu.getByRole('menuitemcheckbox', { name: 'Luca Rossi' }))
    await expect(menu.getByRole('menuitemcheckbox', { name: 'Luca Rossi' })).toBeChecked()
    await closeMenu()
    await expect(page.getByRole('button', { name: /^Hosts:/ })).toHaveTextContent('Luca Rossi')
    await expect(await page.findByRole('button', { name: /Design review/ })).toBeVisible()
    await waitFor(() =>
      expect(page.queryByRole('button', { name: /Strategy session/ })).not.toBeInTheDocument(),
    )
    menu = await peopleMenu()
    await userEvent.click(menu.getByRole('menuitemcheckbox', { name: 'Mia Keller' }))
    await closeMenu()
    await expect(page.getByRole('button', { name: /^Hosts:/ })).toHaveTextContent('2 hosts')
    await expect(await page.findByRole('button', { name: /Quick check-in/ })).toBeVisible()
    await expect(page.getAllByText('Luca')).toHaveLength(7)
    await userEvent.click((await peopleMenu()).getByRole('menuitemradio', { name: 'My sessions' }))
    await expect(page.getByRole('button', { name: /^Hosts:/ })).toHaveTextContent('My sessions')
    await expect(await page.findByRole('button', { name: /Strategy session/ })).toBeVisible()
  },
}

/** Everyone with three hosts: each day shows the hosts side by side, overlapping sessions share a lane. */
export const EveryoneSideBySide: Story = {
  play: async () => {
    await everyone()
    const page = body()
    await expect(await page.findByRole('button', { name: /Design review/ })).toBeVisible()
    await expect(page.getByRole('button', { name: /Quick check-in/ })).toBeVisible()
    // Lanes are headed by the hosts' first names, once per day.
    await expect(page.getAllByText('Luca')).toHaveLength(7)
  },
}

/** Many overlapping sessions of one host: each takes its own column instead of covering the others. */
export const ManyOverlaps: Story = {
  parameters: withState(
    sampleState({
      occurrences: [0, 15, 30, 45].map((offset, index) =>
        occurrence({
          id: `soc_o${index}`,
          title: `Session ${index + 1}`,
          starts_at: new Date(Date.parse('2026-12-02T09:00:00Z') + offset * 60_000).toISOString(),
        }),
      ),
    }),
    { view: 'day' },
  ),
  play: async () => {
    const page = body()
    const blocks = await Promise.all(
      [1, 2, 3, 4].map((n) => page.findByRole('button', { name: new RegExp(`^Session ${n}`) })),
    )
    const lefts = blocks.map((block) => block.getBoundingClientRect().left)
    await expect(new Set(lefts).size).toBe(4)
  },
}

/** Nothing scheduled: the empty grid fills the page with no sentence under it; a slot schedules one. */
export const Empty: Story = {
  parameters: withState(emptyState()),
  play: async () => {
    const page = body()
    await expect(
      await page.findByRole('heading', { name: '30 Nov 2026 – 6 Dec 2026' }),
    ).toBeVisible()
    await expect(page.queryByText('Nothing scheduled here yet.')).not.toBeInTheDocument()
    await expect(page.queryByRole('button', { name: /requests waiting/ })).not.toBeInTheDocument()
    await userEvent.click(page.getByRole('button', { name: /^New session on .*3.* at 10:00$/ }))
    await expect(await page.findByRole('heading', { name: 'New session' })).toBeVisible()
  },
}

/** The chosen view is remembered: Month is saved, and the next visit without ?view opens on it. */
export const ViewRemembered: Story = {
  beforeEach: () => {
    localStorage.setItem(VIEW_KEY, 'day')
  },
  play: async () => {
    const page = body()
    await expect(
      await page.findByRole('heading', { name: 'Wednesday, 2 December 2026' }),
    ).toBeVisible()
    await pickView('Month')
    await expect(await page.findByRole('heading', { name: 'December 2026' })).toBeVisible()
    await expect(localStorage.getItem(VIEW_KEY)).toBe('month')
  },
}

/** The week summer time ends (Sunday 25 October): 09:00 before and after the switch sits at 09:00 both times. */
export const DstWeek: Story = {
  parameters: withState(
    sampleState({
      occurrences: ['2026-10-23', '2026-10-25'].map((date, index) =>
        occurrence({
          id: `soc_dst${index}`,
          title: `Coaching ${index + 1}`,
          starts_at: instantOf(date, 9 * 60, 'Europe/Zurich').toISOString(),
        }),
      ),
    }),
    { date: '2026-10-25' },
  ),
  play: async () => {
    const page = body()
    const before = await page.findByRole('button', { name: /Coaching 1/ })
    const after = await page.findByRole('button', { name: /Coaching 2/ })
    await expect(before).toHaveTextContent('09:00')
    await expect(after).toHaveTextContent('09:00')
    await expect(before.getBoundingClientRect().top).toBe(after.getBoundingClientRect().top)
  },
}

/** A month: a count per day, the day's sessions in a popover, one opens the drawer. */
export const Month: Story = {
  parameters: withState(shared, { view: 'month' }),
  play: async () => {
    const page = body()
    await expect(await page.findByRole('heading', { name: 'December 2026' })).toBeVisible()
    // 30 November and 1 December are past.
    await expect(pastCount()).toBe(2)
    // Today's number on its blue circle: white text on the primary fill.
    readsOnPrimary(document.querySelector('[data-today]'))
    await userEvent.click(
      (await page.findAllByRole('button', { name: '1 session' }))[0] ?? document.body,
    )
    await userEvent.click(await page.findByRole('button', { name: /Kick-off/ }))
    await expect(await page.findByRole('heading', { name: 'Kick-off' })).toBeVisible()
  },
}

export const MonthDark = dark(Month)

const withDayOff = (date: string, name: string) => sampleState({ holidays: [{ date, name }] })
const fieldValue = (id: string) => {
  const field = document.getElementById(id)
  return field instanceof HTMLInputElement ? field.value : null
}
const dayOffHeading = () => document.querySelector('[data-day-heading="2026-12-03"]')
/** The day heading's label, whose tooltip explains the marked day. */
const markLabel = (date: string) => {
  const mark = document.querySelector(`[data-day-heading="${date}"] [data-day-mark]`)
  if (!mark) throw new Error(`No day label on ${date}`)
  return mark
}
const scheduleButton = () => within(document.body).getByRole('button', { name: 'Schedule' })

/** A day off in the month: its name as a chip on a calm amber tint; past days add nothing, other days open the form there. */
export const MonthDayOff: Story = {
  parameters: withState(withDayOff('2026-12-25', 'Christmas Day'), { view: 'month' }),
  play: async () => {
    const page = body()
    await expect(await page.findByText('Christmas Day')).toBeVisible()
    const cell = document.querySelector('[data-day-cell="2026-12-25"]')
    await expect(cell).toHaveAttribute('data-day-off', 'true')
    // Past days take no new session; today and later have their "+" and the whole cell.
    await expect(
      page.queryByRole('button', { name: /^New session on Tuesday, 1 December/ }),
    ).not.toBeInTheDocument()
    await expect(document.querySelector('[data-add-day="2026-12-01"]')).toBeNull()
    await expect(document.querySelector('[data-add-day="2026-12-10"]')).not.toBeNull()

    // Keyboard: the cell is a button; Enter opens the form on that day at 09:00.
    page.getByRole('button', { name: /^New session on Thursday, 10 December 2026$/ }).focus()
    await userEvent.keyboard('{Enter}')
    await expect(await page.findByRole('heading', { name: 'New session' })).toBeVisible()
    await waitFor(() => expect(fieldValue('session-date')).toBe('2026-12-10'))
    await expect(fieldValue('session-time')).toBe('09:00')
    await expect(document.querySelector('[data-day-off-warning]')).toBeNull()
    await userEvent.click(page.getByRole('button', { name: 'Cancel' }))
    await waitFor(() =>
      expect(page.queryByRole('heading', { name: 'New session' })).not.toBeInTheDocument(),
    )

    // The day off's "+" opens the form with the special-request warning.
    await userEvent.click(document.querySelector('[data-add-day="2026-12-25"]') ?? document.body)
    await expect(await page.findByText(/is a day off \(Christmas Day\)/)).toBeVisible()
    await waitFor(() => expect(fieldValue('session-date')).toBe('2026-12-25'))
    await expect(scheduleButton()).toBeDisabled()
  },
}

/** A day off in the week: the heading names it, the column is tinted; scheduling there needs a deliberate yes. */
export const WeekDayOff: Story = {
  parameters: withState(withDayOff('2026-12-03', 'Company outing')),
  play: async () => {
    const page = body()
    await waitFor(() => expect(dayOffHeading()).toHaveTextContent('Company outing'))
    await expect(dayOffHeading()).toHaveAttribute('data-day-off', 'true')
    // Hovering the heading's label explains the day off in the shared tooltip, not a native title.
    await expect(document.querySelector('[data-day-column="2026-12-03"]')).not.toHaveAttribute(
      'title',
    )
    await userEvent.hover(markLabel('2026-12-03'))
    await expect(
      await page.findByRole('tooltip', { name: /a day off for the whole workspace/ }),
    ).toBeInTheDocument()
    await userEvent.unhover(markLabel('2026-12-03'))
    // The heading's "+" opens the form that day; Schedule waits for the special-request box.
    await userEvent.click(
      page.getByRole('button', { name: /^New session on Thursday, 3 December 2026/ }),
    )
    await expect(
      await page.findByText(/is a day off \(Company outing\)\. Schedule anyway/),
    ).toBeVisible()
    await expect(scheduleButton()).toBeDisabled()
    await userEvent.click(page.getByRole('checkbox', { name: 'Schedule as a special request' }))
    await expect(scheduleButton()).toBeEnabled()
    // Another date takes the warning away; coming back keeps that date's yes.
    const date = document.getElementById('session-date')
    if (!(date instanceof HTMLInputElement)) throw new Error('No date field')
    fireEvent.change(date, { target: { value: '2026-12-04' } })
    await waitFor(() => expect(document.querySelector('[data-day-off-warning]')).toBeNull())
    await expect(scheduleButton()).toBeEnabled()
    fireEvent.change(date, { target: { value: '2026-12-03' } })
    await expect(
      await page.findByRole('checkbox', { name: 'Schedule as a special request' }),
    ).toBeChecked()
    await expect(scheduleButton()).toBeEnabled()
  },
}

/** The list names a day off on its date, with or without sessions that day. */
export const ListDayOff: Story = {
  parameters: withState(withDayOff('2026-12-03', 'Company outing'), { layout: 'list' }),
  play: async () => {
    const page = body()
    await expect(await page.findByText('Day off · Company outing')).toBeVisible()
    await expect(page.getByRole('heading', { name: 'Thursday, 3 December 2026' })).toBeVisible()
  },
}

const unavailableHeading = () => document.querySelector('[data-day-heading="2026-12-04"]')

/** The host's own day off (an exception without hours) is tinted like a day off; one with hours of its own is not. */
export const WeekUnavailable: Story = {
  parameters: withState(
    sampleState({
      overrides: [
        { date: '2026-12-04', start: null, end: null },
        { date: '2026-12-03', start: '09:00', end: '12:00' },
      ],
    }),
  ),
  play: async () => {
    await waitFor(() => expect(unavailableHeading()).toHaveTextContent('Not available'))
    await expect(unavailableHeading()).toHaveAttribute('data-day-off', 'true')
    await userEvent.hover(markLabel('2026-12-04'))
    await expect(
      await body().findByRole('tooltip', {
        name: /^Anna Muster is not available that day: a day off in their exceptions/,
      }),
    ).toBeInTheDocument()
    await expect(dayOffHeading()).not.toHaveAttribute('data-day-off')
  },
}

/** A host's day off with a note: the heading shows the note, its tooltip names the host and the note. */
export const WeekUnavailableNote: Story = {
  parameters: withState(
    sampleState({ overrides: [{ date: '2026-12-04', start: null, end: null, note: 'Vacation' }] }),
  ),
  play: async () => {
    await waitFor(() => expect(unavailableHeading()).toHaveTextContent('Vacation'))
    await userEvent.hover(markLabel('2026-12-04'))
    await expect(
      await body().findByRole('tooltip', {
        name: /^Anna Muster is not available.*Note: Vacation$/,
      }),
    ).toBeInTheDocument()
  },
}

/** The list names the host's day off on its date too. */
export const ListUnavailable: Story = {
  parameters: withState(
    sampleState({ overrides: [{ date: '2026-12-04', start: null, end: null }] }),
    { layout: 'list' },
  ),
  play: async () => {
    await expect(await body().findByText('Anna Muster is not available')).toBeVisible()
  },
}

/** Moving a session onto a day off (Alt+→ here, a drag alike) asks first, then moves it as a special request. */
export const MoveOntoDayOff: Story = {
  parameters: withState(withDayOff('2026-12-03', 'Company outing')),
  play: async () => {
    const page = body()
    await page.findByText('Company outing')
    const block = await page.findByRole('button', { name: /Strategy session/ })
    block.focus()
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}')
    const dialog = within(await page.findByRole('dialog'))
    await expect(dialog.getByText(/is a day off \(Company outing\)/)).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Move anyway' }))
    await toastShows('Session saved.')
  },
}

/** The agenda (an old ?view=list link opens it): days with a date column, today circled, a month line where the week crosses one, filters in one popover. */
export const List: Story = {
  parameters: withState(shared, { view: 'list' }),
  play: async () => {
    const page = body()
    await expect(
      await page.findByRole('heading', { name: 'Wednesday, 2 December 2026' }),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: /^Calendar view:/ })).toHaveTextContent('List')
    // Only days with sessions, each once: Monday's kick-off and Wednesday's sessions.
    const days = [...document.querySelectorAll<HTMLElement>('[data-list-day]')].map(
      (day) => day.dataset.listDay,
    )
    await expect(days).toEqual(expect.arrayContaining(['2026-11-30', '2026-12-02']))
    await expect(new Set(days).size).toBe(days.length)
    // The week runs from November into December: a month line before each.
    await expect(
      [...document.querySelectorAll<HTMLElement>('[data-month]')].map((line) => line.textContent),
    ).toEqual(['November 2026', 'December 2026'])
    readsOnPrimary(document.querySelector('[data-today]'))
    await expect(document.querySelectorAll('[data-today]')).toHaveLength(1)
    // A past day's date is muted.
    await expect(document.querySelector('[data-list-day="2026-11-30"] h3')).toHaveClass(
      'text-muted-foreground',
    )
    await expect(page.getByRole('button', { name: /Strategy session/ })).toBeVisible()
    await userEvent.click(page.getByRole('button', { name: /^Filters/ }))
    const filters = within(await page.findByRole('dialog', { name: 'Filters' }))
    await userEvent.click(filters.getByRole('button', { name: /^Status/ }))
    await userEvent.click(await page.findByRole('option', { name: 'Requested' }))
    await userEvent.keyboard('{Escape}')
    await waitFor(() =>
      expect(page.queryByRole('button', { name: /Strategy session/ })).not.toBeInTheDocument(),
    )
    await expect(page.getByRole('button', { name: /^Filters/ })).toHaveTextContent('1')
    // The "…" menu exports what the filters leave.
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page.queryByRole('dialog')).not.toBeInTheDocument())
    const csv = await exportedCsv()
    await expect(csv).toContain('Intro call')
    await expect(csv).not.toContain('Strategy session')
    // A row opens the session in the drawer, from the keyboard too.
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(page.queryByRole('dialog')).not.toBeInTheDocument())
    const row = await page.findByRole('button', { name: /Intro call/ })
    row.focus()
    await userEvent.keyboard('{Enter}')
    await expect(await page.findByRole('heading', { name: 'Intro call' })).toBeVisible()
  },
}
export const ListDark = dark(List)

/** An empty period in the list: the standard empty state; the header's New session schedules. */
export const ListEmpty: Story = {
  parameters: withState(emptyState(), { layout: 'list' }),
  play: async () => {
    const page = body()
    const empty = await page.findByText('No sessions in this period')
    await expect(empty.closest('[data-slot="empty-state"]')).toHaveTextContent(
      'Try another range or filters, or schedule a session with New session.',
    )
    await expect(page.getAllByRole('button', { name: 'New session' })).toHaveLength(1)
    await expect((await moreMenu()).getByRole('menuitem', { name: 'Export CSV' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await closeMenu()
  },
}

/** Filters that leave nothing say so and offer to clear them. */
export const ListFilteredEmpty: Story = {
  parameters: withState(shared, { layout: 'list' }),
  play: async () => {
    const page = body()
    await page.findByRole('button', { name: /Strategy session/ })
    await userEvent.type(page.getByRole('searchbox'), 'nothing like this')
    await expect(
      await page.findByText('No session matches these filters or this search.'),
    ).toBeVisible()
    await userEvent.click(page.getByRole('button', { name: 'Clear filters' }))
    await expect(await page.findByRole('button', { name: /Strategy session/ })).toBeVisible()
    await expect(page.getByRole('searchbox')).toHaveValue('')
  },
}

/** The card under the page header keeps its rounded top corners in every layout: the grid's sticky headings stay inside it. */
export const CardCorners: Story = {
  play: async () => {
    const page = body()
    await page.findByRole('button', { name: /Strategy session/ })
    const card = document.querySelector<HTMLElement>('[data-sched-card]')
    if (!card) throw new Error('No scheduling card')
    const check = () => {
      const style = getComputedStyle(card)
      expect(parseFloat(style.borderTopLeftRadius)).toBeGreaterThan(0)
      expect(parseFloat(style.borderTopRightRadius)).toBeGreaterThan(0)
      expect(style.overflow).toBe('hidden')
      const box = card.getBoundingClientRect()
      const heading = document.querySelector('[data-day-heading]')?.parentElement
      if (heading) {
        const top = heading.getBoundingClientRect()
        expect(top.top).toBeGreaterThanOrEqual(box.top)
        expect(top.left).toBeGreaterThanOrEqual(box.left)
        expect(top.right).toBeLessThanOrEqual(box.right)
      }
    }
    check()
    await pickView('Month')
    await page.findByRole('heading', { name: 'December 2026' })
    check()
    await userEvent.click((await viewMenu()).getByRole('menuitemradio', { name: 'List' }))
    await page.findByRole('button', { name: /^Filters/ })
    check()
  },
}
export const CardCornersDark = dark(CardCorners)

/** Phones open on the list; the week does not fit. */
export const Phone = phone({
  play: async () => {
    const page = body()
    await expect(
      await page.findByRole('heading', { name: 'Wednesday, 2 December 2026' }),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: /^Calendar view:/ })).toHaveTextContent('List')
    await expect(page.getByRole('button', { name: 'More' })).toBeVisible()
  },
} satisfies Story)

/** "To mark" lists past open sessions; marking one attended takes it off. */
export const ToMark: Story = {
  play: async () => {
    const page = body()
    await userEvent.click(await page.findByRole('button', { name: '1 session to mark' }))
    await expect(await page.findByRole('heading', { name: 'Past sessions to mark' })).toBeVisible()
    await userEvent.click(page.getByRole('button', { name: /Kick-off/ }))
    const drawer = within(await page.findByRole('dialog'))
    await userEvent.click(await drawer.findByRole('button', { name: 'Attended' }))
    await toastShows('Marked as attended.')
    await expect(
      await drawer.findByText('Attended', { selector: '[data-slot=badge]' }),
    ).toBeVisible()
  },
}

/** Dragging a one-off session down an hour moves it at once. */
export const DragToMove: Story = {
  parameters: withState(shared, { view: 'day', date: '2026-12-02' }),
  play: async () => {
    const page = body()
    const block = await page.findByRole('button', { name: /Strategy session/ })
    const { left, top } = block.getBoundingClientRect()
    fireEvent.pointerDown(block, { button: 0, clientX: left + 5, clientY: top + 5, pointerId: 1 })
    fireEvent.pointerMove(block, { clientX: left + 5, clientY: top + 85, pointerId: 1 })
    fireEvent.pointerUp(block, { clientX: left + 5, clientY: top + 85, pointerId: 1 })
    await toastShows('Session saved.')
    await waitFor(() =>
      expect(page.getByRole('button', { name: /Strategy session/ })).toHaveTextContent('11:00'),
    )
  },
}

/** A session that has started keeps its time: dragging or Alt+arrows do nothing, and the block shows a lock. */
export const PastSessionLocked: Story = {
  play: async () => {
    const page = body()
    const block = await page.findByRole('button', { name: /Kick-off/ })
    await expect(block).toHaveAttribute('data-locked', 'true')
    await expect(block).toHaveClass('cursor-pointer')
    await expect(
      within(block).getByLabelText("This session has started; its time can't change."),
    ).toBeVisible()
    const { left, top } = block.getBoundingClientRect()
    fireEvent.pointerDown(block, { button: 0, clientX: left + 5, clientY: top + 5, pointerId: 1 })
    fireEvent.pointerMove(block, { clientX: left + 5, clientY: top + 85, pointerId: 1 })
    fireEvent.pointerUp(block, { clientX: left + 5, clientY: top + 85, pointerId: 1 })
    block.focus()
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    await expect(page.queryByText('Session saved.')).not.toBeInTheDocument()
    await expect(page.getByRole('button', { name: /Kick-off/ })).toHaveTextContent('14:00')
    // A session still ahead keeps its grip.
    await expect(page.getByRole('button', { name: /Strategy session/ })).toHaveClass('cursor-grab')
  },
}

/** Moving one session of a series asks which sessions take the change; "This session" moves only it. */
export const KeyboardMoveInSeries: Story = {
  parameters: withState(shared, { date: '2026-12-04' }),
  play: async () => {
    const page = body()
    const block = (await page.findAllByRole('button', { name: /^Coaching/ })).find((entry) =>
      entry.textContent?.includes('09:00'),
    )
    if (!block) throw new Error('No coaching session at 09:00')
    block.focus()
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    const dialog = within(await page.findByRole('dialog', { name: 'Change a recurring session' }))
    await expect(dialog.getByRole('radio', { name: /This and following/ })).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Apply' }))
    await toastShows('Session saved.')
  },
}

const moveSent: unknown[] = []
const coachingAt9 = async () => {
  const block = (await body().findAllByRole('button', { name: /^Coaching/ })).find((entry) =>
    entry.textContent?.includes('09:00'),
  )
  if (!block) throw new Error('No coaching session at 09:00')
  return block
}

/**
 * Moving a series session to another day sends its new wall clock and length with the scope; when the server
 * refuses, the toast says why in words and the session stays where it was.
 */
export const SeriesMoveRefused: Story = {
  parameters: pageParameters('/scheduling', { date: '2026-12-04' }, [
    team,
    http.patch('/api/v1/scheduling/occurrences/:id', async ({ request }) => {
      moveSent.push(await request.json())
      return HttpResponse.json(
        {
          error: {
            code: 'validation_failed',
            message: 'Check the highlighted fields.',
            details: { fields: { starts_local: 'This series cannot move by days.' } },
          },
        },
        { status: 422 },
      )
    }),
    ...schedulingHandlers(shared),
  ]),
  play: async () => {
    moveSent.length = 0
    const page = body()
    ;(await coachingAt9()).focus()
    await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}')
    const dialog = within(await page.findByRole('dialog', { name: 'Change a recurring session' }))
    await userEvent.click(dialog.getByRole('radio', { name: /This and following/ }))
    await userEvent.click(dialog.getByRole('button', { name: 'Apply' }))
    await toastShows('This series cannot move by days.')
    await expect(moveSent).toEqual([
      // Only the preview was asked: it is the one refused.
      { starts_local: '2026-12-03T09:00', duration_minutes: 60, scope: 'following', dry_run: true },
    ])
    await expect(page.queryByText(/highlighted fields/)).not.toBeInTheDocument()
    await waitFor(async () =>
      expect((await coachingAt9()).closest('[data-day-column]')).toHaveAttribute(
        'data-day-column',
        '2026-12-04',
      ),
    )
  },
}

const thursday = () =>
  document.querySelector<HTMLElement>('[data-day-column="2026-12-03"]') ?? document.body

/**
 * The owner's flow: a series session dragged to the day before and a quarter of an hour earlier, for all sessions.
 * The list asks about a day off; Apply moves the series, and the dragged block lands where it was dropped.
 */
export const DragSeriesAllSessions: Story = {
  parameters: pageParameters('/scheduling', { date: '2026-12-04' }, [
    team,
    http.patch('/api/v1/scheduling/occurrences/:id', async ({ request }) => {
      const sent = (await request.clone().json()) as { dry_run?: boolean }
      moveSent.push(sent)
      if (!sent.dry_run) return undefined
      return HttpResponse.json({
        data: {
          moving: 5,
          sample: [],
          items: [
            {
              occurrence_id: 'soc_later',
              starts_at: '2026-12-25T08:00:00Z',
              ends_at: '2026-12-25T09:00:00Z',
              moves_to: '2026-12-24T07:45:00Z',
              status: 'scheduled',
              reason: 'day_off',
              moves: false,
              day_off: 'Christmas Eve',
            },
          ],
        },
      })
    }),
    ...schedulingHandlers(shared),
  ]),
  play: async () => {
    moveSent.length = 0
    const page = body()
    const block = await coachingAt9()
    const column = document.querySelector('[data-day-column="2026-12-04"]')
    const width = column?.clientWidth ?? 0
    const { left, top } = block.getBoundingClientRect()
    fireEvent.pointerDown(block, { button: 0, clientX: left + 5, clientY: top + 5, pointerId: 1 })
    fireEvent.pointerMove(block, { clientX: left + 5 - width, clientY: top - 17, pointerId: 1 })
    // The block follows the pointer before it is let go.
    const dragged = await within(thursday()).findByRole('button', { name: /^Coaching/ })
    fireEvent.pointerUp(dragged, { clientX: left + 5 - width, clientY: top - 17, pointerId: 1 })
    const scope = within(await page.findByRole('dialog', { name: 'Change a recurring session' }))
    await userEvent.click(scope.getByRole('radio', { name: /All sessions/ }))
    await userEvent.click(scope.getByRole('button', { name: 'Apply' }))
    const dialog = within(
      await page.findByRole('dialog', { name: '1 session needs your decision' }),
    )
    await expect(
      dialog.getByText(
        'Moving the series from Friday 09:00 to Thursday 08:45. 5 sessions move without problems.',
      ),
    ).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Apply' }))
    await waitFor(() =>
      expect(document.querySelector('[data-sonner-toast]')).toHaveTextContent(/saved/i),
    )
    await expect(moveSent.at(-1)).toEqual({
      starts_local: '2026-12-03T08:45',
      duration_minutes: 60,
      scope: 'all',
      decisions: { soc_later: 'skip' },
    })
    await waitFor(async () => {
      const moved = (await body().findAllByRole('button', { name: /^Coaching/ })).find((entry) =>
        entry.textContent?.includes('08:45'),
      )
      await expect(moved?.closest('[data-day-column]')).toHaveAttribute(
        'data-day-column',
        '2026-12-03',
      )
    })
  },
}

/** The requests strip opens the requests: a late cancellation, and a move with the client's times. */
export const Requests: Story = {
  play: async () => {
    const page = body()
    await userEvent.click(await page.findByRole('button', { name: '2 requests waiting' }))
    const drawer = within(await page.findByRole('dialog', { name: 'Requests' }))
    await expect(drawer.getByText('Late')).toBeVisible()
    await expect(drawer.getByText('“Our team is at a trade fair that week.”')).toBeVisible()
    // The move: pick the client's second time and approve.
    await userEvent.click(drawer.getByRole('radio', { name: /10 Dec/ }))
    const approve = drawer.getAllByRole('button', { name: 'Approve' })[0]
    if (!approve) throw new Error('No approve button')
    await userEvent.click(approve)
    await toastShows('Request approved; the client is told.')
    await waitFor(() => expect(drawer.queryByText('New time wanted')).not.toBeInTheDocument())
  },
}

/** Proposing needs a time; declining asks for an optional reason for the client. */
export const RequestDecline: Story = {
  play: async () => {
    const page = body()
    await userEvent.click(await page.findByRole('button', { name: '2 requests waiting' }))
    const drawer = within(await page.findByRole('dialog', { name: 'Requests' }))
    await userEvent.click(drawer.getAllByRole('button', { name: 'Decline' })[0] ?? document.body)
    await userEvent.type(
      drawer.getByRole('textbox', { name: 'Reason (optional)' }),
      'Fully booked.',
    )
    await userEvent.click(drawer.getAllByRole('button', { name: 'Decline' })[0] ?? document.body)
    await toastShows('Request declined; the client is told.')
  },
}

/** A reader sees the calendar but no way to schedule, move or mark. */
export const ReadOnly: Story = {
  parameters: pageParameters('/scheduling', {}, [
    team,
    http.get('/api/v1/session', () =>
      HttpResponse.json({
        user: { id: 'usr_story', name: 'Anna Muster', email: 'anna@example.com', avatar_url: null },
        workspace: { id: 'wrk_story', name: 'Muster AG', timezone: 'Europe/Zurich' },
        role: 'member',
        scopes: ['read:scheduling', 'read:clients'],
        onboarded: true,
        csrf_token: 'storybook-only',
      }),
    ),
    ...schedulingHandlers(shared),
  ]),
  play: async () => {
    const page = body()
    await userEvent.click(await page.findByRole('button', { name: /Strategy session/ }))
    // A click shows the session's short card, as a calendar event's; its button opens the drawer.
    const peek = within(await page.findByRole('dialog', { name: 'Strategy session' }))
    await expect(peek.getByText(/\d\d:\d\d–\d\d:\d\d/)).toBeVisible()
    await userEvent.click(peek.getByRole('button', { name: 'Session details' }))
    const drawer = within(await page.findByRole('dialog'))
    await expect(await drawer.findByRole('heading', { name: 'Strategy session' })).toBeVisible()
    await expect(drawer.queryByRole('button', { name: 'Cancel session' })).not.toBeInTheDocument()
    await expect(drawer.queryByRole('button', { name: 'Edit session' })).not.toBeInTheDocument()
    await expect(page.queryByRole('button', { name: 'New session' })).not.toBeInTheDocument()
  },
}

/** A session that has not started cannot be marked yet; the reason is in the tooltip. Cancelling suggests late. */
export const StatusActionsBeforeStart: Story = {
  parameters: withState(
    sampleState({
      events: [event()],
      occurrences: [occurrence({ starts_at: '2026-12-02T10:00:00Z' })],
    }),
    { session: 'soc_1' },
  ),
  play: async () => {
    const page = body()
    const drawer = within(await page.findByRole('dialog'))
    const attended = await drawer.findByRole('button', { name: 'Attended' })
    await expect(attended).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(drawer.getByRole('button', { name: 'Cancel session' }))
    const dialog = await page.findByRole('dialog', { name: 'Cancel this session?' })
    const cancel = within(dialog)
    await expect(
      cancel.getByRole('textbox', { name: 'Cancellation reason (optional)' }),
    ).toBeVisible()
    await expect(dialog).toHaveAccessibleDescription(
      /The client will see the reason if you email them\./,
    )
    // Within 24 hours of the start: the policy calls it late.
    await expect(cancel.getByRole('radio', { name: 'Late' })).toBeChecked()
    await expect(cancel.getByText('A late cancellation counts as a used session.')).toBeVisible()
    await userEvent.click(cancel.getByRole('button', { name: 'Cancel session' }))
    await toastShows('Session cancelled.')
  },
}

/** Fatima's one running engagement: "Make it a session" picks it. */
const fatimaEngagements = http.get('/api/v1/engagements', () =>
  HttpResponse.json(
    listPage([
      engagement({ id: 'eng_fatima', number: 9, title: 'German lessons', status: 'active' }),
    ]),
  ),
)

/** A weekly lesson only in my calendar: Helvetly suggests the client, and the whole series becomes sessions. */
export const CalendarEventMakeSession: Story = {
  parameters: pageParameters('/scheduling', {}, [
    team,
    fatimaEngagements,
    ...schedulingHandlers(sampleState({ busy: [...sampleBusy(), fatimaBusy()] })),
  ]),
  play: async () => {
    const block = await body().findByRole('button', {
      name: 'DDC online Fatima from a connected calendar, 10:00–11:00',
    })
    await userEvent.click(block)
    const details = await popover()
    await expect(details.getByText('Looks like a session with Fatima Umer')).toBeVisible()
    await userEvent.click(details.getByRole('button', { name: 'Make it a session' }))
    const dialog = within(await body().findByRole('dialog', { name: 'Make this event a session' }))
    // Prefilled: the suggested client, its only active engagement and the whole series.
    await expect(dialog.getByRole('button', { name: 'Client' })).toHaveTextContent('Fatima Umer')
    await expect(await dialog.findByText('#9 German lessons')).toBeVisible()
    await expect(
      dialog.getByRole('button', { name: 'The whole series (12 events)' }),
    ).toHaveAttribute('aria-pressed', 'true')
    await expect(await dialog.findByText('Every week on Thu at 10:00 · 12 events')).toBeVisible()
    await expect(dialog.getByText('No email goes to the client.')).toBeVisible()
    await userEvent.click(dialog.getByRole('button', { name: 'Connect' }))
    await toastShows('12 sessions added from your calendar')
    // Adopted: its busy block leaves the calendar.
    await waitFor(() =>
      expect(
        body().queryByRole('button', { name: /^DDC online Fatima from a connected calendar/ }),
      ).not.toBeInTheDocument(),
    )
  },
}

/** An event Helvetly matched to nobody: no hint, the client is chosen in the dialog. */
export const CalendarEventMakeSessionUnmatched: Story = {
  play: async () => {
    await userEvent.click(
      await body().findByRole('button', {
        name: 'DDC online Clark from a connected calendar, 13:00–14:30',
      }),
    )
    const details = await popover()
    await expect(details.queryByText(/Looks like a session/)).not.toBeInTheDocument()
    await userEvent.click(details.getByRole('button', { name: 'Make it a session' }))
    const dialog = within(await body().findByRole('dialog', { name: 'Make this event a session' }))
    await expect(dialog.getByRole('button', { name: 'Client' })).toHaveTextContent(
      'Choose a client',
    )
    // A single event: no series choice, and nothing to connect without a client.
    await expect(dialog.queryByRole('button', { name: 'Only this event' })).not.toBeInTheDocument()
    await expect(dialog.getByRole('button', { name: 'Connect' })).toBeDisabled()
  },
}

const laterSession = occurrence({
  id: 'soc_later',
  title: 'Detached session',
  starts_at: instantOf('2026-12-16', 10 * 60, 'Europe/Zurich').toISOString(),
  ends_at: instantOf('2026-12-16', 11 * 60, 'Europe/Zurich').toISOString(),
})

/** A link from a calendar event (`?occurrence=`, calsync) opens that session's drawer on its own week. */
export const OpensLinkedSessionOnItsWeek: Story = {
  parameters: withState(
    sampleState({ occurrences: [...sampleState().occurrences, laterSession] }),
    { occurrence: 'soc_later' },
  ),
  play: async () => {
    const page = body()
    await expect(await page.findByRole('dialog', { name: /Detached session/ })).toBeVisible()
    await waitFor(() =>
      expect(document.querySelector('[data-day-heading="2026-12-16"]')).not.toBeNull(),
    )
    await expect(page.queryByRole('button', { name: /Strategy session/ })).not.toBeInTheDocument()
  },
}
