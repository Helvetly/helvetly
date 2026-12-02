'use client'
import { ActionMenuContent } from '@helvetly/ui/components/action-menu'
import { Badge } from '@helvetly/ui/components/badge'
import { Button } from '@helvetly/ui/components/button'
import { Callout } from '@helvetly/ui/components/callout'
import { Checkbox } from '@helvetly/ui/components/checkbox'
import { Combobox } from '@helvetly/ui/components/combobox'
import { ConfirmDialog } from '@helvetly/ui/components/confirm-dialog'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@helvetly/ui/components/dialog'
import { DropdownMenu, DropdownMenuTrigger } from '@helvetly/ui/components/dropdown-menu'
import { FormField, HelpTip } from '@helvetly/ui/components/form-field'
import { Loader } from '@helvetly/ui/components/loader'
import { Switch } from '@helvetly/ui/components/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { TruncatedText } from '@helvetly/ui/components/truncated-text'
import { CalendarSync, Lock, MoreHorizontal, RefreshCw, Unplug } from 'lucide-react'
import Link from 'next/link'
import { useEffect, useState, type ReactNode } from 'react'
import { toast } from 'sonner'

import { toastError } from '@/components/billing/upgrade-prompt'
import { Bold } from '@/components/i18n/bold'
import { SettingsEmpty, SettingsRow, SettingsSection } from '@/components/settings/layout'
import { ApiError, errorMessage } from '@/lib/api'
import { useLockedFeature } from '@/lib/billing'
import { translate } from '@/lib/i18n'
import { useCalendarCheck } from '@/lib/scheduling'
import {
  useCalendars,
  useConnectZoom,
  useDisconnectCalendar,
  useDisconnectZoom,
  usePatchCalendar,
  useSyncCalendar,
  syncedAgo,
  type Connection,
  type Connections,
  type Provider,
} from '@/lib/scheduling-settings'

import { GoogleCalendarMark, OutlookMark, ZoomMark } from './calendar-marks'
import { CalendarFeed } from './calendars-feed'
import { WeeklyHours } from './calendars-hours'

const PROVIDER_NAME: Record<Provider, () => string> = {
  google: () => translate('schedulingSettingsGoogleCalendar'),
  microsoft: () => translate('schedulingSettingsMicrosoftCalendar'),
}

const PROVIDER_MARK: Record<Provider, () => ReactNode> = {
  google: () => <GoogleCalendarMark />,
  microsoft: () => <OutlookMark />,
}

const CALLBACK_ERRORS: Record<string, () => string> = {
  cancelled: () => translate('schedulingSettingsConnectCancelled'),
  scopes_missing: () => translate('schedulingSettingsConnectScopesMissing'),
  account_in_use: () => translate('schedulingSettingsConnectAccountInUse'),
}

const ZOOM_ERRORS: Record<string, () => string> = {
  cancelled: () => translate('schedulingSettingsConnectCancelled'),
  scopes_missing: () => translate('schedulingSettingsZoomScopesMissing'),
  already_connected: () => translate('schedulingSettingsZoomOtherAccount'),
}

/**
 * What the provider's redirect says (`?calendar=connected`, `?calendar_error=<code>`, `?zoom=connected`,
 * `?zoom_error=<code>`), as a toast; the address is then cleaned. A Zoom connect opened in a window of its own
 * (`popup=1`) closes it instead: the page that opened it reads the connection again.
 */
export function useCalendarCallbackToast() {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const zoomError = params.get('zoom_error')
    const zoomDone = params.get('zoom') === 'connected' || zoomError !== null
    if (zoomDone && !zoomError && params.get('popup') === '1' && window.opener) {
      window.close()
      return
    }
    const error = params.get('calendar_error')
    if (params.get('calendar') !== 'connected' && !error && !zoomDone) return
    if (zoomError !== null)
      toast.error((ZOOM_ERRORS[zoomError] ?? (() => translate('schedulingSettingsZoomFailed')))())
    else if (zoomDone) toast.success(translate('schedulingSettingsZoomConnected'))
    else if (error)
      toast.error(
        (CALLBACK_ERRORS[error] ?? (() => translate('schedulingSettingsConnectFailed')))(),
      )
    else toast.success(translate('schedulingSettingsConnected'))
    for (const key of ['calendar', 'calendar_error', 'zoom', 'zoom_error', 'popup'])
      params.delete(key)
    const rest = params.toString()
    window.history.replaceState(
      null,
      '',
      `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`,
    )
  }, [])
}

