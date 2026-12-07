/** A card's width: a whole number of a row's 12 columns. */
export type CardWidth = number
/** The widths Customize offers by name: a third, a half, two thirds and the full row. */
export const CARD_WIDTHS: readonly CardWidth[] = [4, 6, 8, 12]
const isWidth = (value: unknown): value is CardWidth =>
  Number.isInteger(value) && Number(value) >= 1 && Number(value) <= DASHBOARD_COLUMNS
/** Key figures off until the person turns them on under Customize. */
export const OPTIONAL_KPIS = ['invoiced', 'collected'] as const
export type OptionalKpi = (typeof OPTIONAL_KPIS)[number]
const isOptionalKpi = (value: unknown): value is OptionalKpi =>
  OPTIONAL_KPIS.some((kpi) => kpi === value)
/** `widths`: the widths the person chose, by card; a card not listed keeps its default. `kpis`: the optional key
 * figures turned on. */
export type DashboardLayout = {
  order: string[]
  hidden: string[]
  widths: Record<string, CardWidth>
  kpis: OptionalKpi[]
}

export function dashboardLayoutKey(workspaceId: string, userId: string) {
  return `helvetly.dashboard.layout:${JSON.stringify([workspaceId, userId])}`
}

/**
 * A saved layout over today's cards: unknown cards drop out, new ones join at their default place. A card hidden by
 * default stays hidden until the person shows it, that is until a saved layout lists it in its order and not hidden.
 */
export function mergeDashboardLayout(
  defaultOrder: readonly string[],
  stored: unknown,
  defaultHidden: readonly string[] = [],
  minWidths: Readonly<Record<string, CardWidth>> = {},
): DashboardLayout {
  const knownIds = new Set(defaultOrder)
  const known = (value: unknown) =>
    Array.isArray(value)
      ? [
          ...new Set(
            value.filter((id: unknown): id is string => typeof id === 'string' && knownIds.has(id)),
          ),
        ]
      : []
  const saved = stored && typeof stored === 'object' ? stored : {}
  const order = known('order' in saved ? saved.order : undefined)
  const hidden = known('hidden' in saved ? saved.hidden : undefined)
  const savedWidths: unknown = 'widths' in saved ? saved.widths : undefined
  const widths: Record<string, CardWidth> = {}
  if (savedWidths && typeof savedWidths === 'object')
    for (const [id, width] of Object.entries(savedWidths))
      if (knownIds.has(id) && isWidth(width)) widths[id] = width
  // Layouts saved before widths listed the cards narrowed to a third.
  for (const id of known('narrow' in saved ? saved.narrow : undefined)) widths[id] ??= 4
  // Saved before the card had its minimum: raised to it.
  for (const [id, width] of Object.entries(widths)) {
    const min = minWidths[id]
    if (min && width < min) widths[id] = min
  }
  for (const id of defaultHidden) if (!order.includes(id) && !hidden.includes(id)) hidden.push(id)
  for (const [index, id] of defaultOrder.entries()) {
    if (!order.includes(id)) order.splice(index, 0, id)
  }
  const savedKpis: unknown = 'kpis' in saved ? saved.kpis : undefined
  const kpis = Array.isArray(savedKpis) ? [...new Set(savedKpis.filter(isOptionalKpi))] : []
  return { order, hidden, widths, kpis }
}

/**
 * How many key figures go in each row when `fit` fit side by side: as few rows as hold them, shared as evenly as can
 * be and the fuller rows first, so 7 figures where 3 fit show as 3, 2 and 2, never 3, 3, 1.
 */
export function kpiRows(fit: number, count: number) {
  const rows = Math.ceil(count / Math.max(1, fit))
  return Array.from(
    { length: rows },
    (_, i) => Math.floor(count / rows) + (i < count % rows ? 1 : 0),
  )
}

/** The most key figures a row may hold; the row's container queries go up to it. */
export const KPI_MAX_FIT = 7

