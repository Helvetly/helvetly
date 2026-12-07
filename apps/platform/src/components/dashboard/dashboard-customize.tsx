'use client'
import { Button } from '@helvetly/ui/components/button'
import { Checkbox } from '@helvetly/ui/components/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@helvetly/ui/components/dropdown-menu'
import { Popover, PopoverContent, PopoverTrigger } from '@helvetly/ui/components/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { ArrowDown, ArrowUp, RotateCcw, SlidersHorizontal } from 'lucide-react'
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentType,
  type KeyboardEvent,
  type PointerEvent,
} from 'react'

import { EngagementsCard } from '@/components/engagements/engagements-card'
import { TodayCard } from '@/components/scheduling/today-card'
import { translate } from '@/lib/i18n'
import { useCan, type Need } from '@/lib/permissions'

import { ActiveClientsCard } from './active-clients-card'
import { NeedsAttention } from './attention-card'
import { CashFlowCard, YearOverYearCard } from './cash-flow-card'
import { CardDragContext, type ResizeEdge } from './dashboard-card'
import {
  moveDashboardCard,
  packDashboardRows,
  passesMiddle,
  resizeDashboardCard,
  snapCardWidth,
  CARD_WIDTHS,
  DASHBOARD_COLUMNS,
  OPTIONAL_KPIS,
  dropBeside,
  type CardWidth,
  type DashboardLayout,
  type OptionalKpi,
} from './dashboard-layout'
import { SpendingCard } from './spending-card'

export type DashboardCardEntry = {
  id: string
  label: string
  Component: ComponentType<{ className?: string }>
  /** Its width until the person chooses another: charts two thirds of a row, lists a third. */
  width: CardWidth
  /** The narrowest it may be made, by its edges, Customize or a drop beside another card. */
  minWidth: CardWidth
  /** Shown to anyone with one of these permissions. */
  requiresAny: readonly Need[]
  /** Hidden until the person shows it under Customize. */
  hiddenByDefault?: boolean
}

const CHART: CardWidth = 8
const LIST: CardWidth = 4
/** A chart's title row, tabs, legend and a year of bars crowd a third; five twelfths still hold them, a list a third. */
const CHART_MIN: CardWidth = 5
const LIST_MIN: CardWidth = 4
/**
 * Where three cards fit in a row (the `@4xl` container, 56rem): a third is then at least 18rem, a list's room. From
 * 36rem (`@xl`) two fit, each card a half or the full row; below, one column. Edges resize only where three fit.
 */
const WIDE_REM = 56
// Whole class names, so Tailwind sees each span.
const SPANS: Record<number, string> = {
  6: '@xl/dashboard:col-span-6',
  7: '@xl/dashboard:col-span-7',
  8: '@xl/dashboard:col-span-8',
  9: '@xl/dashboard:col-span-9',
  10: '@xl/dashboard:col-span-10',
  11: '@xl/dashboard:col-span-11',
  12: '@xl/dashboard:col-span-12',
}
const WIDE_SPANS: Record<number, string> = {
  4: '@4xl/dashboard:col-span-4',
  5: '@4xl/dashboard:col-span-5',
  6: '@4xl/dashboard:col-span-6',
  7: '@4xl/dashboard:col-span-7',
  8: '@4xl/dashboard:col-span-8',
  9: '@4xl/dashboard:col-span-9',
  10: '@4xl/dashboard:col-span-10',
  11: '@4xl/dashboard:col-span-11',
  12: '@4xl/dashboard:col-span-12',
}
const WIDTH_NAMES: Partial<Record<CardWidth, Parameters<typeof translate>[0]>> = {
  4: 'dashboardWidthThird',
  6: 'dashboardWidthHalf',
  8: 'dashboardWidthTwoThirds',
  12: 'dashboardWidthFull',
}
/** A width by name where it has one, else as columns ("7 of 12 columns"). */
const widthName = (width: CardWidth) => {
  const name = WIDTH_NAMES[width]
  return name ? translate(name) : translate('dashboardWidthColumns', { count: width })
}
const KPI_NAMES: Record<OptionalKpi, () => string> = {
  invoiced: () => translate('invoicedFigure'),
  collected: () => translate('collectedThisYear'),
}
const widthOf = (card: DashboardCardEntry, widths: DashboardLayout['widths']) =>
  widths[card.id] ?? card.width
