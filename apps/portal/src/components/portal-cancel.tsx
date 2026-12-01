'use client'
import { Badge } from '@helvetly/ui/components/badge'
import { Button } from '@helvetly/ui/components/button'
import { Callout } from '@helvetly/ui/components/callout'
import { Checkbox } from '@helvetly/ui/components/checkbox'
import { ChoiceCards } from '@helvetly/ui/components/choice-cards'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@helvetly/ui/components/dialog'
import { FormField } from '@helvetly/ui/components/form-field'
import { InlineError } from '@helvetly/ui/components/inline-error'
import { Input } from '@helvetly/ui/components/input'
import { Textarea } from '@helvetly/ui/components/textarea'
import { errorMessage } from '@helvetly/ui/lib/http'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarPlus, CalendarX, LoaderCircle } from 'lucide-react'
import { useRef, useState } from 'react'
import { toast } from 'sonner'

import { translate } from '@/lib/i18n'
import {
  browserZone,
  cancelSessions,
  civilDay,
  formatClock,
  formatDay,
  formatSpan,
  isLateNow,
  lateCounts,
  sessionKeys,
  type ClientSeries,
  type ClientSession,
  type MakeUp,
} from '@/lib/scheduling'

/** What the client asked to cancel: one session, the rest of a series, or the sessions in a period. */
export type CancelAsk =
  | { kind: 'one'; session: ClientSession }
  | { kind: 'series'; series: ClientSeries; title: string }
  | { kind: 'period' }

/** The API's limit on the reason. */
const REASON_MAX = 500
/** A period starts today and spans four weeks until the client picks other dates. */
const PERIOD_DAYS = 28

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

const when = (session: ClientSession) =>
  formatSpan(session.starts_at, session.ends_at, session.time_zone)

/** The sessions the ask is about, of those the client may still cancel. */
function sessionsOf(ask: CancelAsk, upcoming: ClientSession[], from: string, to: string) {
  const open = upcoming.filter((s) => s.can_cancel)
  switch (ask.kind) {
    case 'one':
      return [ask.session]
    case 'series':
      return open.filter((s) => s.series?.id === ask.series.id)
    case 'period':
      return open.filter((s) => {
        const day = civilDay(s.starts_at, s.time_zone)
        return day >= from && day <= to
      })
  }
}

function useCancelPreview(ids: string[]) {
  return useQuery({
    queryKey: ['portal', 'cancel-preview', ids],
    queryFn: () => cancelSessions({ ids, reason: '', makeUp: true, dryRun: true }),
    enabled: ids.length > 0,
    retry: false,
  })
}

function SessionRow({
  session,
  checked,
  onCheck,
}: {
  session: ClientSession
  checked?: boolean
  onCheck?: (checked: boolean) => void
}) {
  const late = isLateNow(session)
  const id = `cancel-${session.id}`
  return (
    <li className="flex items-center gap-3 px-3 py-2">
      {onCheck && (
        <Checkbox id={id} checked={checked} onCheckedChange={(value) => onCheck(value === true)} />
      )}
      <label htmlFor={onCheck ? id : undefined} className="grid min-w-0 flex-1 leading-tight">
        <span className="text-body-sm font-medium tabular-nums">{when(session)}</span>
        <span className="truncate text-caption text-muted-foreground">{session.title}</span>
      </label>
      <Badge tone={late ? 'amber' : 'green'}>
        {late ? translate('cancelLateBadge') : translate('cancelFreeBadge')}
      </Badge>
    </li>
  )
}