/** Settings → Scheduling, your own part: the person's calendar connections, iCal feed and weekly hours in this workspace. */
export function Calendars({ userId }: { userId: string }) {
  useCalendarCallbackToast()
  useCalendarCheck()
  const calendars = useCalendars()
  // Free schedules sessions without Google or Microsoft calendars or the iCal feed (the API refuses both).
  const locked = useLockedFeature('calendar_sync')
  // Scheduling off for the plan, the role or the instance: the page has no such section.
  if (calendars.error instanceof ApiError && [402, 403, 404].includes(calendars.error.status))
    return null
  return (
    <>
      <SettingsSection
        id="calendars"
        icon={CalendarSync}
        title={translate('schedulingSettingsCalendars')}
        description={translate('schedulingSettingsCalendarsDescription')}
      >
        {locked?.plan && (
          <Callout
            className="mb-4 max-w-[var(--settings-form,44rem)]"
            icon={Lock}
            actions={
              <Button asChild size="sm" variant="outline">
                <Link href="/settings/billing/plans">{translate('seePlans')}</Link>
              </Button>
            }
          >
            <Bold text={translate('calendarSyncComesWithThePlan', { name: locked.plan.name })} />{' '}
            {translate('calendarSyncSessionsOnEveryPlan')}
          </Callout>
        )}
        {calendars.error ? (
          <p className="text-body text-muted-foreground">{errorMessage(calendars.error)}</p>
        ) : !calendars.data ? (
          <Loader className="min-h-24" />
        ) : (
          <Providers
            providers={calendars.data.providers}
            connections={calendars.data.data}
            zoom={calendars.data.zoom}
            locked={!!locked}
          />
        )}
      </SettingsSection>
      <CalendarFeed locked={!!locked} />
      <WeeklyHours userId={userId} />
    </>
  )
}

const connectHref = (provider: Provider) => `/api/v1/scheduling/calendars/${provider}/connect`

function Providers({
  providers,
  connections,
  zoom,
  locked,
}: {
  providers: Provider[]
  connections: Connection[]
  zoom: Connections['zoom']
  locked: boolean
}) {
  if (providers.length === 0 && connections.length === 0 && !zoom)
    return (
      <SettingsEmpty icon={<CalendarSync />} title={translate('schedulingSettingsNoProviders')}>
        {translate('schedulingSettingsNoProvidersBody')}
      </SettingsEmpty>
    )
  const open = providers.filter(
    (provider) => !connections.some((connection) => connection.provider === provider),
  )
  return (
    <div className="grid max-w-[var(--settings-form,44rem)] gap-4">
      {connections.map((connection) => (
        <ConnectionCard key={connection.id} connection={connection} />
      ))}
      {open.length > 0 && (
        <ul className="grid divide-y rounded-xl border px-4">
          {open.map((provider) => (
            <SettingsRow
              key={provider}
              icon={PROVIDER_MARK[provider]()}
              title={PROVIDER_NAME[provider]()}
              meta={translate('schedulingSettingsNotConnected')}
            >
              {locked ? (
                <Button variant="outline" disabled>
                  {translate('schedulingSettingsConnect')}
                </Button>
              ) : (
                <Button asChild variant="outline">
                  {/* A full page load: the provider's consent screen follows. */}
                  <a href={connectHref(provider)}>{translate('schedulingSettingsConnect')}</a>
                </Button>
              )}
            </SettingsRow>
          ))}
        </ul>
      )}
      {zoom && (
        <ul className="grid divide-y rounded-xl border px-4">
          <ZoomRow connection={zoom.connection} locked={locked} />
        </ul>
      )}
    </div>
  )
}