/** For each figure, the size of its row when 1, 2, … KPI_MAX_FIT fit side by side. */
export function kpiRowSizes(count: number) {
  const sizes = Array.from({ length: count }, () => [] as number[])
  for (let fit = 1; fit <= KPI_MAX_FIT; fit++) {
    let index = 0
    for (const size of kpiRows(fit, count))
      for (let i = 0; i < size; i++) sizes[index++]?.push(size)
  }
  return sizes
}

export function loadDashboardLayout(
  key: string,
  defaultOrder: readonly string[],
  defaultHidden: readonly string[] = [],
  minWidths: Readonly<Record<string, CardWidth>> = {},
): DashboardLayout {
  try {
    return mergeDashboardLayout(
      defaultOrder,
      JSON.parse(window.localStorage.getItem(key) ?? 'null'),
      defaultHidden,
      minWidths,
    )
  } catch {
    return mergeDashboardLayout(defaultOrder, null, defaultHidden, minWidths)
  }
}

export function saveDashboardLayout(key: string, layout: DashboardLayout | null) {
  try {
    if (layout) window.localStorage.setItem(key, JSON.stringify(layout))
    else window.localStorage.removeItem(key)
  } catch {
    // The layout still applies for the current page when storage is unavailable.
  }
}

export function moveDashboardCard(order: string[], id: string, target: string): string[] {
  const from = order.indexOf(id)
  const to = order.indexOf(target)
  if (from === -1 || to === -1 || from === to) return order
  const next = order.filter((card) => card !== id)
  next.splice(to, 0, id)
  return next
}

/**
 * Whether a dragged card over `target` should take its place: once the pointer is past the target's
 * middle in the direction the card moves (across in the same row, down or up between rows), so a
 * card that has just made room does not swap straight back.
 */
export function passesMiddle(
  target: { left: number; top: number; width: number; height: number },
  pointer: { x: number; y: number },
  forward: boolean,
  sameRow: boolean,
) {
  const along = sameRow
    ? pointer.x - (target.left + target.width / 2)
    : pointer.y - (target.top + target.height / 2)
  return forward ? along > 0 : along < 0
}

export const DASHBOARD_COLUMNS = 12
/** `min`: the narrowest the card may be made, a third when not given. */
type Sized = { id: string; width: CardWidth; min?: CardWidth }
const total = (row: readonly Sized[]) => row.reduce((sum, card) => sum + card.width, 0)

/**
 * Lays cards out in rows, in order, at the widths chosen: a card joins the row while it fits, else starts the next.
 * A row with room left shares it evenly (the last card takes any rest), so two thirds show as halves and a card
 * alone fills its row; the chosen widths stay as they are.
 */
export function packDashboardRows(cards: readonly Sized[], columns = DASHBOARD_COLUMNS) {
  return splitRows(cards, columns).map((row) => {
    const room = columns - row.reduce((sum, card) => sum + Math.min(card.width, columns), 0)
    const share = Math.floor(room / row.length)
    return row.map((card, i) => ({
      id: card.id,
      span: Math.min(card.width, columns) + share + (i === row.length - 1 ? room % row.length : 0),
    }))
  })
}

function splitRows<T extends Sized>(cards: readonly T[], columns = DASHBOARD_COLUMNS) {
  const rows: T[][] = []
  for (const card of cards) {
    const row = rows.at(-1)
    if (row && total(row) + card.width <= columns) row.push(card)
    else rows.push([card])
  }
  return rows
}

const step = (width: CardWidth, by: 1 | -1) => Math.min(Math.max(width + by, 1), DASHBOARD_COLUMNS)
/** The widest of `cards` that may still give up width, if any. */
const widestAboveMin = (cards: readonly Sized[]) =>
  cards
    .filter((card) => card.width > (card.min ?? 4))
    .reduce<Sized | undefined>(
      (wide, card) => (wide && wide.width >= card.width ? wide : card),
      undefined,
    )

