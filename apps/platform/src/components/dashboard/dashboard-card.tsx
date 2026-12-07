'use client'
import { Button } from '@helvetly/ui/components/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { cn } from '@helvetly/ui/lib/utils'
import { ArrowRight, GripVertical, type LucideIcon } from 'lucide-react'
import Link from 'next/link'
import { createContext, use, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'

import { HelpTip } from '@/components/settings/help-tip'
import { translate } from '@/lib/i18n'

import { DASHBOARD_COLUMNS, type CardWidth } from './dashboard-layout'

/** The soft colour of a figure: its icon tile and its small chart. */
export const TONES = {
  brand: { tile: 'bg-brand-surface text-brand', chart: 'text-brand-solid' },
  success: { tile: 'bg-success-surface text-success', chart: 'text-success-solid' },
  warning: { tile: 'bg-warning-surface text-warning', chart: 'text-warning-solid' },
  violet: { tile: 'bg-violet-surface text-violet', chart: 'text-violet-solid' },
  info: { tile: 'bg-info-surface text-info', chart: 'text-info-solid' },
}
export type Tone = keyof typeof TONES

/** A tinted icon tile, the same in every dashboard card. */
export function ToneTile({ icon: Icon, tone }: { icon: LucideIcon; tone: Tone }) {
  return (
    <span
      aria-hidden
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-lg',
        TONES[tone].tile,
      )}
    >
      <Icon className="size-[18px] stroke-[1.75]" />
    </span>
  )
}

/**
 * Every dashboard chart's plot: one height, whatever its period, measure or legend. In the dashboard's grid of
 * fixed-height rows it takes what its card has left instead, so a narrow card whose title row or legend wraps
 * still fits.
 */
export const CHART_PLOT = 'h-60 @xl/dashboard:h-auto @xl/dashboard:min-h-0 @xl/dashboard:flex-1'
/**
 * A chart's headline: its figure on one line, its legend on the next. At least this tall, so a tab or
 * series that changes the words never moves the plot; a narrow card's legend may wrap onto a third line.
 */
export const CHART_SUMMARY = 'min-h-16'
/** The summary, its gap and the plot: what a loading, failed or empty chart fills instead. */
export const CHART_BODY = 'h-80 @xl/dashboard:h-auto @xl/dashboard:min-h-0 @xl/dashboard:flex-1'
/** The dashboard's series colours (`--series-*`), in their colour-blind-safe order. */
export const SERIES = [
  'var(--series-1)',
  'var(--series-2)',
  'var(--series-3)',
  'var(--series-4)',
  'var(--series-5)',
] as const

/** What the customizable dashboard gives a card it lays out: its drag handle and drag state. */
export type CardDrag = {
  /** The card's registry id. */
  id: string
  label: string
  /** Being moved: its place shows where it will drop. */
  lifted?: 'pointer' | 'keyboard'
  /** Its place while a move previews. */
  order?: number
  handle: {
    onPointerDown: (event: PointerEvent<HTMLButtonElement>) => void
    onKeyDown: (event: KeyboardEvent<HTMLButtonElement>) => void
    onBlur: () => void
  }
  /** Its edges' resize handles: the width chosen, its minimum and its name, and which edge is being dragged. */
  resize: {
    width: CardWidth
    min: CardWidth
    widthName: string
    active?: ResizeEdge
    onPointerDown: (edge: ResizeEdge, event: PointerEvent<HTMLInputElement>) => void
    /** A width chosen by keyboard, saved at once. */
    onStep: (width: CardWidth) => void
  }
}
export type ResizeEdge = 'left' | 'right'
export const CardDragContext = createContext<CardDrag | null>(null)

/** A grip in the card's left gutter: shown on hover or focus, so it never moves the title row. */
function DragHandle({ drag }: { drag: CardDrag }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={translate('dashboardMoveCard', { name: drag.label })}
          aria-describedby="dashboard-move-hint"
          className="absolute top-3 left-0 flex h-9 w-4 cursor-grab touch-none items-center justify-center rounded-sm text-muted-foreground opacity-0 transition-opacity select-none group-hover/card:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none active:cursor-grabbing [@media(hover:none)]:opacity-60"
          {...drag.handle}
        >
          <GripVertical aria-hidden className="size-3.5" />
        </button>
      </TooltipTrigger>
      <TooltipContent side="top">{translate('dashboardDragToReorder')}</TooltipContent>
    </Tooltip>
  )
}

/**
 * A card's edge, dragged to resize it, from below the title row; only where three cards fit a row. A range input
 * over the allowed widths underneath, so the arrows step it a column at a time: negative on the left edge, so the left arrow, like
 * dragging left, widens the card. A thin muted bar centred on the card's border shows on hover or focus, outside
 * the content, so it never moves or covers it.
 */