/** The member's Zoom account: it makes the meetings of their Zoom sessions. Connect opens Zoom in a window of its own. */
function ZoomRow({
  connection,
  locked,
}: {
  connection: NonNullable<Connections['zoom']>['connection']
  locked: boolean
}) {
  const connect = useConnectZoom()
  const disconnect = useDisconnectZoom()
  const [confirming, setConfirming] = useState(false)
  const active = connection?.status === 'active'
  return (
    <>
      <SettingsRow
        icon={<ZoomMark />}
        title={
          <>
            {translate('schedulingSettingsMeetingZoom')}
            <HelpTip label={translate('schedulingSettingsMeetingZoom')}>
              {translate('schedulingSettingsZoomHelp')}
            </HelpTip>
          </>
        }
        meta={
          !connection ? (
            translate('schedulingSettingsNotConnected')
          ) : active ? (
            <TruncatedText>{connection.account_email}</TruncatedText>
          ) : (
            <span role="alert" className="text-destructive">
              {translate('schedulingSettingsZoomRevoked')}
            </span>
          )
        }
      >
        {active ? (
          <Button
            variant="outline"
            disabled={disconnect.isPending}
            onClick={() => setConfirming(true)}
          >
            {translate('schedulingSettingsDisconnect')}
          </Button>
        ) : (
          <Button variant="outline" disabled={locked} onClick={connect}>
            {connection
              ? translate('schedulingSettingsReconnect')
              : translate('schedulingSettingsConnect')}
          </Button>
        )}
      </SettingsRow>
      {confirming && (
        <ConfirmDialog
          tone="destructive"
          title={translate('schedulingSettingsZoomDisconnectTitle')}
          body={translate('schedulingSettingsZoomDisconnectBody')}
          confirmLabel={translate('schedulingSettingsDisconnect')}
          cancelLabel={translate('cancel')}
          confirmIcon={<Unplug />}
          onDecide={(approved) => {
            setConfirming(false)
            if (approved)
              disconnect.mutate(undefined, {
                onSuccess: () => toast.success(translate('schedulingSettingsZoomDisconnected')),
                onError: toastError,
              })
          }}
        />
      )}
    </>
  )
}

/** The calendar's own colour as a dot, or a neutral one when the provider gave none. */
function CalendarDot({ color }: { color?: string | null }) {
  return (
    <span
      aria-hidden
      data-slot="calendar-dot"
      className="size-2.5 shrink-0 rounded-full bg-muted-foreground/40"
      style={color ? { backgroundColor: color } : undefined}
    />
  )
}

function ConnectionStatus({ connection }: { connection: Connection }) {
  if (connection.status === 'active')
    return (
      <span className="flex items-center gap-1.5 text-body-sm text-muted-foreground">
        <span
          aria-hidden
          className={
            connection.last_synced_at
              ? 'size-2 rounded-full bg-success-solid'
              : 'size-2 rounded-full bg-muted-foreground/40'
          }
        />
        {connection.last_synced_at
          ? translate('schedulingSettingsSynced', { time: syncedAgo(connection.last_synced_at) })
          : translate('schedulingSettingsNeverSynced')}
      </span>
    )
  return (
    <span role="alert" className="flex items-center gap-1.5 text-body-sm text-destructive">
      <span aria-hidden className="size-2 shrink-0 rounded-full bg-destructive" />
      {connection.status === 'revoked'
        ? translate('schedulingSettingsRevoked')
        : translate('schedulingSettingsProblem', {
            error: connection.error ?? translate('schedulingSettingsConnectFailed'),
          })}
    </span>
  )
}

type CalendarChange = {
  push_calendar_id?: string | null
  busy_calendar_ids?: string[]
  shared_calendar_ids?: string[]
}