/** The client's choice for the sessions of series that move to their end by default: move them, or just cancel. */
function MakeUpChoice({
  makeUps,
  moves,
  onMoves,
  supplier,
  zone,
}: {
  makeUps: MakeUp[]
  zone: string
  moves: boolean
  onMoves: (moves: boolean) => void
  supplier: string
}) {
  return (
    <div className="grid gap-1.5">
      <span className="text-body-sm font-medium">{translate('cancelOutcome')}</span>
      <ChoiceCards
        label={translate('cancelOutcome')}
        value={moves ? 'move_to_end' : 'cancel'}
        onChange={(value) => onMoves(value === 'move_to_end')}
        options={[
          {
            value: 'move_to_end',
            icon: CalendarPlus,
            title: translate('cancelMakeUp', { count: Math.max(makeUps.length, 1) }),
            text:
              makeUps.length === 0 ? (
                translate('cancelMakeUpText')
              ) : (
                <ul
                  aria-label={translate('cancelMakeUpDates')}
                  className="grid max-h-32 gap-0.5 overflow-y-auto tabular-nums"
                >
                  {makeUps.map((m) => (
                    <li key={`${m.series_id}-${m.starts_at}`}>
                      {formatDay(m.starts_at, zone)}, {formatClock(m.starts_at, zone)}
                      {m.pending && ` · ${translate('cancelMakeUpPending', { supplier })}`}
                    </li>
                  ))}
                </ul>
              ),
          },
          {
            value: 'cancel',
            icon: CalendarX,
            title: translate('cancelJustCancel', { count: Math.max(makeUps.length, 1) }),
            text: translate('cancelJustCancelText'),
          },
        ]}
      />
    </div>
  )
}

/**
 * One dialog for every cancellation: the sessions (each free or late by the policy; a series' or a period's can be
 * unticked), a reason the business reads, and, where the cancellation policy moves them to the end of their series, a
 * choice between that (preselected) and just cancelling.
 */