/** The widths chosen, without those back at their card's default, so an unchanged layout reads as the default. */
const chosen = (widths: DashboardLayout['widths']) =>
  Object.fromEntries(
    Object.entries(widths).filter(
      ([id, width]) => DASHBOARD_CARDS.find((card) => card.id === id)?.width !== width,
    ),
  )

/** Every card below the key figures, in its default order. A new card joins saved layouts at its place here. */
export const DASHBOARD_CARDS: readonly DashboardCardEntry[] = [
  {
    id: 'cash-flow',
    label: translate('cashFlow'),
    Component: CashFlowCard,
    width: CHART,
    minWidth: CHART_MIN,
    requiresAny: ['read:invoices', 'read:expenses'],
  },
  {
    id: 'attention',
    label: translate('needsAttention'),
    Component: NeedsAttention,
    width: LIST,
    minWidth: LIST_MIN,
    requiresAny: ['read:invoices', 'read:periods', 'read:vat-return'],
  },
  {
    id: 'year-over-year',
    label: translate('yearOverYear'),
    Component: YearOverYearCard,
    width: CHART,
    minWidth: CHART_MIN,
    requiresAny: ['read:invoices', 'read:expenses'],
  },
  {
    id: 'spending',
    label: translate('spendingByCategory'),
    Component: SpendingCard,
    width: LIST,
    minWidth: LIST_MIN,
    requiresAny: ['read:expenses'],
  },
  {
    id: 'today',
    label: translate('schedToday'),
    Component: TodayCard,
    width: LIST,
    minWidth: LIST_MIN,
    requiresAny: ['read:scheduling'],
  },
  {
    id: 'engagements',
    label: translate('engagements'),
    Component: EngagementsCard,
    width: LIST,
    minWidth: LIST_MIN,
    requiresAny: ['read:engagements'],
  },
  {
    id: 'active-clients',
    label: translate('activeClients'),
    Component: ActiveClientsCard,
    width: CHART,
    minWidth: CHART_MIN,
    requiresAny: ['read:engagements'],
    hiddenByDefault: true,
  },
]
export const DEFAULT_CARD_ORDER = DASHBOARD_CARDS.map(({ id }) => id)
export const DEFAULT_HIDDEN = DASHBOARD_CARDS.filter((card) => card.hiddenByDefault).map(
  ({ id }) => id,
)
export const MIN_WIDTHS = Object.fromEntries(
  DASHBOARD_CARDS.map((card) => [card.id, card.minWidth]),
)

const CARD = '[data-dashboard-card]'
const idOf = (element: Element | null | undefined) =>
  element?.closest<HTMLElement>(CARD)?.dataset.dashboardCard
const reducedMotion = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches

const pack = (laidOut: { id: string; width: CardWidth }[]) =>
  new Map(
    packDashboardRows(laidOut)
      .flat()
      .map(({ id, span }) => [id, span]),
  )

/** A card being resized by an edge: the widths its row would take, previewed until the pointer lets go. */
type Sizing = { id: string; edge: ResizeEdge; widths: DashboardLayout['widths'] }

/** A card being moved: by pointer it follows as a ghost, by keyboard it moves place by place. */
type Lift = {
  id: string
  order: string[]
  widths: DashboardLayout['widths']
  by: 'pointer' | 'keyboard'
}

