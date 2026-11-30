// Where blocks sit in a day column of the time grid: overlapping blocks share the width side by side.

export type Span = { id: string; start: number; end: number }
export type Placed = Span & { col: number; cols: number }

/**
 * Blocks that overlap (directly or through a chain) form a cluster; each block takes the first column free at its
 * start, and every block of a cluster is as wide as the cluster's column count. Touching ends do not overlap.
 */
export function layoutDay(spans: readonly Span[]): Placed[] {
  const sorted = spans.toSorted(
    (a, b) => a.start - b.start || b.end - a.end || a.id.localeCompare(b.id),
  )
  const placed: Placed[] = []
  let cluster: Placed[] = []
  let columnEnds: number[] = []
  let clusterEnd = -Infinity
  const close = () => {
    for (const block of cluster) block.cols = columnEnds.length
    cluster = []
    columnEnds = []
  }
  for (const span of sorted) {
    if (span.start >= clusterEnd) close()
    let col = columnEnds.findIndex((end) => end <= span.start)
    if (col === -1) col = columnEnds.push(span.end) - 1
    else columnEnds[col] = span.end
    const block = { ...span, col, cols: 1 }
    cluster.push(block)
    placed.push(block)
    clusterEnd = cluster.length === 1 ? span.end : Math.max(clusterEnd, span.end)
  }
  close()
  return placed
}

/** A block's start and end in a day, clipped to it: minutes since midnight, a block running past midnight ends at 1440. */
export function clipToDay(
  startDate: string,
  startMinutes: number,
  endDate: string,
  endMinutes: number,
  day: string,
) {
  if (endDate < day || startDate > day) return null
  const start = startDate < day ? 0 : startMinutes
  const end = endDate > day ? 1440 : endMinutes
  return end > start ? { start, end } : null
}

/** A pointer offset in pixels as minutes, snapped to `snap`. */
export const snapMinutes = (pixels: number, hourHeight: number, snap = 15) =>
  Math.round(((pixels / hourHeight) * 60) / snap) * snap

/** Busy times from now on: those already over drop out, one running now starts at now. */
export function notPast<T extends { starts_at: string; ends_at: string }>(
  blocks: readonly T[],
  now: Date,
): T[] {
  const nowMs = now.getTime()
  return blocks.flatMap((block) =>
    Date.parse(block.ends_at) <= nowMs
      ? []
      : Date.parse(block.starts_at) < nowMs
        ? [{ ...block, starts_at: now.toISOString() }]
        : [block],
  )
}

/** An hour's height before the grid is measured, and the least a working-hours or full-day hour gets: below it the
 * grid scrolls instead of squeezing. */
const DEFAULT_HOUR = 80
const MIN_HOUR = 40
const MIN_FULL_DAY_HOUR = 80

/** The hour height that makes `count` hours fill `space` pixels exactly (rounded down to 1/100 px so they never
 * overflow it), but no less than the minimum for the range. */
export function fittedHour(space: number, count: number) {
  if (space <= 0) return DEFAULT_HOUR
  const least = count >= 24 ? MIN_FULL_DAY_HOUR : MIN_HOUR
  return Math.max(least, Math.floor((space / count) * 100) / 100)
}