function ResizeHandle({ drag, edge }: { drag: CardDrag; edge: ResizeEdge }) {
  const { resize } = drag
  const sign = edge === 'left' ? -1 : 1
  const [from, to] = [resize.min * sign, DASHBOARD_COLUMNS * sign]
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          data-resize-edge={edge}
          data-active={resize.active === edge || undefined}
          className={cn(
            'group/resize absolute top-14 bottom-3 z-10 hidden w-3 @4xl/dashboard:block',
            // Straddles the border: half over the card's edge, half in the gap beside it.
            edge === 'left' ? '-left-1.5' : '-right-1.5',
          )}
        >
          <input
            type="range"
            aria-label={translate(
              edge === 'left' ? 'dashboardResizeCardLeft' : 'dashboardResizeCardRight',
              { name: drag.label },
            )}
            aria-valuetext={resize.widthName}
            min={Math.min(from, to)}
            max={Math.max(from, to)}
            step={1}
            value={resize.width * sign}
            onChange={(event) => resize.onStep(Math.abs(Number(event.target.value)))}
            onPointerDown={(event) => resize.onPointerDown(edge, event)}
            className="peer absolute inset-0 size-full cursor-col-resize touch-none appearance-none opacity-0"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute top-1/2 left-1/2 h-8 w-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-border opacity-0 transition-[opacity,background-color] duration-150 group-hover/card:opacity-100 group-hover/resize:bg-muted-foreground/40 group-data-active/resize:bg-muted-foreground/60 group-data-active/resize:opacity-100 peer-focus-visible:bg-muted-foreground/70 peer-focus-visible:opacity-100 [@media(hover:none)]:opacity-60"
          />
        </div>
      </TooltipTrigger>
      <TooltipContent side={edge}>{translate('dashboardDragToResize')}</TooltipContent>
    </Tooltip>
  )
}

/** One dashboard card: a title row (icon, title, help, "View all") over its content. */
export function DashboardCard({
  title,
  icon,
  tone = 'brand',
  help,
  viewAll,
  actions,
  className,
  children,
}: {
  title: string
  icon: LucideIcon
  tone?: Tone
  /** Explains the card in a (?) tooltip. */
  help?: string
  /** Where "View all" goes; `label` names it for assistive tech. */
  viewAll?: { href: string; label: string }
  /** Controls in the title row, before "View all". */
  actions?: ReactNode
  className?: string
  children: ReactNode
}) {
  const drag = use(CardDragContext)
  return (
    // A container: what a card shows follows its own width, wherever the page lays it out.
    <section
      data-dashboard-card={drag?.id}
      data-placeholder={drag?.lifted}
      style={drag?.order === undefined ? undefined : { order: drag.order }}
      className={cn(
        'group/card @container relative flex min-w-0 flex-col rounded-xl border bg-card transition-[border-color,background-color] duration-150',
        // Its place while moved: a dashed outline of its size. The pointer's ghost shows the card itself;
        // by keyboard the card stays readable in place.
        'data-placeholder:border-dashed data-placeholder:border-foreground/25 data-placeholder:bg-muted/40 data-[placeholder=keyboard]:ring-2 data-[placeholder=keyboard]:ring-ring/40 data-[placeholder=keyboard]:*:opacity-60 data-[placeholder=pointer]:*:invisible',
        className,
      )}
    >
      {drag && (
        <>
          <DragHandle drag={drag} />
          <ResizeHandle drag={drag} edge="left" />
          <ResizeHandle drag={drag} edge="right" />
        </>
      )}
      <div className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-3 pb-2">
        <ToneTile icon={icon} tone={tone} />
        <div className="flex min-w-0 items-center gap-1.5">
          <h2 className="truncate text-body font-medium">{title}</h2>
          {help && <HelpTip label={translate('aboutDynamic', { title })}>{help}</HelpTip>}
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {actions}
          {viewAll && (
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="font-normal text-muted-foreground underline-offset-4 hover:underline"
            >
              <Link href={viewAll.href}>
                {translate('viewAll')}
                <span className="sr-only">: {viewAll.label}</span>
                <ArrowRight className="stroke-[1.5]" />
              </Link>
            </Button>
          )}
        </div>
      </div>
      {/* A card keeps its row's height: what it shows fits inside, never grows it. */}
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
    </section>
  )
}

/** One row of a card's list: a leading tile or avatar, title and meta, then whatever sits right. */
export const LIST_ROW =
  'flex min-h-14 items-center gap-3 rounded-lg px-3 py-2 transition-colors duration-150 hover:bg-muted/60'

/** A card's list of bars: `BarRow`s, the largest first. */
export const BAR_LIST = 'grid gap-3 px-4 pt-2 pb-4'

/** One row of a bar list: its name, a muted detail and the amount, over a bar filled to `width` (0–100). */
export function BarRow({
  name,
  detail,
  amount,
  width,
  color,
}: {
  name: ReactNode
  detail?: ReactNode
  amount: ReactNode
  width: number
  color: string | undefined
}) {
  return (
    <li className="grid gap-1.5">
      <span className="flex min-w-0 items-baseline gap-3 text-body-sm">
        <span className="min-w-0 truncate">{name}</span>
        {detail !== undefined && (
          <span className="shrink-0 text-muted-foreground tabular-nums">{detail}</span>
        )}
        <span className="ml-auto shrink-0">{amount}</span>
      </span>
      <span className="block h-1.5 overflow-hidden rounded-full bg-muted">
        <span
          className="block h-full rounded-full"
          style={{ width: `${width}%`, background: color }}
        />
      </span>
    </li>
  )
}
