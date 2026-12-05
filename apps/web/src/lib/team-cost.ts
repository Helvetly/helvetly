import { type Locale, localeDetails } from '@helvetly/i18n'
import { formatPrice } from '@helvetly/ui/lib/price'

import { extraPersonOf, type Interval, type Plan, SELF_SERVICE_SEATS, totalOf } from '@/lib/plans'

/** The team sizes the comparisons' cost section offers. */
export const TEAM_SIZE = { min: 1, max: 10, start: 3 }

export type TeamCost =
  | { fits: false; seats: number }
  | { fits: true; total: string; extraPerson: string; saving: string | null }

/** The team's cost including extra people, what one more costs in the selected interval, and the saving against twelve monthly payments. */
export function teamCost(
  plan: Plan,
  people: number,
  interval: Interval,
  language: Locale,
): TeamCost {
  const seats = SELF_SERVICE_SEATS[plan.id]
  if (plan.id === 'free' || (seats !== null && people > seats))
    return { fits: false, seats: seats ?? 1 }
  const locale = localeDetails(language).numberLocale
  const total = totalOf(plan, interval, people)
  const saving = totalOf(plan, 'month', people).amount * 12 - total.amount
  return {
    fits: true,
    total: formatPrice(total, locale),
    extraPerson: formatPrice(extraPersonOf(plan, interval), locale),
    saving: interval === 'year' ? formatPrice({ ...total, amount: saving }, locale) : null,
  }
}
