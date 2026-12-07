// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  dashboardLayoutKey,
  dropBeside,
  kpiRowSizes,
  kpiRows,
  loadDashboardLayout,
  mergeDashboardLayout,
  moveDashboardCard,
  packDashboardRows,
  resizeDashboardCard,
  passesMiddle,
  saveDashboardLayout,
  snapCardWidth,
  type CardWidth,
} from './dashboard-layout'

const cards = ['cash-flow', 'year-over-year', 'attention', 'spending']
const key = dashboardLayoutKey('workspace', 'user')

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

/** Cards as `id:width`, e.g. `cash:8`, or `id:width:min`, e.g. `cash:8:6`. */
const sized = (...row: string[]) =>
  row.map((card) => {
    const [id = '', width, min] = card.split(':')
    return min
      ? { id, width: Number(width) as CardWidth, min: Number(min) as CardWidth }
      : { id, width: Number(width) as CardWidth }
  })
const spans = (...list: string[]) =>
  packDashboardRows(sized(...list)).map((row) => row.map(({ id, span }) => `${id}:${span}`))
const drop = (row: string[], id: string, target: string, after = false) =>
  dropBeside(sized(...row), id, target, after)?.map(({ id: card, width }) => `${card}:${width}`)
const resize = (row: string[], id: string, width: CardWidth) =>
  resizeDashboardCard(sized(...row), id, width).map(({ id: card, width: w }) => `${card}:${w}`)

