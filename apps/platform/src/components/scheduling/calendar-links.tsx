'use client'
import { Button } from '@helvetly/ui/components/button'
import { Checkbox } from '@helvetly/ui/components/checkbox'
import { Combobox, inputClass } from '@helvetly/ui/components/combobox'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@helvetly/ui/components/dialog'
import { FormField } from '@helvetly/ui/components/form-field'
import { HelpPopover } from '@helvetly/ui/components/help-popover'
import { Popover, PopoverContent, PopoverTrigger } from '@helvetly/ui/components/popover'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { cn } from '@helvetly/ui/lib/utils'
import { CalendarSearch, ChevronsUpDown, EyeOff, Link2 } from 'lucide-react'
import { useId, useState } from 'react'
import { toast } from 'sonner'

import { useFeatureLock } from '@/components/billing/feature-lock'
import { ClientSearch } from '@/components/invoices/client-search'
import { useClientEngagements } from '@/lib/engagements'
import { translate } from '@/lib/i18n'
import { useCan } from '@/lib/permissions'
import {
  changeErrorMessage,
  matchSummary,
  schedulingApi,
  useCalendarMatches,
  useSchedulingWrite,
  type BusyLink,
  type CalendarMatch,
  type Person,
} from '@/lib/scheduling'
import { getWorkspaceTimezone } from '@/lib/timezone'

import { Choices } from './bits'

/** The client's running engagements and the chosen one, prefilled while exactly one is active. */
function useEngagementChoice(clientId: string) {
  const engagements = useClientEngagements(clientId)
  const [chosen, setChosen] = useState<string | null>(null)
  const options = (engagements.data ?? []).filter(
    (entry) => entry.status === 'active' || entry.status === 'scheduled',
  )
  const active = options.filter((entry) => entry.status === 'active')
  const only = active.length === 1 ? active[0]?.id : undefined
  return { options, value: chosen ?? only ?? '', set: setChosen }
}

function EngagementField({ choice }: { choice: ReturnType<typeof useEngagementChoice> }) {
  const id = useId()
  if (choice.options.length === 0) return null
  return (
    <FormField id={id} label={translate('schedEngagement')}>
      <Combobox
        id={id}
        value={choice.value}
        options={choice.options.map((entry) => ({
          value: entry.id,
          label: `#${entry.number} ${entry.title}`,
        }))}
        onChange={choice.set}
        onClear={() => choice.set('')}
        clearLabel={translate('schedClearEngagement')}
        placeholder={translate('schedNoEngagement')}
      />
    </FormField>
  )
}

/** "No email goes to the client." with the why behind a help icon. */
function NoEmailNote() {
  return (
    <p className="flex items-center gap-1.5 text-body-sm text-muted-foreground">
      {translate('schedLinkNoEmailShort')}
      <HelpPopover label={translate('schedLinkAbout')} title={translate('schedLinkAbout')}>
        <p className="text-muted-foreground">{translate('schedLinkNoEmail')}</p>
      </HelpPopover>
    </p>
  )
}

/**
 * One imported event becomes a session: the client (Helvetly's guess first), an optional engagement and, for a
 * recurring event, this one or the whole series. What it becomes is read from the group (`calendar-matches?key=`).
 */