export function CancelSessionsDialog({
  ask,
  upcoming,
  supplier,
  onClose,
}: {
  ask: CancelAsk
  upcoming: ClientSession[]
  supplier: string
  onClose: () => void
}) {
  const queryClient = useQueryClient()
  const [today] = useState(() => civilDay(new Date().toISOString(), browserZone()))
  const [from, setFrom] = useState(today)
  const [to, setTo] = useState(addDays(today, PERIOD_DAYS))
  const [unticked, setUnticked] = useState<ReadonlySet<string>>(new Set())
  const [reason, setReason] = useState('')
  const [makeUp, setMakeUp] = useState(true)
  const [error, setError] = useState('')
  const [reasonError, setReasonError] = useState('')
  const reasonRef = useRef<HTMLTextAreaElement>(null)

  const shown = sessionsOf(ask, upcoming, from, to)
  const chosen = shown.filter((s) => !unticked.has(s.id))
  const ids = chosen.map((s) => s.id).toSorted()
  const preview = useCancelPreview(ids)
  const offered = preview.data?.make_up_offered === true
  const late = chosen.filter((s) => isLateNow(s))
  const counts = late.some((s) => lateCounts(s, 'cancel'))

  const send = useMutation({
    mutationFn: () => cancelSessions({ ids, reason, makeUp: offered && makeUp }),
    onSuccess: (result) => {
      const cancelled = result.sessions.filter((s) => s.result === 'cancelled').length
      const requested = result.sessions.filter((s) => s.result === 'requested').length
      toast.success(
        [
          cancelled > 0 && translate('cancelDone', { count: cancelled }),
          requested > 0 && translate('cancelSent', { count: requested, supplier }),
        ]
          .filter(Boolean)
          .join(' ') || translate('cancelNothing'),
      )
      void queryClient.invalidateQueries({ queryKey: sessionKeys.all })
      onClose()
    },
    onError: (failure) => setError(errorMessage(failure)),
  })

  const tick = (id: string, on: boolean) => {
    const next = new Set(unticked)
    if (on) next.delete(id)
    else next.add(id)
    setUnticked(next)
  }
  const quick = (text: string) => {
    setReason(text)
    setReasonError('')
    if (!text) reasonRef.current?.focus()
  }

  const title =
    ask.kind === 'one'
      ? translate('sessionsCancelTitle', { title: ask.session.title })
      : ask.kind === 'series'
        ? translate('cancelSeriesTitle', { title: ask.title })
        : translate('cancelPeriodTitle')
  const description =
    ask.kind === 'one'
      ? when(ask.session)
      : ask.kind === 'series'
        ? translate('cancelSeriesText')
        : translate('cancelPeriodText')

  return (
    <Dialog open onOpenChange={(open) => !open && !send.isPending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form
          noValidate
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault()
            setError('')
            if (!reason.trim()) {
              setReasonError(translate('cancelReasonRequired'))
              reasonRef.current?.focus()
              return
            }
            send.mutate()
          }}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>

          {ask.kind === 'period' && (
            <div className="grid grid-cols-2 gap-3">
              <FormField id="cancel-from" label={translate('cancelFrom')}>
                <Input
                  id="cancel-from"
                  type="date"
                  value={from}
                  min={today}
                  onChange={(event) => setFrom(event.target.value)}
                />
              </FormField>
              <FormField id="cancel-to" label={translate('cancelTo')}>
                <Input
                  id="cancel-to"
                  type="date"
                  value={to}
                  min={from}
                  onChange={(event) => setTo(event.target.value)}
                />
              </FormField>
            </div>
          )}

          {ask.kind === 'one' && (
            <ul className="grid rounded-lg ring-1 ring-border">
              <SessionRow session={ask.session} />
            </ul>
          )}
          {ask.kind !== 'one' &&
            (shown.length === 0 ? (
              <p className="rounded-lg bg-muted/50 px-3 py-4 text-center text-body-sm text-muted-foreground">
                {translate('cancelNoneInPeriod')}
              </p>
            ) : (
              <div className="grid gap-1.5">
                <p className="text-body-sm text-muted-foreground">
                  {translate('cancelChosen', { count: chosen.length, total: shown.length })}
                </p>
                <ul
                  aria-label={translate('cancelSessionsList')}
                  className="grid max-h-64 divide-y divide-border/60 overflow-y-auto rounded-lg ring-1 ring-border"
                >
                  {shown.map((session) => (
                    <SessionRow
                      key={session.id}
                      session={session}
                      checked={!unticked.has(session.id)}
                      onCheck={(on) => tick(session.id, on)}
                    />
                  ))}
                </ul>
              </div>
            ))}

          {late.length > 0 ? (
            <Callout tone="warning" title={translate('cancelLateTitle', { count: late.length })}>
              {translate('cancelLateText', { count: late.length, supplier })}{' '}
              {counts && (
                <strong className="font-medium">
                  {translate('cancelCountsWarning', { count: late.length })}
                </strong>
              )}
            </Callout>
          ) : (
            chosen.length > 0 && (
              <p className="text-body-sm text-pretty text-muted-foreground">
                {translate('cancelAllFree', { count: chosen.length })}
              </p>
            )
          )}

          <FormField
            id="cancel-reason"
            label={translate('cancelReason')}
            hint={translate('cancelReasonHint', { supplier })}
            error={reasonError}
            required
          >
            <div className="grid gap-2">
              <fieldset
                className="m-0 flex min-w-0 flex-wrap gap-1.5 border-0 p-0"
                aria-label={translate('cancelQuickReasons')}
              >
                {[translate('cancelReasonIllness'), translate('cancelReasonHoliday')].map(
                  (text) => (
                    <Button
                      key={text}
                      type="button"
                      size="sm"
                      variant="outline"
                      aria-pressed={reason === text}
                      onClick={() => quick(text)}
                    >
                      {text}
                    </Button>
                  ),
                )}
                <Button type="button" size="sm" variant="outline" onClick={() => quick('')}>
                  {translate('cancelReasonOther')}
                </Button>
              </fieldset>
              <Textarea
                id="cancel-reason"
                ref={reasonRef}
                value={reason}
                maxLength={REASON_MAX}
                aria-invalid={reasonError ? true : undefined}
                disabled={send.isPending}
                onChange={(event) => {
                  setReason(event.target.value)
                  setReasonError('')
                }}
              />
            </div>
          </FormField>

          {offered && preview.data && (
            <MakeUpChoice
              makeUps={preview.data.make_ups}
              moves={makeUp}
              onMoves={setMakeUp}
              supplier={supplier}
              zone={chosen[0]?.time_zone ?? browserZone()}
            />
          )}

          {error && <InlineError>{error}</InlineError>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={send.isPending}>
              {translate('cancelKeep', { count: Math.max(chosen.length, 1) })}
            </Button>
            <Button
              type="submit"
              variant="destructive"
              disabled={send.isPending || chosen.length === 0}
            >
              {send.isPending ? (
                <LoaderCircle aria-hidden className="animate-spin motion-reduce:animate-none" />
              ) : (
                <CalendarX aria-hidden />
              )}
              {send.isPending
                ? translate('sessionsSending')
                : translate('cancelSubmit', { count: chosen.length })}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