/** Per imported calendar: whether the workspace's other members see its events' details instead of "Busy". */
function ShareDetails({
  connection,
  pending,
  onChange,
}: {
  connection: Connection
  pending: boolean
  onChange: (input: CalendarChange) => void
}) {
  const imported = connection.calendars.filter((calendar) =>
    connection.busy_calendar_ids.includes(calendar.id),
  )
  if (imported.length === 0) return null
  return (
    <fieldset className="grid w-full min-w-0 gap-1.5">
      <legend className="mb-1 flex items-center gap-1.5 text-body-sm font-medium">
        {translate('schedulingSettingsShareDetails')}
        <HelpTip label={translate('schedulingSettingsShareDetails')}>
          {translate('schedulingSettingsShareDetailsHint')}
        </HelpTip>
      </legend>
      <ul className="grid w-full divide-y rounded-lg border bg-card">
        {imported.map((calendar) => {
          const on = connection.shared_calendar_ids.includes(calendar.id)
          const id = `share-${connection.id}-${calendar.id}`
          return (
            <li key={calendar.id}>
              <label
                htmlFor={id}
                className="flex min-h-10 cursor-pointer items-center gap-3 px-3 py-2 transition-colors hover:bg-muted/50"
              >
                <CalendarDot color={calendar.color} />
                <TruncatedText className="flex-1 text-sm">{calendar.name}</TruncatedText>
                <Switch
                  id={id}
                  checked={on}
                  disabled={pending}
                  aria-label={translate('schedulingSettingsShareDetailsFor', {
                    name: calendar.name,
                  })}
                  onCheckedChange={() =>
                    onChange({
                      shared_calendar_ids: on
                        ? connection.shared_calendar_ids.filter((one) => one !== calendar.id)
                        : [...connection.shared_calendar_ids, calendar.id],
                    })
                  }
                />
              </label>
            </li>
          )
        })}
      </ul>
    </fieldset>
  )
}