export function LinkEventDialog({
  link,
  zone,
  onClose,
}: {
  link: BusyLink
  zone: string
  onClose: () => void
}) {
  const suggested = link.suggested_client
  const [client, setClient] = useState<Person | null>(
    suggested ? { id: suggested.id, name: suggested.name } : null,
  )
  const [picking, setPicking] = useState(false)
  const [whole, setWhole] = useState(link.series_key !== null)
  const engagement = useEngagementChoice(client?.id ?? '')
  const key = whole && link.series_key ? link.series_key : link.event_key
  const group = useCalendarMatches({ key }).data?.[0]
  const participant = client && suggested?.id === client.id ? suggested.participant : null
  const save = useSchedulingWrite(schedulingApi.linkCalendar)
  const clientId = useId()

  const submit = () =>
    client &&
    save.mutate(
      {
        key,
        client_id: client.id,
        engagement_id: engagement.value || null,
        participant_contact_id: participant?.id ?? null,
      },
      {
        onSuccess: (result) => {
          toast.success(translate('schedLinked', { count: result.sessions }))
          onClose()
        },
        onError: (error) => toast.error(changeErrorMessage(error)),
      },
    )

  return (
    <Dialog open onOpenChange={(open) => !open && !save.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{translate('schedLinkEventTitle')}</DialogTitle>
          <DialogDescription>{translate('schedLinkEventText')}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <FormField id={clientId} label={translate('client')}>
            <Popover open={picking} onOpenChange={setPicking}>
              <PopoverTrigger asChild>
                <Button
                  id={clientId}
                  type="button"
                  variant="ghost"
                  className={cn(inputClass, 'justify-between text-left font-normal')}
                >
                  <span className={cn('truncate', !client && 'text-muted-foreground')}>
                    {client?.name ?? translate('schedChooseClientPlaceholder')}
                  </span>
                  <ChevronsUpDown className="text-muted-foreground" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="start" className="w-80 p-0">
                <ClientSearch
                  selectedId={client?.id ?? null}
                  onSelect={(picked) => {
                    setPicking(false)
                    setClient({ id: picked.id, name: picked.name })
                    engagement.set(null)
                  }}
                />
              </PopoverContent>
            </Popover>
          </FormField>
          {client && <EngagementField choice={engagement} />}
          {link.series_key && (
            <Choices
              label={translate('schedLinkWhich')}
              value={whole ? 'series' : 'event'}
              options={[
                { value: 'event', label: translate('schedLinkOnlyThis') },
                {
                  value: 'series',
                  label: translate('schedLinkWholeSeries', { count: link.series_count }),
                },
              ]}
              onChange={(value) => setWhole(value === 'series')}
            />
          )}
          {group && (
            <div className="grid gap-1 rounded-lg bg-muted/60 px-3 py-2.5 text-body-sm">
              <span>{matchSummary(group, zone)}</span>
              {group.recurring && !group.repeats && (
                <span className="text-muted-foreground">{translate('schedLinkNoPattern')}</span>
              )}
            </div>
          )}
          <NoEmailNote />
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={save.isPending}>
            {translate('cancel')}
          </Button>
          <Button type="button" onClick={submit} disabled={!client || save.isPending}>
            {save.isPending ? translate('saving') : translate('schedLinkConnect')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * "We found 12 events in your calendar that look like Fatima Umer's sessions": a quiet row while the person's own
 * calendar has events matched to this client, opening a review that turns the ticked ones into sessions.
 * Nothing at all while there are none, or the person may not schedule.
 */
export function CalendarSuggestions({
  client,
  engagement,
  className,
}: {
  client: Person
  /** Sessions go to this engagement; without one the review offers the client's. */
  engagement?: { id: string }
  className?: string
}) {
  const lock = useFeatureLock('scheduling')
  const canWrite = useCan('write:scheduling') && !lock
  const matches = useCalendarMatches({ client_id: client.id }, canWrite)
  const [open, setOpen] = useState(false)
  const list = matches.data ?? []
  if (!canWrite || (list.length === 0 && !open)) return null
  const total = list.reduce((sum, match) => sum + match.count, 0)
  return (
    <>
      {list.length > 0 && (
        <div
          data-slot="calendar-suggestions"
          className={cn(
            'flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-muted/60 px-3 py-2 text-body-sm',
            className,
          )}
        >
          <CalendarSearch aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 text-muted-foreground">
            {translate('schedFoundEvents', { count: total, name: client.name })}
          </span>
          <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
            <Link2 />
            {translate('schedConnectExisting')}
          </Button>
        </div>
      )}
      {open && (
        <ReviewDialog
          client={client}
          engagement={engagement}
          matches={list}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

function ReviewDialog({
  client,
  engagement,
  matches,
  onClose,
}: {
  client: Person
  engagement?: { id: string }
  matches: CalendarMatch[]
  onClose: () => void
}) {
  const zone = getWorkspaceTimezone()
  const [unchecked, setUnchecked] = useState<ReadonlySet<string>>(new Set())
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  // With a fixed engagement no list is needed: an empty id reads nothing.
  const choice = useEngagementChoice(engagement ? '' : client.id)
  const save = useSchedulingWrite(schedulingApi.linkCalendar)
  const dismiss = useSchedulingWrite(schedulingApi.dismissMatch)
  const picked = matches.filter((match) => !unchecked.has(match.key))
  const running = progress !== null
  const toggle = (key: string) =>
    setUnchecked((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })

  // One group at a time, so a plan limit or a gone event stops only its own group.
  const connect = async () => {
    const added: number[] = []
    const failed: string[] = []
    await picked.reduce<Promise<void>>(
      (done, match, index) =>
        done.then(async () => {
          setProgress({ done: index + 1, total: picked.length })
          try {
            const result = await save.mutateAsync({
              key: match.key,
              client_id: client.id,
              engagement_id: engagement?.id ?? (choice.value || null),
              participant_contact_id: match.participant?.id ?? null,
            })
            added.push(result.sessions)
          } catch {
            failed.push(match.title)
          }
        }),
      Promise.resolve(),
    )
    setProgress(null)
    const sessions = added.reduce((sum, count) => sum + count, 0)
    if (sessions > 0) toast.success(translate('schedLinked', { count: sessions }))
    if (failed.length > 0)
      toast.error(translate('schedConnectFailed', { titles: failed.join(', ') }))
    else onClose()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !running && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{translate('schedConnectExisting')}</DialogTitle>
          <DialogDescription>
            {translate('schedConnectExistingText', { name: client.name })}
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-4">
          <ul className="grid max-h-80 gap-2 overflow-y-auto" data-slot="calendar-matches">
            {matches.map((match) => {
              const id = `match-${match.key}`
              return (
                <li
                  key={match.key}
                  className="flex items-center gap-3 rounded-lg border px-3 py-2 transition-colors hover:bg-muted/40"
                >
                  <Checkbox
                    id={id}
                    checked={!unchecked.has(match.key)}
                    onCheckedChange={() => toggle(match.key)}
                    disabled={running}
                  />
                  <label htmlFor={id} className="grid min-w-0 flex-1 cursor-pointer gap-0.5">
                    <span className="truncate text-body-sm font-medium">{match.title}</span>
                    <span className="truncate text-caption text-muted-foreground">
                      {match.calendar} · {matchSummary(match, zone)}
                      {match.participant && ` · ${match.participant.name}`}
                    </span>
                  </label>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`${translate('schedNotASession')}: ${match.title}`}
                        disabled={running || dismiss.isPending}
                        onClick={() => dismiss.mutate(match.key)}
                        className="text-muted-foreground"
                      >
                        <EyeOff />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>{translate('schedNotASession')}</TooltipContent>
                  </Tooltip>
                </li>
              )
            })}
          </ul>
          {!engagement && <EngagementField choice={choice} />}
          <NoEmailNote />
        </div>
        <DialogFooter>
          <Button type="button" variant="ghost" onClick={onClose} disabled={running}>
            {translate('cancel')}
          </Button>
          <Button
            type="button"
            onClick={() => void connect()}
            disabled={running || picked.length === 0}
          >
            {progress
              ? translate('schedConnecting', progress)
              : translate('schedConnectCount', {
                  count: picked.reduce((sum, match) => sum + match.count, 0),
                })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