describe('dashboard layout', () => {
  it('keeps the saved order and visibility, ignoring removed and repeated cards', () => {
    expect(
      mergeDashboardLayout(cards, {
        order: ['attention', 'removed', 'cash-flow', 'attention', 'spending'],
        hidden: ['removed', 'spending', 'spending', false],
      }),
    ).toEqual({
      order: ['attention', 'year-over-year', 'cash-flow', 'spending'],
      hidden: ['spending'],
      widths: {},
      kpis: [],
    })
  })

  it('keeps the valid widths of cards that still exist', () => {
    expect(
      mergeDashboardLayout(cards, {
        widths: { 'cash-flow': 4, attention: 12, spending: 5, removed: 6, 'year-over-year': '6' },
      }).widths,
    ).toEqual({ 'cash-flow': 4, attention: 12, spending: 5 })
    // Any whole number of columns from 1 to 12.
    expect(
      mergeDashboardLayout(cards, {
        widths: { 'cash-flow': 0, attention: 13, spending: 4.5, 'year-over-year': 1 },
      }).widths,
    ).toEqual({ 'year-over-year': 1 })
  })

  it('turns the narrowed cards of an older layout into thirds, keeping order and hidden cards', () => {
    expect(
      mergeDashboardLayout(cards, {
        order: ['attention', 'year-over-year', 'cash-flow', 'spending'],
        hidden: ['spending'],
        narrow: ['cash-flow', 'removed', 'cash-flow', 3],
      }),
    ).toEqual({
      order: ['attention', 'year-over-year', 'cash-flow', 'spending'],
      hidden: ['spending'],
      widths: { 'cash-flow': 4 },
      kpis: [],
    })
    // A width chosen since wins over the old flag.
    expect(
      mergeDashboardLayout(cards, { narrow: ['cash-flow'], widths: { 'cash-flow': 12 } }).widths,
    ).toEqual({ 'cash-flow': 12 })
  })

  it('keeps a card hidden by default until a saved layout shows it', () => {
    const all = [...cards, 'active-clients']
    // A first visit, and a layout saved before the card existed: hidden.
    expect(mergeDashboardLayout(all, null, ['active-clients']).hidden).toEqual(['active-clients'])
    expect(
      mergeDashboardLayout(all, { order: cards, hidden: ['spending'] }, ['active-clients']),
    ).toEqual({
      order: all,
      hidden: ['spending', 'active-clients'],
      widths: {},
      kpis: [],
    })
    // Shown under Customize: saved in the order and not hidden, so it stays.
    expect(
      mergeDashboardLayout(all, { order: all, hidden: [] }, ['active-clients']).hidden,
    ).toEqual([])
    // Saved while still hidden: stays hidden.
    expect(
      mergeDashboardLayout(all, { order: all, hidden: ['active-clients'] }, ['active-clients'])
        .hidden,
    ).toEqual(['active-clients'])
  })

  it('uses defaults for missing or malformed data', () => {
    for (const stored of [null, 2, { order: 'attention', hidden: 'spending' }]) {
      expect(mergeDashboardLayout(cards, stored)).toEqual({
        order: cards,
        hidden: [],
        widths: {},
        kpis: [],
      })
    }
    localStorage.setItem(key, '{')
    expect(loadDashboardLayout(key, cards)).toEqual({
      order: cards,
      hidden: [],
      widths: {},
      kpis: [],
    })
  })

  it('persists and resets one workspace and user independently', () => {
    const saved = {
      order: cards.toReversed(),
      hidden: ['attention'],
      widths: { 'cash-flow': 4 as const },
      kpis: ['collected' as const],
    }
    saveDashboardLayout(key, saved)
    expect(loadDashboardLayout(key, cards)).toEqual(saved)
    expect(loadDashboardLayout(dashboardLayoutKey('other', 'user'), cards).hidden).toEqual([])
    expect(loadDashboardLayout(dashboardLayoutKey('workspace', 'other'), cards).hidden).toEqual([])
    saveDashboardLayout(key, null)
    expect(loadDashboardLayout(key, cards)).toEqual({
      order: cards,
      hidden: [],
      widths: {},
      kpis: [],
    })
  })

  it('handles unavailable local storage', () => {
    vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => {
      throw new Error('Storage blocked')
    })
    expect(loadDashboardLayout(key, cards)).toEqual({
      order: cards,
      hidden: [],
      widths: {},
      kpis: [],
    })
    expect(() =>
      saveDashboardLayout(key, { order: cards, hidden: [], widths: {}, kpis: [] }),
    ).not.toThrow()
    expect(() => saveDashboardLayout(key, null)).not.toThrow()
  })

  it('moves cards in either direction and keeps the other cards in order', () => {
    expect(moveDashboardCard(cards, 'cash-flow', 'attention')).toEqual([
      'year-over-year',
      'attention',
      'cash-flow',
      'spending',
    ])
    expect(moveDashboardCard(cards, 'spending', 'year-over-year')).toEqual([
      'cash-flow',
      'spending',
      'year-over-year',
      'attention',
    ])
    expect(moveDashboardCard(cards, 'cash-flow', 'removed')).toBe(cards)
  })
  it('takes a place only once the pointer is past its middle, the way the card moves', () => {
    const target = { left: 100, top: 0, width: 200, height: 100 }
    // Same row: across the middle at x = 200.
    expect(passesMiddle(target, { x: 150, y: 50 }, true, true)).toBe(false)
    expect(passesMiddle(target, { x: 250, y: 50 }, true, true)).toBe(true)
    expect(passesMiddle(target, { x: 250, y: 50 }, false, true)).toBe(false)
    expect(passesMiddle(target, { x: 150, y: 50 }, false, true)).toBe(true)
    // Another row: down or up across the middle at y = 50, wherever across.
    expect(passesMiddle(target, { x: 290, y: 20 }, true, false)).toBe(false)
    expect(passesMiddle(target, { x: 110, y: 80 }, true, false)).toBe(true)
    expect(passesMiddle(target, { x: 110, y: 20 }, false, false)).toBe(true)
    expect(passesMiddle(target, { x: 110, y: 80 }, false, false)).toBe(false)
  })
  describe('optional key figures', () => {
    it('are off by default and keep only known ones once turned on', () => {
      expect(mergeDashboardLayout(cards, null).kpis).toEqual([])
      expect(
        mergeDashboardLayout(cards, { kpis: ['collected', 'removed', 'collected', 3, 'invoiced'] })
          .kpis,
      ).toEqual(['collected', 'invoiced'])
      expect(mergeDashboardLayout(cards, { kpis: 'invoiced' }).kpis).toEqual([])
    })

    it('share rows evenly, the fuller rows first, however many fit', () => {
      for (const [fit, count, rows] of [
        [1, 5, [1, 1, 1, 1, 1]],
        [2, 4, [2, 2]],
        [2, 5, [2, 2, 1]],
        [3, 4, [2, 2]],
        [3, 5, [3, 2]],
        [3, 7, [3, 2, 2]],
        [4, 5, [3, 2]],
        [4, 6, [3, 3]],
        [4, 7, [4, 3]],
        [5, 5, [5]],
        [5, 6, [3, 3]],
        [6, 7, [4, 3]],
        [7, 7, [7]],
        [0, 4, [1, 1, 1, 1]],
      ] as const) {
        expect(kpiRows(fit, count), `${count} where ${fit} fit`).toEqual(rows)
      }
      expect(kpiRows(3, 0)).toEqual([])
    })

    it('give each figure its row size at every fit, for the CSS breakpoints', () => {
      const sizes = kpiRowSizes(7)
      expect(sizes).toHaveLength(7)
      // One a row, then 2+2+2+1, 3+2+2, 4+3 (where 4, 5 or 6 fit), all seven.
      expect(sizes.map((row) => row.join(''))).toEqual([
        '1234447',
        '1234447',
        '1234447',
        '1224447',
        '1223337',
        '1223337',
        '1123337',
      ])
      // Every fit sums to the count, so each row's shares fill it.
      for (let fit = 0; fit < 7; fit++)
        expect(sizes.reduce((sum, row) => sum + 1 / (row[fit] ?? 1), 0)).toBeCloseTo(
          kpiRows(fit + 1, 7).length,
        )
      expect(kpiRowSizes(0)).toEqual([])
    })
  })

  describe('row packing', () => {
    it('fills rows in order at the chosen widths', () => {
      expect(spans('a:8', 'b:4', 'c:8', 'd:4')).toEqual([
        ['a:8', 'b:4'],
        ['c:8', 'd:4'],
      ])
      expect(spans('a:4', 'b:4', 'c:4', 'd:12')).toEqual([['a:4', 'b:4', 'c:4'], ['d:12']])
      expect(spans('a:6', 'b:6', 'c:4')).toEqual([['a:6', 'b:6'], ['c:12']])
    })
    it('stretches the cards of a row with room left to fill it', () => {
      // Two thirds show as halves; a card alone fills its row.
      expect(spans('a:4', 'b:4')).toEqual([['a:6', 'b:6']])
      expect(spans('a:4')).toEqual([['a:12']])
      expect(spans('a:8', 'b:8')).toEqual([['a:12'], ['b:12']])
      // The next card does not fit: the row's two cards share what is left.
      expect(spans('a:4', 'b:6', 'c:4')).toEqual([['a:5', 'b:7'], ['c:12']])
      expect(spans('a:4', 'b:4', 'c:8', 'd:4')).toEqual([
        ['a:6', 'b:6'],
        ['c:8', 'd:4'],
      ])
    })
    it('lays two to a row when packed at halves and full rows', () => {
      // How the grid narrows three thirds where only two fit: thirds and halves become halves.
      expect(spans('a:6', 'b:6', 'c:6', 'd:12')).toEqual([['a:6', 'b:6'], ['c:12'], ['d:12']])
    })
  })

  describe('dropping a card beside another', () => {
    it('joins a row of two, its cards narrowing to thirds, and the row it left fills', () => {
      // Spending | Year over year, then Needs attention | Cash flow; Needs attention dropped before Year over year.
      expect(drop(['spend:4', 'years:8', 'attention:4', 'cash:8'], 'attention', 'years')).toEqual([
        'spend:4',
        'attention:4',
        'years:4',
        'cash:8',
      ])
      expect(spans('spend:4', 'attention:4', 'years:4', 'cash:8').map((row) => row.length)).toEqual(
        [3, 1],
      )
    })
    it('widens the row it left when the next card would otherwise move up into it', () => {
      // Attention | Cash flow, then Spending | Year over year; Attention dropped after Spending.
      const dropped = drop(
        ['attention:4', 'cash:8', 'spend:4', 'years:8'],
        'attention',
        'spend',
        true,
      )
      expect(dropped).toEqual(['cash:12', 'spend:4', 'attention:4', 'years:4'])
      expect(spans(...(dropped ?? []))).toEqual([
        ['cash:12'],
        ['spend:4', 'attention:4', 'years:4'],
      ])
    })
    it('narrows the widest first and keeps widths that already fit', () => {
      expect(drop(['a:12', 'b:4'], 'b', 'a')).toEqual(['b:4', 'a:8'])
      expect(drop(['a:6', 'b:6', 'c:6'], 'c', 'b', true)).toEqual(['a:4', 'b:4', 'c:4'])
      expect(drop(['a:4', 'b:8', 'c:12'], 'c', 'a')).toEqual(['c:4', 'a:4', 'b:4'])
    })
    it('narrows no card below its minimum: a chart that cannot give way leaves the drop to change places', () => {
      expect(
        drop(['spend:4', 'years:8:6', 'attention:4', 'cash:8:6'], 'attention', 'years'),
      ).toEqual(['spend:4', 'attention:4', 'years:8', 'cash:8'])
      expect(drop(['a:12:6', 'b:4'], 'b', 'a')).toEqual(['b:4', 'a:8'])
      expect(drop(['a:8:6', 'b:8:6'], 'b', 'a')).toEqual(['b:6', 'a:6'])
    })
    it('moves within its own row', () => {
      expect(drop(['a:4', 'b:4', 'c:4'], 'a', 'c', true)).toEqual(['b:4', 'c:4', 'a:4'])
    })
    it('only changes places beside a row of three', () => {
      expect(drop(['a:4', 'b:4', 'c:4', 'd:12'], 'd', 'b', true)).toEqual([
        'a:4',
        'b:4',
        'd:12',
        'c:4',
      ])
    })
    it('ignores a drop on itself or on an unknown card', () => {
      expect(drop(['a:4', 'b:4'], 'a', 'a')).toBeUndefined()
      expect(drop(['a:4', 'b:4'], 'a', 'z')).toBeUndefined()
    })
  })

  describe('resizing a card by its edge', () => {
    it('snaps to the nearest whole column, never below the minimum', () => {
      expect(snapCardWidth(5.4, 4, 4)).toBe(5)
      expect(snapCardWidth(6.6, 5, 6)).toBe(7)
      expect(snapCardWidth(10.2, 4, 8)).toBe(10)
      expect(snapCardWidth(-3, 4, 4)).toBe(4)
      expect(snapCardWidth(20, 4, 4)).toBe(12)
      expect(snapCardWidth(3, 5, 8)).toBe(5)
    })
    it('keeps the side nearer the current width halfway between two', () => {
      expect(snapCardWidth(6.5, 4, 6)).toBe(6)
      expect(snapCardWidth(6.5, 4, 7)).toBe(7)
      expect(snapCardWidth(5.5, 4, 8)).toBe(6)
      expect(snapCardWidth(7.5, 4, 4)).toBe(7)
    })
    it('steps a column at a time, the neighbour giving or taking one', () => {
      expect(resize(['a:6:5', 'b:6:5'], 'a', 7)).toEqual(['a:7', 'b:5'])
      expect(resize(['a:7:5', 'b:5:5'], 'a', 6)).toEqual(['a:6', 'b:6'])
      expect(resize(['a:8:5', 'b:4'], 'b', 5)).toEqual(['a:7', 'b:5'])
      expect(resize(['a:5', 'b:4', 'c:3'], 'c', 4)).toEqual(['a:4', 'b:4', 'c:4'])
    })
    it('widens Active clients beside Year over year to 7 + 5, then wraps only past its minimum', () => {
      const row = ['clients:6:5', 'years:6:5']
      expect(resize(row, 'clients', 7)).toEqual(['clients:7', 'years:5'])
      expect(spans('clients:7', 'years:5')).toEqual([['clients:7', 'years:5']])
      expect(resize(['clients:7:5', 'years:5:5'], 'clients', 8)).toEqual(['clients:8', 'years:5'])
      expect(spans('clients:8', 'years:5')).toEqual([['clients:12'], ['years:12']])
      // A chart beside a list goes to 8 + 4.
      expect(resize(['clients:7:5', 'attention:5:4'], 'clients', 8)).toEqual([
        'clients:8',
        'attention:4',
      ])
    })
    it('takes width from the row and gives it back, keeping the row full', () => {
      // Needs attention widened to the left: Cash flow gives up width, down to its minimum.
      expect(resize(['cash:8:6', 'attention:4', 'years:8:6'], 'attention', 6)).toEqual([
        'cash:6',
        'attention:6',
        'years:8',
      ])
      expect(resize(['cash:8:6', 'attention:4'], 'cash', 6)).toEqual(['cash:6', 'attention:6'])
      expect(resize(['a:4', 'b:4', 'c:4'], 'b', 4)).toEqual(['a:4', 'b:4', 'c:4'])
      expect(resize(['a:6', 'b:6'], 'a', 4)).toEqual(['a:4', 'b:8'])
    })
    it('wraps the card when the row cannot make room, the others keeping their widths', () => {
      expect(resize(['cash:8:6', 'attention:4'], 'attention', 8)).toEqual(['cash:8', 'attention:8'])
      expect(resize(['a:4', 'b:4', 'c:4'], 'a', 6)).toEqual(['a:6', 'b:4', 'c:4'])
    })
    it('leaves a row with room as it was', () => {
      // Two thirds that show as halves: narrowing is no change, widening uses the room left.
      expect(resize(['a:4', 'b:4', 'c:8'], 'a', 8)).toEqual(['a:8', 'b:4', 'c:8'])
      expect(resize(['a:8'], 'a', 4)).toEqual(['a:4'])
    })
  })

  it("raises saved widths below a card's minimum", () => {
    expect(
      mergeDashboardLayout(cards, { widths: { 'cash-flow': 4, attention: 4, spending: 6 } }, [], {
        'cash-flow': 6,
        attention: 4,
      }).widths,
    ).toEqual({ 'cash-flow': 6, attention: 4, spending: 6 })
    expect(
      mergeDashboardLayout(cards, { narrow: ['cash-flow'] }, [], { 'cash-flow': 6 }).widths,
    ).toEqual({ 'cash-flow': 6 })
  })
})
