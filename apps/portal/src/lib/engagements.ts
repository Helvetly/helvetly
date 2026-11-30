import type { PortalEngagement } from '@/lib/portal'

/** What share of the current period is used: 0.4 for 4 of 10, above 1 past the limit. */
export const usedShare = ({ quantity, current_period }: PortalEngagement) =>
  current_period && Number(quantity) > 0 ? Number(current_period.used) / Number(quantity) : 0

/** Still to draw on; ended, cancelled, expired and used-up ones are on the Past tab. */
export const isActive = (engagement: PortalEngagement) => engagement.status === 'active'

/**
 * The engagement the overview's usage card is about. Rule: the one closest to its limit (highest used share), and
 * among equals the one whose period ends soonest, since that is where the client may need to act first.
 */
export const mostRelevant = (engagements: PortalEngagement[]) =>
  engagements
    .filter((engagement) => isActive(engagement) && engagement.current_period)
    .toSorted(
      (a, b) =>
        usedShare(b) - usedShare(a) ||
        (a.current_period?.ends_on ?? '').localeCompare(b.current_period?.ends_on ?? ''),
    )[0]

/**
 * The colour of an engagement's use: warning past the agreed amount, success once it is reached, the brand accent
 * while there is room, and neutral for a past one that ended with room left.
 */
export const usageTone = (engagement: PortalEngagement) => {
  const share = usedShare(engagement)
  if (share > 1) return 'warning'
  if (share === 1) return 'success'
  return isActive(engagement) ? 'brand' : 'neutral'
}

/** How many deliveries were logged across every period of an engagement's history. */
export const entryCount = (periods: { entries: unknown[] }[]) =>
  periods.reduce((count, period) => count + period.entries.length, 0)