/** A see-through copy of the card that follows the pointer while the card's place shows where it drops. */
function makeGhost(card: HTMLElement) {
  const rect = card.getBoundingClientRect()
  const ghost = card.cloneNode(true)
  if (!(ghost instanceof HTMLElement)) throw new Error('Dashboard card did not clone as an element')
  for (const element of [ghost, ...ghost.querySelectorAll('[id]')]) element.removeAttribute('id')
  ghost.removeAttribute('data-dashboard-card')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  Object.assign(ghost.style, {
    position: 'fixed',
    left: `${rect.left}px`,
    top: `${rect.top}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
    margin: '0',
    zIndex: '60',
    pointerEvents: 'none',
    opacity: '0.85',
    cursor: 'grabbing',
    outline: '1px solid color-mix(in oklab, var(--ring) 45%, transparent)',
  })
  document.body.append(ghost)
  return ghost
}

/**
 * The cards in the person's order, each draggable by its grip: a ghost follows the pointer, the card's
 * place (a dashed outline of its size) moves to where it will drop and the other cards slide to make
 * room. By keyboard, Space picks the card up, the arrows move it, Space drops and Escape cancels; the
 * arrows alone move it one place at once. Every step is announced for screen readers.
 */
export function DashboardGrid({
  cards,
  layout,
  onChange,
}: {
  /** The visible cards, in order. */
  cards: readonly DashboardCardEntry[]
  layout: DashboardLayout
  onChange: (layout: DashboardLayout) => void
}) {
  const [lift, setLiftState] = useState<Lift | null>(null)
  const [sizing, setSizing] = useState<Sizing | null>(null)
  const [announcement, setAnnouncement] = useState('')
  // Cards with nothing to show (Today on a quiet day) render nothing and take no place in a row.
  const [blank, setBlank] = useState<string[]>([])
  const grid = useRef<HTMLDivElement>(null)
  const order = lift?.order ?? layout.order
  const widths = lift?.widths ?? sizing?.widths ?? layout.widths
  const sized = (ids: readonly string[], chosenWidths: DashboardLayout['widths']) =>
    cards
      .filter((card) => !blank.includes(card.id))
      .toSorted((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id))
      .map((card) => ({ id: card.id, width: widthOf(card, chosenWidths), min: card.minWidth }))
  const wideSpans = pack(sized(order, widths))
  // Two to a row: a third or a half takes half the row, wider cards all of it.
  const spans = pack(
    sized(order, widths).map((card) => ({ ...card, width: card.width <= 6 ? 6 : 12 })),
  )
  // Window listeners read the latest values, not the render they were added in.
  const latest = useRef({ lift, layout, onChange })
  useLayoutEffect(() => {
    latest.current = { lift, layout, onChange }
  })
  // Where each card was on screen before a change, so the change can slide them instead of jumping.
  const before = useRef<Map<string, DOMRect> | null>(null)
  const elements = () => [
    ...(grid.current?.querySelectorAll<HTMLElement>(`:scope > ${CARD}`) ?? []),
  ]
  const setLift = (next: Lift | null) => {
    before.current = new Map(
      elements().map((element) => [idOf(element) ?? '', element.getBoundingClientRect()]),
    )
    latest.current.lift = next
    setLiftState(next)
  }
  // A card with nothing to show (Today on a quiet day) renders nothing: only drawn cards count as places.
  const places = (ids: readonly string[]) => {
    const drawn = new Set(elements().map(idOf))
    return ids.filter((id) => drawn.has(id))
  }
  const say = (
    key:
      | 'dashboardCardMoved'
      | 'dashboardCardPickedUp'
      | 'dashboardCardDropped'
      | 'dashboardCardMoveCancelled',
    card: DashboardCardEntry,
    ids: readonly string[],
  ) => {
    const shown = places(ids)
    setAnnouncement(
      translate(key, {
        name: card.label,
        position: shown.indexOf(card.id) + 1,
        total: shown.length,
      }),
    )
  }
  const commit = (next: string[], nextWidths = latest.current.layout.widths) => {
    const { layout: current, onChange: change } = latest.current
    if (
      next.some((id, i) => id !== current.order[i]) ||
      JSON.stringify(nextWidths) !== JSON.stringify(current.widths)
    )
      change({ ...current, order: next, widths: nextWidths })
  }

  useLayoutEffect(() => {
    // A card shows or hides itself once its data arrives; watch which are drawn.
    const check = () => {
      const drawn = new Set(
        [...(grid.current?.querySelectorAll(`:scope > ${CARD}`) ?? [])].map(idOf),
      )
      const missing = cards.filter((card) => !drawn.has(card.id)).map((card) => card.id)
      setBlank((current) => (current.join() === missing.join() ? current : missing))
    }
    const frame = requestAnimationFrame(check)
    const observer = new MutationObserver(check)
    if (grid.current) observer.observe(grid.current, { childList: true })
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
    }
  }, [cards, grid])

  useLayoutEffect(() => {
    const rects = before.current
    before.current = null
    if (!rects || reducedMotion()) return
    for (const element of elements()) {
      const from = rects.get(idOf(element) ?? '')
      if (!from) continue
      element.style.transition = ''
      element.style.transform = ''
      const to = element.getBoundingClientRect()
      const dx = from.left - to.left
      const dy = from.top - to.top
      if (!dx && !dy) continue
      element.style.transform = `translate(${dx}px, ${dy}px)`
      // Reading the box applies the offset before the transition takes it away.
      element.getBoundingClientRect()
      element.style.transition = 'transform 180ms cubic-bezier(0.2, 0, 0, 1)'
      element.style.transform = ''
      element.addEventListener('transitionend', () => (element.style.transition = ''), {
        once: true,
      })
    }
  })

  const pointerDrag = (card: DashboardCardEntry, down: PointerEvent<HTMLButtonElement>) => {
    if (!down.isPrimary || down.button !== 0) return
    down.preventDefault()
    const section = down.currentTarget.closest<HTMLElement>(CARD)
    if (!section) return
    const start = { x: down.clientX, y: down.clientY }
    const from = latest.current.layout
    // Where three fit, a card dropped beside another joins its row; narrower, it only changes places.
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize)
    const wide = (grid.current?.offsetWidth ?? 0) >= WIDE_REM * rem
    const laidOut = sized(from.order, from.widths)
    let ghost: HTMLElement | null = null
    const move = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== down.pointerId) return
      const dx = event.clientX - start.x
      const dy = event.clientY - start.y
      if (!ghost) {
        // A press without a move is no drag: the grip keeps its tooltip and focus.
        if (Math.hypot(dx, dy) < 4) return
        ghost = makeGhost(section)
        document.documentElement.style.cursor = 'grabbing'
        setLift({ id: card.id, order: from.order, widths: from.widths, by: 'pointer' })
      }
      ghost.style.transform = `translate(${dx}px, ${dy}px)`
      const current = latest.current.lift
      const target = idOf(document.elementFromPoint(event.clientX, event.clientY))
      if (!current || !target || target === card.id) return
      const own = grid.current?.querySelector(`:scope > [data-dashboard-card="${card.id}"]`)
      const over = grid.current?.querySelector(`:scope > [data-dashboard-card="${target}"]`)
      if (!own || !over) return
      const ownRect = own.getBoundingClientRect()
      const overRect = over.getBoundingClientRect()
      if (wide) {
        const after = event.clientX > overRect.left + overRect.width / 2
        const dropped = dropBeside(laidOut, card.id, target, after)
        if (!dropped) return
        const sequence = dropped.map(({ id }) => id).values()
        const shown = new Set(laidOut.map(({ id }) => id))
        const next = {
          ...current,
          // Hidden cards keep their places in the order.
          order: from.order.map((id) => (shown.has(id) ? (sequence.next().value ?? id) : id)),
          widths: chosen({
            ...from.widths,
            ...Object.fromEntries(dropped.map(({ id, width }) => [id, width])),
          }),
        }
        if (JSON.stringify(next) !== JSON.stringify(current)) setLift(next)
        return
      }
      const forward = current.order.indexOf(target) > current.order.indexOf(card.id)
      const sameRow = Math.abs(overRect.top - ownRect.top) < overRect.height / 2
      if (!passesMiddle(overRect, { x: event.clientX, y: event.clientY }, forward, sameRow)) return
      setLift({ ...current, order: moveDashboardCard(current.order, card.id, target) })
    }
    const finish = (drop: boolean) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', escape, true)
      if (!ghost) return
      ghost.remove()
      document.documentElement.style.cursor = ''
      const lifted = latest.current.lift
      const dropped = lifted?.order ?? latest.current.layout.order
      if (drop) {
        // The cards are already where they drop: no slide.
        latest.current.lift = null
        setLiftState(null)
        commit(dropped, lifted?.widths)
        say('dashboardCardDropped', card, dropped)
      } else {
        setLift(null)
        say('dashboardCardMoveCancelled', card, latest.current.layout.order)
      }
    }
    const up = (event: globalThis.PointerEvent) =>
      event.pointerId === down.pointerId && finish(true)
    const cancel = (event: globalThis.PointerEvent) =>
      event.pointerId === down.pointerId && finish(false)
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      finish(false)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', escape, true)
  }

  /** The layout's widths with `card` at `width`, its row's cards giving or taking the difference. */
  const resized = (card: DashboardCardEntry, width: CardWidth) => {
    const from = latest.current.layout
    return chosen({
      ...from.widths,
      ...Object.fromEntries(
        resizeDashboardCard(sized(from.order, from.widths), card.id, width).map((entry) => [
          entry.id,
          entry.width,
        ]),
      ),
    })
  }
  const sayWidth = (card: DashboardCardEntry, width: CardWidth) =>
    setAnnouncement(`${translate('dashboardCardWidth', { name: card.label })}: ${widthName(width)}`)

  /**
   * Dragging an edge: the width follows the pointer in the row's own grid columns, snapped to a whole column and
   * never below the card's minimum; the row previews it, release saves, Escape cancels.
   */
  const pointerResize = (
    card: DashboardCardEntry,
    edge: ResizeEdge,
    down: PointerEvent<HTMLInputElement>,
  ) => {
    const section = down.currentTarget.closest<HTMLElement>(CARD)
    if (!down.isPrimary || down.button !== 0 || !section || !grid.current) return
    down.preventDefault()
    down.currentTarget.focus()
    const gap = parseFloat(getComputedStyle(grid.current).columnGap) || 0
    const column = (grid.current.offsetWidth + gap) / DASHBOARD_COLUMNS
    // Where the edge starts: the columns the card spans on screen, which a row with room stretches past its width.
    const span = (section.offsetWidth + gap) / column
    const current = widthOf(card, latest.current.layout.widths)
    const start = snapCardWidth(span, card.minWidth, current)
    let width = current
    const move = (event: globalThis.PointerEvent) => {
      if (event.pointerId !== down.pointerId) return
      const dx = (event.clientX - down.clientX) * (edge === 'left' ? -1 : 1)
      const snapped = snapCardWidth(span + dx / column, card.minWidth, current)
      const next = snapped === start ? current : snapped
      if (next === width) return
      width = next
      setSizing({ id: card.id, edge, widths: resized(card, width) })
    }
    const finish = (save: boolean) => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('keydown', escape, true)
      document.documentElement.style.cursor = ''
      setSizing(null)
      if (!save || width === current) return
      commit(latest.current.layout.order, resized(card, width))
      sayWidth(card, width)
    }
    const up = (event: globalThis.PointerEvent) =>
      event.pointerId === down.pointerId && finish(true)
    const cancel = (event: globalThis.PointerEvent) =>
      event.pointerId === down.pointerId && finish(false)
    const escape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      finish(false)
    }
    document.documentElement.style.cursor = 'col-resize'
    setSizing({ id: card.id, edge, widths: latest.current.layout.widths })
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('keydown', escape, true)
  }

  /** A width chosen by keyboard: saved at once. */
  const stepTo = (card: DashboardCardEntry, width: CardWidth) => {
    if (width === widthOf(card, layout.widths) || width < card.minWidth) return
    commit(layout.order, resized(card, width))
    sayWidth(card, width)
  }

  const keyboardMove = (card: DashboardCardEntry, event: KeyboardEvent<HTMLButtonElement>) => {
    const lifted = lift?.by === 'keyboard' && lift.id === card.id ? lift : null
    const handle = event.currentTarget
    if (event.key === ' ' || event.key === 'Enter') {
      event.preventDefault()
      if (lifted) {
        setLift(null)
        commit(lifted.order)
        say('dashboardCardDropped', card, lifted.order)
        // The card's grip moves in the page with the drop; keep the keyboard on it.
        requestAnimationFrame(() => handle.focus())
      } else {
        setLift({ id: card.id, order: layout.order, widths: layout.widths, by: 'keyboard' })
        say('dashboardCardPickedUp', card, layout.order)
      }
      return
    }
    if (event.key === 'Escape' && lifted) {
      event.preventDefault()
      event.stopPropagation()
      setLift(null)
      say('dashboardCardMoveCancelled', card, layout.order)
      return
    }
    const step = { ArrowUp: -1, ArrowLeft: -1, ArrowDown: 1, ArrowRight: 1 }[event.key]
    if (!step) return
    event.preventDefault()
    const from = lifted?.order ?? layout.order
    const shown = places(from)
    const target = shown[shown.indexOf(card.id) + step]
    if (!target) return
    const next = moveDashboardCard(from, card.id, target)
    if (lifted) {
      setLift({ ...lifted, order: next })
    } else {
      setLift(null)
      commit(next)
      requestAnimationFrame(() => handle.focus())
    }
    say('dashboardCardMoved', card, next)
  }

  return (
    // One column on a narrow page; from 36rem twelve, in rows of one height (a chart card's) packed by `packDashboardRows`:
    // up to two cards a row, from 56rem up to three, at the widths the person chose.
    <div className="@container/dashboard">
      <div
        ref={grid}
        className="grid grid-cols-1 gap-4 @xl/dashboard:auto-rows-[24.75rem] @xl/dashboard:grid-cols-12"
      >
        {cards.map((card) => (
          <CardDragContext
            key={card.id}
            value={{
              id: card.id,
              label: card.label,
              lifted: lift?.id === card.id ? lift.by : undefined,
              // The cards stay in the page in their saved order while a move previews; `order` places them.
              order: lift ? order.indexOf(card.id) : undefined,
              handle: {
                onPointerDown: (event) => pointerDrag(card, event),
                onKeyDown: (event) => keyboardMove(card, event),
                onBlur: () => {
                  if (lift?.by !== 'keyboard' || lift.id !== card.id) return
                  setLift(null)
                  say('dashboardCardMoveCancelled', card, layout.order)
                },
              },
              resize: {
                width: widthOf(card, widths),
                min: card.minWidth,
                widthName: widthName(widthOf(card, widths)),
                active: sizing?.id === card.id ? sizing.edge : undefined,
                onPointerDown: (edge, event) => pointerResize(card, edge, event),
                onStep: (width) => stepTo(card, width),
              },
            }}
          >
            <card.Component
              className={`min-w-0 ${SPANS[spans.get(card.id) ?? 12]} ${WIDE_SPANS[wideSpans.get(card.id) ?? 12]}`}
            />
          </CardDragContext>
        ))}
        <p id="dashboard-move-hint" className="sr-only">
          {translate('dashboardMoveHint')}
        </p>
        <output className="sr-only">{announcement}</output>
      </div>
    </div>
  )
}

/** "Customize": which cards show and their order, by drag or arrows; reset brings the default back. */
export function DashboardCustomize({
  cards,
  layout,
  onChange,
}: {
  /** Every card this person may see, visible or not, in order. */
  cards: readonly DashboardCardEntry[]
  layout: DashboardLayout
  onChange: (layout: DashboardLayout | null) => void
}) {
  const id = useId()
  const [announcement, setAnnouncement] = useState('')
  // The optional key figures are invoice figures.
  const canReadInvoices = useCan('read:invoices')
  const changed =
    layout.kpis.length > 0 ||
    layout.hidden.length !== DEFAULT_HIDDEN.length ||
    layout.hidden.some((card) => !DEFAULT_HIDDEN.includes(card)) ||
    layout.order.some((card, i) => card !== DEFAULT_CARD_ORDER[i]) ||
    Object.keys(layout.widths).length > 0
  const move = (card: DashboardCardEntry, target: string | undefined) => {
    if (!target) return
    onChange({ ...layout, order: moveDashboardCard(layout.order, card.id, target) })
    setAnnouncement(
      translate('dashboardCardMoved', {
        name: card.label,
        position: cards.findIndex((entry) => entry.id === target) + 1,
        total: cards.length,
      }),
    )
  }

  return (
    <Popover>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button variant="outline" className="font-normal">
              <SlidersHorizontal aria-hidden className="stroke-[1.5] text-muted-foreground" />
              <span className="@max-[40rem]:sr-only">{translate('customize')}</span>
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{translate('dashboardCustomizeTip')}</TooltipContent>
      </Tooltip>
      <PopoverContent align="end" aria-label={translate('customize')} className="w-80 gap-2 p-2">
        {canReadInvoices && (
          <>
            <div className="grid gap-0.5 px-2 pt-1">
              <p className="text-body-sm font-medium">{translate('keyFigures')}</p>
              <p className="text-xs text-muted-foreground">
                {translate('dashboardOptionalFigures')}
              </p>
            </div>
            <ul className="grid border-b pb-2">
              {OPTIONAL_KPIS.map((kpi) => {
                const checkboxId = `${id}-kpi-${kpi}`
                const shown = layout.kpis.includes(kpi)
                return (
                  <li
                    key={kpi}
                    className="flex min-h-9 items-center gap-2.5 rounded-lg px-2 transition-colors hover:bg-muted/60"
                  >
                    <Checkbox
                      id={checkboxId}
                      checked={shown}
                      onCheckedChange={(checked) =>
                        onChange({
                          ...layout,
                          kpis:
                            checked === true
                              ? OPTIONAL_KPIS.filter((on) => on === kpi || layout.kpis.includes(on))
                              : layout.kpis.filter((on) => on !== kpi),
                        })
                      }
                    />
                    <label
                      htmlFor={checkboxId}
                      className="min-w-0 flex-1 cursor-pointer truncate py-1.5 text-body-sm data-[shown=false]:text-muted-foreground"
                      data-shown={shown}
                    >
                      {KPI_NAMES[kpi]()}
                    </label>
                  </li>
                )
              })}
            </ul>
          </>
        )}
        <div className="grid gap-0.5 px-2 pt-1">
          <p className="text-body-sm font-medium">{translate('dashboardCards')}</p>
          <p className="text-xs text-muted-foreground">{translate('dashboardReorderCards')}</p>
        </div>
        <ol className="grid">
          {cards.map((card, index) => {
            const checkboxId = `${id}-${card.id}`
            const shown = !layout.hidden.includes(card.id)
            return (
              <li
                key={card.id}
                className="flex min-h-9 items-center gap-2.5 rounded-lg px-2 transition-colors hover:bg-muted/60"
              >
                <Checkbox
                  id={checkboxId}
                  checked={shown}
                  onCheckedChange={(checked) =>
                    onChange({
                      ...layout,
                      hidden:
                        checked === true
                          ? layout.hidden.filter((hidden) => hidden !== card.id)
                          : [...layout.hidden, card.id],
                    })
                  }
                />
                <label
                  htmlFor={checkboxId}
                  className="min-w-0 flex-1 cursor-pointer truncate py-1.5 text-body-sm data-[shown=false]:text-muted-foreground"
                  data-shown={shown}
                >
                  {card.label}
                </label>
                <WidthMenu card={card} layout={layout} onChange={onChange} />
                {(
                  [
                    [-1, ArrowUp, 'dashboardMoveCardUp'],
                    [1, ArrowDown, 'dashboardMoveCardDown'],
                  ] as const
                ).map(([offset, Icon, label]) => {
                  const target = cards[index + offset]?.id
                  const name = translate(label, { name: card.label })
                  return (
                    <Tooltip key={label}>
                      <TooltipTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-xs"
                          aria-label={name}
                          aria-disabled={target === undefined}
                          className="text-muted-foreground aria-disabled:pointer-events-none aria-disabled:opacity-30"
                          onClick={() => move(card, target)}
                        >
                          <Icon aria-hidden className="stroke-[1.5]" />
                        </Button>
                      </TooltipTrigger>
                      <TooltipContent>{name}</TooltipContent>
                    </Tooltip>
                  )
                })}
              </li>
            )
          })}
        </ol>
        <output className="sr-only">{announcement}</output>
        <div className="border-t px-1 pt-2">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!changed}
            className="font-normal text-muted-foreground"
            onClick={() => {
              onChange(null)
              setAnnouncement(translate('dashboardLayoutReset'))
            }}
          >
            <RotateCcw aria-hidden className="stroke-[1.5]" />
            {translate('dashboardResetLayout')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** A card's width as a bar filling its share of a row. */
function WidthIcon({ width }: { width: CardWidth }) {
  return (
    <svg aria-hidden viewBox="0 0 16 16" fill="none" className="size-4">
      <rect
        x="1.5"
        y="4.5"
        width="13"
        height="7"
        rx="1.5"
        stroke="currentColor"
        strokeOpacity={0.5}
      />
      <rect x="3" y="6" width={(10 * width) / 12} height="4" rx="0.5" fill="currentColor" />
    </svg>
  )
}

/** Chooses how much of a row a card takes; its row's cards still stretch to fill any room left. */
function WidthMenu({
  card,
  layout,
  onChange,
}: {
  card: DashboardCardEntry
  layout: DashboardLayout
  onChange: (layout: DashboardLayout) => void
}) {
  const width = widthOf(card, layout.widths)
  const name = translate('dashboardCardWidth', { name: card.label })
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label={`${name}: ${widthName(width)}`}
              className="text-muted-foreground"
            >
              <WidthIcon width={width} />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{name}</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" aria-label={name}>
        <DropdownMenuRadioGroup
          value={String(width)}
          onValueChange={(value) => {
            const next = Number(value)
            if (next !== width)
              onChange({ ...layout, widths: chosen({ ...layout.widths, [card.id]: next }) })
          }}
        >
          {[...new Set([...CARD_WIDTHS, width])]
            .toSorted((a, b) => a - b)
            .map((option) => (
              <DropdownMenuRadioItem
                key={option}
                value={String(option)}
                disabled={option < card.minWidth}
              >
                <WidthIcon width={option} />
                {widthName(option)}
              </DropdownMenuRadioItem>
            ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