function ConnectionCard({ connection }: { connection: Connection }) {
  const patch = usePatchCalendar()
  const sync = useSyncCalendar()
  const [disconnecting, setDisconnecting] = useState(false)
  const name = PROVIDER_NAME[connection.provider]()
  const active = connection.status === 'active'
  const change = (input: CalendarChange) =>
    patch.mutate({ id: connection.id, ...input }, { onError: toastError })
  return (
    <section
      aria-label={name}
      className="overflow-hidden rounded-xl border"
      data-slot="calendar-connection"
    >
      <header className="flex items-center gap-3 p-4">
        <span
          data-slot="row-icon"
          className="flex size-10 shrink-0 items-center justify-center rounded-lg border [&_svg]:size-5"
        >
          {PROVIDER_MARK[connection.provider]()}
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
            <span className="text-sm font-medium">{name}</span>
            <TruncatedText className="text-body-sm text-muted-foreground">
              {connection.account_email}
            </TruncatedText>
          </span>
          <ConnectionStatus connection={connection} />
        </span>
        <span className="flex shrink-0 items-center gap-1">
          {connection.status === 'revoked' ? (
            <Button asChild variant="outline">
              <a href={connectHref(connection.provider)}>
                {translate('schedulingSettingsReconnect')}
              </a>
            </Button>
          ) : (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-muted-foreground"
                  aria-label={translate('schedulingSettingsSyncNow')}
                  disabled={sync.isPending}
                  onClick={() =>
                    sync.mutate(connection.id, {
                      onSuccess: () => toast.success(translate('schedulingSettingsSyncDone')),
                      onError: toastError,
                    })
                  }
                >
                  <RefreshCw className={sync.isPending ? 'animate-spin' : undefined} />
                </Button>
              </TooltipTrigger>
              <TooltipContent>{translate('schedulingSettingsSyncNow')}</TooltipContent>
            </Tooltip>
          )}
          <DropdownMenu>
            <Tooltip>
              <TooltipTrigger asChild>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="text-muted-foreground"
                    aria-label={translate('schedulingSettingsMoreFor', { name })}
                  >
                    <MoreHorizontal />
                  </Button>
                </DropdownMenuTrigger>
              </TooltipTrigger>
              <TooltipContent>{translate('moreActions')}</TooltipContent>
            </Tooltip>
            <ActionMenuContent
              kind="dropdown"
              menu={{
                header: connection.account_email,
                actions: [
                  {
                    id: 'disconnect',
                    group: 'danger',
                    icon: <Unplug />,
                    label: translate('schedulingSettingsDisconnect'),
                    onSelect: () => setDisconnecting(true),
                  },
                ],
              }}
            />
          </DropdownMenu>
        </span>
      </header>
      {active && (
        <div className="grid gap-5 border-t bg-muted/30 p-4">
          <FormField
            id={`push-${connection.id}`}
            label={translate('schedulingSettingsPushCalendar')}
            tip={translate('schedulingSettingsPushCalendarTip')}
          >
            <Combobox
              id={`push-${connection.id}`}
              value={connection.push_calendar_id ?? ''}
              placeholder={translate('schedulingSettingsChooseCalendar')}
              disabled={patch.isPending || connection.calendars.length === 0}
              options={connection.calendars.map((calendar) => ({
                value: calendar.id,
                label: calendar.name,
                adornment: <CalendarDot color={calendar.color} />,
              }))}
              onChange={(id) => change({ push_calendar_id: id })}
            />
          </FormField>
          <fieldset className="grid w-full min-w-0 gap-1.5">
            <legend className="mb-1 flex items-center gap-1.5 text-body-sm font-medium">
              {translate('schedulingSettingsBusyCalendars')}
              <HelpTip label={translate('schedulingSettingsBusyCalendars')}>
                {translate('schedulingSettingsBusyCalendarsHint')}
              </HelpTip>
            </legend>
            <ul className="grid w-full divide-y rounded-lg border bg-card">
              {connection.calendars.map((calendar) => {
                const on = connection.busy_calendar_ids.includes(calendar.id)
                const id = `busy-${connection.id}-${calendar.id}`
                return (
                  <li key={calendar.id}>
                    <label
                      htmlFor={id}
                      className="flex min-h-10 cursor-pointer items-center gap-3 px-3 py-2 transition-colors hover:bg-muted/50"
                    >
                      <Checkbox
                        id={id}
                        checked={on}
                        disabled={patch.isPending}
                        onCheckedChange={() =>
                          change({
                            busy_calendar_ids: on
                              ? connection.busy_calendar_ids.filter((one) => one !== calendar.id)
                              : [...connection.busy_calendar_ids, calendar.id],
                          })
                        }
                      />
                      <CalendarDot color={calendar.color} />
                      <TruncatedText className="flex-1 text-sm">{calendar.name}</TruncatedText>
                      {calendar.primary && (
                        <Badge variant="outline" size="sm" tone="neutral">
                          {translate('schedulingSettingsPrimaryCalendar')}
                        </Badge>
                      )}
                    </label>
                  </li>
                )
              })}
            </ul>
          </fieldset>
          <ShareDetails connection={connection} pending={patch.isPending} onChange={change} />
        </div>
      )}
      {disconnecting && (
        <DisconnectDialog
          connection={connection}
          name={name}
          onClose={() => setDisconnecting(false)}
        />
      )}
    </section>
  )
}

/** Disconnecting asks what happens to the sessions already in the person's calendar. */
function DisconnectDialog({
  connection,
  name,
  onClose,
}: {
  connection: Connection
  name: string
  onClose: () => void
}) {
  const disconnect = useDisconnectCalendar()
  const go = (keepEvents: boolean) =>
    disconnect.mutate(
      { id: connection.id, keepEvents },
      {
        onSuccess: () => {
          toast.success(translate('schedulingSettingsDisconnected'))
          onClose()
        },
        onError: toastError,
      },
    )
  return (
    <Dialog open onOpenChange={(open) => !open && !disconnect.isPending && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{translate('schedulingSettingsDisconnectTitle', { name })}</DialogTitle>
          <DialogDescription>{translate('schedulingSettingsDisconnectBody')}</DialogDescription>
        </DialogHeader>
        <DialogFooter className="sm:flex-col sm:items-stretch">
          <Button variant="outline" disabled={disconnect.isPending} onClick={() => go(true)}>
            {translate('schedulingSettingsKeepEvents')}
          </Button>
          <Button variant="destructive" disabled={disconnect.isPending} onClick={() => go(false)}>
            {translate('schedulingSettingsRemoveEvents')}
          </Button>
          <Button variant="ghost" disabled={disconnect.isPending} onClick={onClose}>
            {translate('cancel')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
