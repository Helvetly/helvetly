'use client'
import { Button } from '@helvetly/ui/components/button'
import { MapPin, PanelRight, UserRound, Video } from 'lucide-react'

import { translate } from '@/lib/i18n'
import { dayLabel, clock, withWhom, zoned, type Occurrence } from '@/lib/scheduling'

import { StatusBadge } from './bits'
import { LinkedText } from './linked-text'

/**
 * A session's short card in the calendar, as a calendar event's: title, when, with whom, where or its meeting link;
 * "Session details" opens the drawer.
 */
export function SessionPeek({
  occurrence,
  zone,
  color,
  titleId,
  onDetails,
}: {
  occurrence: Occurrence
  zone: string
  color: string
  titleId: string
  onDetails: () => void
}) {
  const from = zoned(occurrence.starts_at, zone)
  const to = zoned(occurrence.ends_at, zone)
  const when =
    to.date === from.date
      ? `${dayLabel(from.date)}, ${clock(from.minutes)}–${clock(to.minutes)}`
      : `${dayLabel(from.date)} ${clock(from.minutes)} – ${dayLabel(to.date)} ${clock(to.minutes)}`
  const meeting = occurrence.meeting?.url
  return (
    <>
      <div className="flex items-start gap-2.5">
        <span
          aria-hidden
          className="mt-1.5 size-2.5 shrink-0 rounded-full"
          style={{ backgroundColor: color }}
        />
        <div className="grid min-w-0 flex-1 gap-0.5">
          <p id={titleId} className="text-sm font-medium break-words">
            {occurrence.title}
          </p>
          <p className="text-body-sm text-muted-foreground tabular-nums">{when}</p>
        </div>
        {occurrence.status !== 'scheduled' && <StatusBadge status={occurrence.status} />}
      </div>
      <div className="grid gap-1.5 text-body-sm">
        <p className="flex items-start gap-2">
          <UserRound aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 break-words">
            {withWhom(occurrence)}
            {occurrence.host && (
              <span className="text-muted-foreground"> · {occurrence.host.name}</span>
            )}
          </span>
        </p>
        {meeting && (
          <p className="flex items-start gap-2">
            <Video aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0">
              <LinkedText text={meeting} />
            </span>
          </p>
        )}
        {occurrence.location && (
          <p className="flex items-start gap-2">
            <MapPin aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 break-words">
              <LinkedText text={occurrence.location} />
            </span>
          </p>
        )}
      </div>
      <div className="border-t pt-3">
        <Button variant="outline" size="sm" onClick={onDetails}>
          <PanelRight aria-hidden />
          {translate('schedSessionDetails')}
        </Button>
      </div>
    </>
  )
}
