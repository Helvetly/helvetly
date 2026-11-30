'use client'
import { dateLocale, localizedHref } from '@helvetly/i18n'
import { ActionMenuContent } from '@helvetly/ui/components/action-menu'
import type { Tone } from '@helvetly/ui/components/badge'
import { Button } from '@helvetly/ui/components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@helvetly/ui/components/dialog'
import { DropdownMenu, DropdownMenuTrigger } from '@helvetly/ui/components/dropdown-menu'
import { FormField } from '@helvetly/ui/components/form-field'
import { InlineError } from '@helvetly/ui/components/inline-error'
import { Input } from '@helvetly/ui/components/input'
import { Loader } from '@helvetly/ui/components/loader'
import { Textarea } from '@helvetly/ui/components/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { errorMessage } from '@helvetly/ui/lib/http'
import { cn } from '@helvetly/ui/lib/utils'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  CalendarClock,
  CalendarDays,
  CalendarRange,
  CalendarX,
  ChevronDown,
  Download,
  Ellipsis,
  LoaderCircle,
  MapPin,
  Plus,
  Repeat,
  Video,
  X,
} from 'lucide-react'
import Link from 'next/link'
import { useId, useRef, useState, type ReactNode } from 'react'
import { toast } from 'sonner'

import { translate } from '@/lib/i18n'
import { getPortalSession, portalKeys } from '@/lib/portal'
import {
  answerProposal,
  cancelRuleText,
  deadlineText,
  formatClock,
  formatDay,
  formatSpan,
  getBooking,
  groupSessions,
  isLateNow,
  isOpen,
  lateCounts,
  listSessions,
  localToInstant,
  dayAndTime,
  relativeDay,
  requestReschedule,
  ruleEvery,
  ruleText,
  splitUpcoming,
  seriesIcsUrl,
  sessionIcsUrl,
  sessionKeys,
  withdrawRequest,
  zoneName,
  type ClientSeries,
  type ClientSession,
  type SessionStatus,
} from '@/lib/scheduling'
import { scoped } from '@/lib/scope'
import { shorten } from '@/lib/text'

import {
  cardClass,
  DownloadLink,
  EmptyState,
  ListTabs,
  metaClass,
  PageHeader,
  RetryAlert,
  StatusDot,
  type KeyFigure,
} from './portal-bits'
import { CancelSessionsDialog, type CancelAsk } from './portal-cancel'
import { PreviewLock, useIsPreview, usePortalParticipant } from './portal-shell'

/** The API's limit on a request's note. */
const NOTE_MAX = 500

const STATUS: Record<SessionStatus, { label: string; tone: Tone }> = {
  requested: { label: translate('sessionsStatusRequested'), tone: 'amber' },
  scheduled: { label: translate('sessionsStatusScheduled'), tone: 'blue' },
  rescheduled: { label: translate('sessionsStatusRescheduled'), tone: 'blue' },
  attended: { label: translate('sessionsStatusAttended'), tone: 'green' },
  no_show: { label: translate('sessionsStatusNoShow'), tone: 'red' },
  cancelled_on_time: { label: translate('sessionsStatusCancelledOnTime'), tone: 'neutral' },
  cancelled_late: { label: translate('sessionsStatusCancelledLate'), tone: 'amber' },
  declined: { label: translate('sessionsStatusDeclined'), tone: 'neutral' },
}

const SessionState = ({ status }: { status: SessionStatus }) => (
  <StatusDot tone={STATUS[status].tone}>{STATUS[status].label}</StatusDot>
)

export const when = (session: ClientSession) =>
  formatSpan(session.starts_at, session.ends_at, session.time_zone)

function useSupplier() {
  const session = useQuery({
    queryKey: portalKeys.session,
    queryFn: getPortalSession,
    retry: false,
  })
  // A long legal name would fill every line it is in; the full one stays in the shell.
  return shorten(session.data?.workspace.name ?? translate('yourSupplier'), 40)
}