/**
 * The width a card's edge dragged to `columns` (grid columns, fractional) snaps to: the nearest whole column, from
 * `min` to the full row; halfway between two, the one nearer `current`, so the card does not flip back and forth.
 */
export function snapCardWidth(columns: number, min: CardWidth, current: CardWidth): CardWidth {
  const nearest =
    columns % 1 === 0.5
      ? columns < current
        ? Math.ceil(columns)
        : Math.floor(columns)
      : Math.round(columns)
  return Math.min(Math.max(nearest, min), DASHBOARD_COLUMNS)
}

/**
 * Card `id` resized to `width` in its row as `cards` lay out: the row's other cards give up width (widest first, down
 * to their minimum) or take what it frees (narrowest first), so a full row stays full. When the others cannot make
 * room the card wraps, and they keep their widths.
 */
export function resizeDashboardCard(cards: readonly Sized[], id: string, width: CardWidth) {
  const resized = cards.map((card) => (card.id === id ? { ...card, width } : { ...card }))
  const ids = new Set(
    splitRows(cards)
      .find((row) => row.some((card) => card.id === id))
      ?.map((card) => card.id),
  )
  const before = total(cards.filter((card) => ids.has(card.id)))
  const row = resized.filter((card) => ids.has(card.id))
  const others = row.filter((card) => card.id !== id)
  while (total(row) > DASHBOARD_COLUMNS) {
    const widest = widestAboveMin(others)
    if (!widest) return cards.map((card) => (card.id === id ? { ...card, width } : card))
    widest.width = step(widest.width, -1)
  }
  for (;;) {
    const narrowest = others
      .filter((card) => card.width < DASHBOARD_COLUMNS)
      .reduce<Sized | undefined>(
        (thin, card) => (thin && thin.width <= card.width ? thin : card),
        undefined,
      )
    if (!narrowest || total(row) - narrowest.width + step(narrowest.width, 1) > before) break
    narrowest.width = step(narrowest.width, 1)
  }
  return resized
}

/**
 * Drops card `id` beside `target`, into target's row as `cards` lay out: the row's cards give up width, widest first
 * and down to their minimum, until it fits (else it only changes places); a row that holds three already takes it no more, and it wraps on instead.
 * Rows stay as they stood otherwise: a row the next card would now join (the one it left) widens to fill.
 */
export function dropBeside(cards: readonly Sized[], id: string, target: string, after: boolean) {
  const moved = cards.find((card) => card.id === id)
  if (!moved || id === target) return null
  const rows = splitRows(cards)
    .map((row) => row.filter((card) => card.id !== id).map((card) => ({ ...card })))
    .filter((row) => row.length > 0)
  const row = rows.find((candidate) => candidate.some((card) => card.id === target))
  if (!row) return null
  const index = row.findIndex((card) => card.id === target) + (after ? 1 : 0)
  // No room: placed in the order after or before target, at its own width.
  const inOrder = () => {
    const order = cards.filter((card) => card.id !== id)
    order.splice(order.findIndex((card) => card.id === target) + (after ? 1 : 0), 0, moved)
    return order
  }
  if (row.length >= 3) return inOrder()
  row.splice(index, 0, { ...moved })
  while (total(row) > DASHBOARD_COLUMNS) {
    const widest = widestAboveMin(row)
    if (!widest) return inOrder()
    widest.width = step(widest.width, -1)
  }
  for (const [i, current] of rows.entries()) {
    const next = rows[i + 1]?.[0]?.width ?? DASHBOARD_COLUMNS
    if (total(current) + next > DASHBOARD_COLUMNS) continue
    while (total(current) < DASHBOARD_COLUMNS) {
      const narrowest = current.reduce((thin, card) => (card.width < thin.width ? card : thin))
      narrowest.width = step(narrowest.width, 1)
    }
  }
  return rows.flat()
}