/** After any request or answer: the lists (and the tab's visibility) as the API has them now. */
function useRefreshSessions() {
  const queryClient = useQueryClient()
  return () => void queryClient.invalidateQueries({ queryKey: sessionKeys.all })
}

/** A request the client starts from a session: reschedule it, or cancel it, its series or a period. */
type Asking = { kind: 'reschedule'; session: ClientSession } | CancelAsk

const Spinner = () => (
  <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
)

function NoteField({
  id,
  value,
  onChange,
  disabled,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  disabled: boolean
}) {
  return (
    <FormField id={id} label={translate('note')} hint={translate('upToCharacters', { NOTE_MAX })}>
      <Textarea
        id={id}
        value={value}
        maxLength={NOTE_MAX}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </FormField>
  )
}

function RescheduleDialog({ session, onClose }: { session: ClientSession; onClose: () => void }) {
  const supplier = useSupplier()
  const refresh = useRefreshSessions()
  const nextKey = useRef(1)
  const [times, setTimes] = useState([{ key: 0, value: '' }])
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const late = isLateNow(session)
  const filled = times.map((t) => t.value).filter(Boolean)
  const send = useMutation({
    mutationFn: () => requestReschedule(session.id, filled.map(localToInstant), note),
    onSuccess: () => {
      toast.success(translate('sessionsRequestSent', { supplier }))
      refresh()
      onClose()
    },
    onError: (failure) => setError(errorMessage(failure)),
  })
  return (
    <Dialog open onOpenChange={(open) => !open && !send.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            setError('')
            send.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>
              {translate('sessionsRescheduleTitle', { title: session.title })}
            </DialogTitle>
            <DialogDescription>
              {translate('sessionsRescheduleText', { supplier })}
            </DialogDescription>
          </DialogHeader>
          {late && (
            <p className="text-body-sm text-pretty">
              {translate('sessionsFreeCancellationOver')}.{' '}
              {lateCounts(session, 'reschedule') && (
                <strong className="font-medium">{translate('sessionsCountsWarning')}</strong>
              )}
            </p>
          )}
          <div className="grid gap-3">
            {times.map((time, i) => (
              <div key={time.key} className="flex items-end gap-2">
                <FormField
                  id={`time-${i}`}
                  label={translate('sessionsTimeN', { n: i + 1 })}
                  className="flex-1"
                >
                  <Input
                    id={`time-${i}`}
                    type="datetime-local"
                    required={i === 0}
                    value={time.value}
                    disabled={send.isPending}
                    onChange={(event) =>
                      setTimes(
                        times.map((t, j) => (j === i ? { ...t, value: event.target.value } : t)),
                      )
                    }
                  />
                </FormField>
                {i > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    className="w-9 px-0"
                    aria-label={translate('sessionsRemoveTime', { n: i + 1 })}
                    onClick={() => setTimes(times.filter((_, j) => j !== i))}
                  >
                    <X aria-hidden />
                  </Button>
                )}
              </div>
            ))}
            {times.length < 3 && (
              <Button
                type="button"
                variant="outline"
                className="w-fit"
                onClick={() => setTimes([...times, { key: nextKey.current++, value: '' }])}
              >
                <Plus aria-hidden />
                {translate('sessionsAddTime')}
              </Button>
            )}
          </div>
          <NoteField
            id="reschedule-note"
            value={note}
            onChange={setNote}
            disabled={send.isPending}
          />
          {error && <InlineError>{error}</InlineError>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={send.isPending}>
              {translate('cancel')}
            </Button>
            <Button type="submit" disabled={send.isPending || filled.length === 0}>
              {send.isPending ? <Spinner /> : <CalendarClock aria-hidden />}
              {send.isPending ? translate('sessionsSending') : translate('sessionsSendRequest')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** An open request: what the client asked and, for a proposal of the business, Accept and Decline. */
function RequestBanner({ session }: { session: ClientSession }) {
  const supplier = useSupplier()
  const refresh = useRefreshSessions()
  const request = session.request!
  const act = useMutation({
    mutationFn: async (action: 'accept' | 'decline' | 'withdraw') => {
      if (action === 'withdraw') await withdrawRequest(request.id)
      else await answerProposal(request.id, action)
    },
    onSuccess: (_, action) => {
      toast.success(
        action === 'withdraw'
          ? translate('sessionsWithdrawn')
          : action === 'accept'
            ? translate('sessionsProposalAccepted')
            : translate('sessionsProposalDeclined'),
      )
      refresh()
    },
    onError: (failure) => {
      toast.error(errorMessage(failure))
      refresh()
    },
  })
  const proposal = request.status === 'proposed' && request.staff_proposal
  const text = proposal
    ? translate('sessionsProposal', {
        supplier,
        when: `${formatDay(proposal, session.time_zone)}, ${formatClock(proposal, session.time_zone)}`,
      })
    : request.kind === 'booking'
      ? translate('sessionsRequestPendingBooking', { supplier })
      : request.kind === 'cancel'
        ? translate('sessionsRequestPendingCancel', { supplier })
        : translate('sessionsRequestPendingReschedule', { supplier })
  return (
    <output className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl bg-warning-surface px-4 py-3 text-body-sm">
      <p className="flex-1 text-pretty">{text}</p>
      {proposal ? (
        <div className="flex gap-2">
          <PreviewLock>
            <Button size="sm" disabled={act.isPending} onClick={() => act.mutate('accept')}>
              {translate('sessionsAcceptProposal')}
            </Button>
          </PreviewLock>
          <PreviewLock>
            <Button
              size="sm"
              variant="outline"
              disabled={act.isPending}
              onClick={() => act.mutate('decline')}
            >
              {translate('sessionsDeclineProposal')}
            </Button>
          </PreviewLock>
        </div>
      ) : (
        request.status === 'pending' && (
          <PreviewLock>
            <Button
              size="sm"
              variant="outline"
              disabled={act.isPending}
              onClick={() => act.mutate('withdraw')}
            >
              {translate('sessionsWithdraw')}
            </Button>
          </PreviewLock>
        )
      )}
    </output>
  )
}

/** A month and day tile ("NOV / 24") in the session's zone: the card's date at a glance; `compact` for past rows. */
export function DateTile({
  iso,
  zone,
  muted,
  compact,
}: {
  iso: string
  zone: string
  muted?: boolean
  compact?: boolean
}) {
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(dateLocale, { timeZone: zone, ...options }).format(new Date(iso))
  return (
    <span
      aria-hidden
      className={cn(
        'flex shrink-0 flex-col items-center justify-center gap-0.5',
        compact ? 'size-11 rounded-xl' : 'size-14 rounded-2xl',
        muted ? 'bg-muted text-muted-foreground' : 'bg-brand-surface text-brand',
      )}
    >
      <span className="text-caption leading-none font-medium tracking-wider uppercase">
        {part({ month: 'short' })}
      </span>
      <span
        className={cn(
          'leading-none font-medium tabular-nums',
          compact ? 'text-title-sm' : 'text-title',
        )}
      >
        {part({ day: 'numeric' })}
      </span>
    </span>
  )
}

const mapsUrl = (location: string) =>
  `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(location)}`

/** Where it happens: the address as a maps link, the meeting link once there is one, or that it is online. */
export function Place({ session }: { session: ClientSession }) {
  if (session.mode === 'online')
    return session.meeting_url ? (
      <a
        data-meeting-link
        className="inline-flex min-w-0 items-center gap-1.5 text-link underline underline-offset-2 hover:no-underline"
        href={session.meeting_url}
        target="_blank"
        rel="noreferrer"
      >
        <Video aria-hidden className="size-4 shrink-0" />
        <span className="truncate">{session.meeting_url.replace(/^https?:\/\//, '')}</span>
      </a>
    ) : (
      <span className="inline-flex items-center gap-1.5 text-muted-foreground">
        <Video aria-hidden className="size-4 shrink-0" />
        {translate('sessionsOnline')}
      </span>
    )
  if (!session.location) return null
  return (
    <a
      className="inline-flex min-w-0 items-center gap-1.5 text-link underline underline-offset-2 hover:no-underline"
      href={mapsUrl(session.location)}
      target="_blank"
      rel="noreferrer"
    >
      <MapPin aria-hidden className="size-4 shrink-0" />
      <span className="truncate">{session.location}</span>
    </a>
  )
}

const zoneTime = (session: ClientSession) =>
  translate('sessionsZoneTime', { zone: zoneName(session.time_zone) })

export function JoinButton({ session, size }: { session: ClientSession; size?: 'sm' }) {
  if (!session.meeting_url) return null
  return (
    <Button asChild size={size}>
      <a
        href={session.meeting_url}
        target="_blank"
        rel="noreferrer"
        aria-label={translate('sessionsJoinLabel', { title: session.title, when: when(session) })}
      >
        <Video aria-hidden />
        {translate('sessionsJoin')}
      </a>
    </Button>
  )
}

/** A menu item whose visible word is short and whose accessible name says which session. */
const named = (text: string, label: string) => (
  <>
    <span className="sr-only">{label}</span>
    <span aria-hidden>{text}</span>
  </>
)

/**
 * A session's own "…" menu: Reschedule and Cancel (off with the reason in a preview), and for a series' date its own
 * calendar file. A one-off card names the session in each item, as its buttons did.
 */
function SessionMenu({
  session,
  onAsk,
  inSeries,
}: {
  session: ClientSession
  onAsk: (asking: Asking) => void
  inSeries?: boolean
}) {
  const preview = useIsPreview()
  const label = { title: session.title, when: when(session) }
  const locked = preview ? translate('readOnlyPreview') : undefined
  const more = translate('sessionsMoreFor', { when: when(session) })
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              variant={inSeries ? 'ghost' : 'outline'}
              size={inSeries ? 'icon-sm' : 'icon'}
              aria-label={more}
            >
              <Ellipsis aria-hidden />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{more}</TooltipContent>
      </Tooltip>
      <ActionMenuContent
        kind="dropdown"
        menu={{
          header: when(session),
          actions: [
            inSeries && {
              id: 'ics',
              group: 'view',
              label: translate('sessionsAddThisDate'),
              icon: <Download aria-hidden />,
              href: localizedHref(sessionIcsUrl(session.id)),
              download: true,
            },
            session.can_reschedule && {
              id: 'reschedule',
              group: 'edit',
              label: inSeries
                ? translate('sessionsReschedule')
                : named(
                    translate('sessionsReschedule'),
                    translate('sessionsRescheduleLabel', label),
                  ),
              icon: <CalendarClock aria-hidden />,
              onSelect: () => onAsk({ kind: 'reschedule', session }),
              disabled: preview,
              disabledReason: locked,
            },
            session.can_cancel && {
              id: 'cancel',
              group: 'danger',
              label: inSeries
                ? translate('sessionsCancelThis')
                : named(
                    translate('sessionsCancelSession'),
                    translate('sessionsCancelLabel', label),
                  ),
              icon: <CalendarX aria-hidden />,
              onSelect: () => onAsk({ kind: 'one', session }),
              disabled: preview,
              disabledReason: locked,
            },
          ],
        }}
      />
    </DropdownMenu>
  )
}

/** Host and place of a session on one wrapping line. */
function HostAndPlace({ session }: { session: ClientSession }) {
  if (!session.host_name && session.mode !== 'online' && !session.location) return null
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-body">
      {session.host_name && (
        <span className="text-muted-foreground">
          {translate('sessionsWith', { host: session.host_name })}
        </span>
      )}
      <Place session={session} />
    </div>
  )
}

/** The card's top: its date tile, title (and `badge`), the day, time and zone, then host and place. */
function CardHead({
  session,
  badge,
  children,
}: {
  session: ClientSession
  badge: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex gap-4 sm:gap-5">
      <DateTile iso={session.starts_at} zone={session.time_zone} />
      <div className="grid min-w-0 flex-1 content-start gap-1">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <span className="min-w-0 text-title-sm font-medium">{session.title}</span>
          {badge}
        </div>
        <span data-day-time className={cn(metaClass, 'tabular-nums')}>
          {dayAndTime(session)} · {zoneTime(session)}
        </span>
        {children}
        <HostAndPlace session={session} />
      </div>
    </div>
  )
}

/** Below the head, in line with its text from `sm` up (past the tile). */
const cardBody = 'grid gap-3 sm:pl-[4.75rem]'

/** A one-off upcoming session: its date tile, day and time, place, deadline and note, its request, and its actions. */
function SessionCard({
  session,
  onAsk,
}: {
  session: ClientSession
  onAsk: (asking: Asking) => void
}) {
  const deadline = deadlineText(session)
  return (
    <li data-session-card={session.id} className={cn(cardClass, 'grid gap-4 p-5 sm:p-6')}>
      <CardHead session={session} badge={<SessionState status={session.status} />} />
      <div className={cardBody}>
        {deadline && <p className="text-body-sm text-muted-foreground">{deadline}</p>}
        {session.client_note && (
          <p className="text-body-sm text-pretty break-words text-muted-foreground">
            {session.client_note}
          </p>
        )}
        {session.request && <RequestBanner session={session} />}
        <div className="flex flex-wrap items-center gap-2">
          <JoinButton session={session} />
          <DownloadLink
            href={sessionIcsUrl(session.id)}
            label={translate('sessionsAddToCalendarLabel', {
              title: session.title,
              when: when(session),
            })}
            text={translate('sessionsAddToCalendar')}
          />
          {(session.can_reschedule || session.can_cancel) && (
            <SessionMenu session={session} onAsk={onAsk} />
          )}
        </div>
      </div>
    </li>
  )
}

/** A past one-off session: a compact row with a muted tile, its time and how it went. */
function PastRow({ session }: { session: ClientSession }) {
  return (
    <li className="flex items-center gap-3 px-5 py-4 sm:gap-4 sm:px-6">
      <DateTile iso={session.starts_at} zone={session.time_zone} muted compact />
      <div className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-body font-medium">{session.title}</span>
        <span className="text-body-sm text-muted-foreground tabular-nums">
          {when(session)}
          {session.host_name && ` · ${translate('sessionsWith', { host: session.host_name })}`}
        </span>
      </div>
      <SessionState status={session.status} />
    </li>
  )
}

const isCancelled = (session: ClientSession) =>
  session.status === 'cancelled_on_time' ||
  session.status === 'cancelled_late' ||
  session.status === 'declined'

/** One date of a series: its day and time, its status, and its own actions in a "…" menu. */
function DateRow({ session, onAsk }: { session: ClientSession; onAsk?: (asking: Asking) => void }) {
  const cancelled = isCancelled(session)
  const moved = session.original_starts_at
  return (
    <li
      data-exception={cancelled ? 'cancelled' : moved ? 'moved' : undefined}
      className="grid gap-2 px-3 py-2.5"
    >
      <div className="flex items-center gap-x-3">
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span
            // Not cn(): tailwind-merge would drop the type-scale size for the colour.
            className={`text-body tabular-nums ${cancelled ? 'text-muted-foreground' : ''}`}
          >
            {when(session)}
          </span>
          {moved && (
            <span className="text-body-sm text-muted-foreground tabular-nums">
              {translate('sessionsMovedFrom', {
                when: `${formatDay(moved, session.time_zone)}, ${formatClock(moved, session.time_zone)}`,
              })}
            </span>
          )}
        </span>
        <SessionState status={session.status} />
        {onAsk && !cancelled && (
          <span className="flex shrink-0 items-center gap-1.5">
            <JoinButton session={session} size="sm" />
            <SessionMenu session={session} onAsk={onAsk} inSeries />
          </span>
        )}
      </div>
      {session.request && <RequestBanner session={session} />}
    </li>
  )
}

/** A series' own "…" menu: cancel the sessions in a period, or every one still to come. */
function SeriesMenu({
  title,
  onPeriod,
  onSeries,
}: {
  title: string
  onPeriod: () => void
  onSeries: () => void
}) {
  const preview = useIsPreview()
  const locked = preview ? translate('readOnlyPreview') : undefined
  const label = translate('sessionsSeriesMenu', { title })
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="ml-auto" aria-label={label}>
              <Ellipsis aria-hidden />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <ActionMenuContent
        kind="dropdown"
        menu={{
          header: title,
          actions: [
            {
              id: 'cancel-period',
              group: 'edit',
              label: translate('cancelPeriodOpen'),
              icon: <CalendarRange aria-hidden />,
              onSelect: onPeriod,
              disabled: preview,
              disabledReason: locked,
            },
            {
              id: 'cancel-series',
              group: 'danger',
              label: translate('cancelSeriesOpen'),
              icon: <CalendarX aria-hidden />,
              onSelect: onSeries,
              disabled: preview,
              disabledReason: locked,
            },
          ],
        }}
      />
    </DropdownMenu>
  )
}

/** How many dates a series card lists before "Show all". */
const DATES_SHOWN = 5

/** The series' dates, open on an upcoming card and closed on a past row until asked. */
function SeriesDates({
  title,
  sessions,
  onAsk,
}: {
  title: string
  sessions: ClientSession[]
  onAsk?: (asking: Asking) => void
}) {
  const [open, setOpen] = useState(Boolean(onAsk))
  const [all, setAll] = useState(false)
  const id = useId()
  const shown = all ? sessions : sessions.slice(0, DATES_SHOWN)
  return (
    <div className="grid gap-1 border-t pt-3">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="-mx-2 flex w-fit items-center gap-2 rounded-lg px-2 py-1.5 text-left text-body font-medium transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
      >
        <ChevronDown
          aria-hidden
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform duration-200',
            !open && '-rotate-90',
          )}
        />
        {onAsk ? translate('sessionsUpcomingDates') : translate('sessionsDates')}
        <span className="text-muted-foreground tabular-nums">{sessions.length}</span>
      </button>
      {open && (
        <div id={id} className="grid gap-1">
          <ul aria-label={title} className="-mx-3 grid divide-y divide-border/70">
            {shown.map((session) => (
              <DateRow key={session.id} session={session} onAsk={onAsk} />
            ))}
          </ul>
          {sessions.length > DATES_SHOWN && (
            <Button variant="ghost" size="sm" className="w-fit" onClick={() => setAll(!all)}>
              {all
                ? translate('sessionsShowFewer')
                : translate('sessionsShowAll', { count: sessions.length })}
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

/**
 * An upcoming series as one card: its next date as the tile, the day, time and zone, the rule and how many dates
 * are left, host and place (with the meeting link), the whole series for the calendar, then its dates as rows, each
 * with its own state and actions.
 */
function SeriesCard({
  series,
  sessions,
  onAsk,
}: {
  series: ClientSeries
  sessions: ClientSession[]
  onAsk: (asking: Asking) => void
}) {
  const next = sessions.find(isOpen) ?? sessions[0]!
  const cancelRule = cancelRuleText(next)
  const cancellable = sessions.some((s) => s.can_cancel)
  return (
    <li data-series-card={series.id} className={cn(cardClass, 'grid gap-4 p-5 sm:p-6')}>
      <CardHead
        session={next}
        badge={<StatusDot tone="violet">{translate('sessionsSeries')}</StatusDot>}
      >
        <span className="inline-flex items-center gap-1.5 text-body-sm text-muted-foreground">
          <Repeat aria-hidden className="size-3.5 shrink-0" />
          {ruleEvery(series, next)} · {translate('sessionsSeriesLeft', { count: series.left })}
        </span>
      </CardHead>
      <div className={cardBody}>
        {cancelRule && <p className="text-body-sm text-muted-foreground">{cancelRule}</p>}
        {next.client_note && (
          <p className="text-body-sm text-pretty break-words text-muted-foreground">
            {next.client_note}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          <JoinButton session={next} />
          <DownloadLink
            href={seriesIcsUrl(series.id)}
            label={translate('sessionsAddSeriesLabel', { title: next.title })}
            text={translate('sessionsAddSeries')}
          />
          {cancellable && (
            <SeriesMenu
              title={next.title}
              onPeriod={() => onAsk({ kind: 'period' })}
              onSeries={() => onAsk({ kind: 'series', series, title: next.title })}
            />
          )}
        </div>
        <SeriesDates title={next.title} sessions={sessions} onAsk={onAsk} />
      </div>
    </li>
  )
}

/**
 * A past series (or one whose every upcoming date was cancelled) as a row of the past card: the rule, how many
 * sessions it held or that its upcoming dates were all cancelled, and its dates closed until asked.
 */
function PastSeriesRow({
  series,
  sessions,
  cancelled,
}: {
  series: ClientSeries
  sessions: ClientSession[]
  cancelled: boolean
}) {
  const first = sessions[0]!
  return (
    <li data-series-card={series.id} className="flex gap-3 px-5 py-4 sm:gap-4 sm:px-6">
      <span
        aria-hidden
        className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground"
      >
        <Repeat className="size-5" />
      </span>
      <div className="grid min-w-0 flex-1 gap-3">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
          <div className="grid min-w-0 gap-0.5">
            <span className="text-body font-medium">{first.title}</span>
            <span className="text-body-sm text-muted-foreground tabular-nums">
              {ruleText(series, first)} · {zoneTime(first)}
            </span>
            <span className="text-body-sm text-muted-foreground tabular-nums">
              {cancelled
                ? translate('sessionsSeriesAllCancelled')
                : translate('sessionsSeriesSummary', {
                    date: formatDay(series.starts_at, first.time_zone),
                    total: series.total,
                  })}
            </span>
          </div>
          <StatusDot tone="neutral">{translate('sessionsSeries')}</StatusDot>
        </div>
        <SeriesDates title={first.title} sessions={sessions} />
      </div>
    </li>
  )
}

const listQuery = (which: 'upcoming' | 'past') => ({
  queryKey: sessionKeys.list(which),
  queryFn: () => listSessions(which),
})

/** Upcoming sessions as cards, each with its actions. */
function UpcomingList({
  sessions,
  onAsk,
}: {
  sessions: ClientSession[]
  onAsk: (asking: Asking) => void
}) {
  if (sessions.length === 0)
    return (
      <EmptyState icon={CalendarDays} title={translate('sessionsNoneUpcoming')}>
        {translate('sessionsNoneUpcomingText')}
      </EmptyState>
    )
  return (
    <ul className="grid gap-4">
      {groupSessions(sessions).map((group) =>
        group.kind === 'series' ? (
          <SeriesCard
            key={group.series.id}
            series={group.series}
            sessions={group.sessions}
            onAsk={onAsk}
          />
        ) : (
          <SessionCard key={group.session.id} session={group.session} onAsk={onAsk} />
        ),
      )}
    </ul>
  )
}

/** Past sessions as compact rows in one card; first the series whose every upcoming date was cancelled. */
function PastList({ sessions, ended }: { sessions: ClientSession[]; ended: ClientSession[] }) {
  if (sessions.length === 0 && ended.length === 0)
    return <p className={cn(cardClass, metaClass, 'p-5 sm:p-6')}>{translate('sessionsNonePast')}</p>
  const over = new Set(ended.map((s) => s.series?.id))
  return (
    <ul className={cn(cardClass, 'divide-y overflow-hidden')}>
      {groupSessions([...ended, ...sessions]).map((group) =>
        group.kind === 'series' ? (
          <PastSeriesRow
            key={group.series.id}
            series={group.series}
            sessions={group.sessions}
            cancelled={over.has(group.series.id)}
          />
        ) : (
          <PastRow key={group.session.id} session={group.session} />
        ),
      )}
    </ul>
  )
}

/** The header's figure: when the next session is (the tabs count the rest); none while there is none. */
function upcomingFigures(sessions: ClientSession[] = []): KeyFigure[] {
  const next = sessions.find(isOpen)
  if (!next) return []
  return [
    {
      key: 'next',
      label: translate('sessionsNext'),
      value: relativeDay(next.starts_at, next.time_zone),
      caption: formatClock(next.starts_at, next.time_zone),
    },
  ]
}

type Tab = 'upcoming' | 'past'

export function PortalSessions() {
  const supplier = useSupplier()
  const [asking, setAsking] = useState<Asking | null>(null)
  const [tab, setTab] = useState<Tab>('upcoming')
  const participant = usePortalParticipant()
  const upcoming = useQuery(listQuery('upcoming'))
  const past = useQuery(listQuery('past'))
  const cancellable = upcoming.data?.some((s) => s.can_cancel) === true
  const booking = useQuery({
    queryKey: sessionKeys.booking,
    queryFn: getBooking,
    retry: false,
    enabled: !participant,
  })
  const split = splitUpcoming(upcoming.data ?? [])
  const query = tab === 'upcoming' ? upcoming : past

  const body = () => {
    if (query.isPending) return <Loader label={translate('sessionsLoading')} className="min-h-40" />
    if (query.error)
      return (
        <div className={cn(cardClass, 'p-5 sm:p-6')}>
          <RetryAlert what={translate('sessionsYour')} onRetry={() => void query.refetch()} />
        </div>
      )
    return tab === 'upcoming' ? (
      <UpcomingList sessions={split.upcoming} onAsk={setAsking} />
    ) : (
      <PastList sessions={past.data ?? []} ended={split.ended} />
    )
  }

  return (
    <div className="grid gap-6 sm:gap-8">
      <PageHeader
        title={translate('sessions')}
        figures={upcomingFigures(upcoming.data)}
        action={
          !participant &&
          booking.data?.mode === 'clients' && (
            <Button asChild>
              <Link href={scoped('/book')}>
                <Plus aria-hidden />
                {translate('sessionsBook')}
              </Link>
            </Button>
          )
        }
      >
        {translate('sessionsIntro', { supplier })}
      </PageHeader>
      <div className="grid gap-4">
        <ListTabs
          value={tab}
          onChange={setTab}
          tabs={[
            {
              key: 'upcoming',
              label: translate('sessionsUpcoming'),
              count: groupSessions(split.upcoming).length,
            },
            {
              key: 'past',
              label: translate('sessionsPast'),
              count: groupSessions([...split.ended, ...(past.data ?? [])]).length,
            },
          ]}
          action={
            tab === 'upcoming' &&
            cancellable && (
              <PreviewLock>
                <Button variant="outline" onClick={() => setAsking({ kind: 'period' })}>
                  <CalendarRange aria-hidden />
                  {translate('cancelPeriodOpen')}
                </Button>
              </PreviewLock>
            )
          }
        >
          {body()}
        </ListTabs>
      </div>
      {asking && asking.kind !== 'reschedule' && (
        <CancelSessionsDialog
          ask={asking}
          upcoming={upcoming.data ?? []}
          supplier={supplier}
          onClose={() => setAsking(null)}
        />
      )}
      {asking?.kind === 'reschedule' && (
        <RescheduleDialog session={asking.session} onClose={() => setAsking(null)} />
      )}
    </div>
  )
}

/** The upcoming list, shared by the overview's cards (one request). */
export const useUpcomingSessions = () =>
  useQuery({
    queryKey: sessionKeys.list('upcoming'),
    queryFn: () => listSessions('upcoming'),
    retry: false,
  })
