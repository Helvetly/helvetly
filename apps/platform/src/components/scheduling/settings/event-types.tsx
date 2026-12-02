'use client'
import { Button } from '@helvetly/ui/components/button'
import { ChoiceCards } from '@helvetly/ui/components/choice-cards'
import { Combobox } from '@helvetly/ui/components/combobox'
import { ConfirmDialog } from '@helvetly/ui/components/confirm-dialog'
import { describedBy, FormField } from '@helvetly/ui/components/form-field'
import { Input, inputClass } from '@helvetly/ui/components/input'
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from '@helvetly/ui/components/input-group'
import { MetaItem, MetaList } from '@helvetly/ui/components/meta-list'
import { Segmented } from '@helvetly/ui/components/segmented'
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@helvetly/ui/components/sheet'
import { SwitchRow } from '@helvetly/ui/components/switch-row'
import { Textarea } from '@helvetly/ui/components/textarea'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import {
  CalendarCheck,
  CalendarClock,
  CalendarX2,
  Clock,
  Eye,
  FileText,
  Link2,
  MapPin,
  Pencil,
  Plus,
  Trash2,
  Users,
  Video,
} from 'lucide-react'
import { useId, useState, type ReactNode } from 'react'
import { toast } from 'sonner'

import { toastError } from '@/components/billing/upgrade-prompt'
import { FormSection } from '@/components/form-section'
import { apiFieldErrors, type FieldErrors } from '@/components/section-form'
import { SettingsEmpty, SettingsRow, SettingsSection } from '@/components/settings/layout'
import { translate } from '@/lib/i18n'
import { useMembers } from '@/lib/members'
import {
  DEFAULT_SETTINGS,
  deadlineProblems,
  durationText,
  policyText,
  useCreateEventType,
  useDeleteEventType,
  useEventTypes,
  useSchedulingSettings,
  useUpdateEventType,
  type CancelDeadline,
  type EventType,
  type EventTypeInput,
} from '@/lib/scheduling-settings'

import { AddressInput } from '../address-input'
import { GoogleMeetMark, TeamsMark, ZoomMark } from './calendar-marks'
import { CancelDeadlineFields } from './cancel-deadline'
import { DurationSelect } from './duration-select'

/** The editor starts from writable fields; the list response also contains server-owned metadata. */
export function eventTypeDraft(type: EventType | null): EventTypeInput {
  return {
    name: type?.name ?? '',
    description: type?.description ?? null,
    duration_minutes: type?.duration_minutes ?? 30,
    mode: type?.mode ?? 'online',
    meeting_provider: type ? type.meeting_provider : 'manual',
    location: type?.location ?? null,
    product_id: type?.product_id ?? null,
    unit_price: type?.unit_price ?? null,
    currency: type?.currency ?? null,
    host_ids: type?.host_ids ?? [],
    buffer_before: type?.buffer_before ?? 0,
    buffer_after: type?.buffer_after ?? 0,
    min_notice_minutes: type?.min_notice_minutes ?? 720,
    max_horizon_days: type?.max_horizon_days ?? 60,
    slot_step_minutes: type?.slot_step_minutes ?? null,
    bookable: type?.bookable ?? true,
    color: type?.color ?? null,
    cancel_deadline: type?.cancel_deadline ?? null,
  }
}

const EVENT_TYPE_TEXT_LIMITS = { name: 100, description: 2000 } as const
const BUFFER_PRESETS = [0, 5, 10, 15, 30, 45, 60]
const MIN_NOTICE_PRESETS = [0, 60, 120, 240, 720, 1440, 2880, 4320, 10080]

const inRange = (value: number, min: number, max: number) =>
  Number.isInteger(value) && value >= min && value <= max

/** What the form can tell before asking the server. */
export function eventTypeProblems(input: EventTypeInput): FieldErrors {
  const problems: FieldErrors = {}
  // The API trims whitespace and counts Unicode code points.
  for (const field of ['name', 'description'] as const) {
    const max = EVENT_TYPE_TEXT_LIMITS[field]
    if (Array.from(input[field]?.trim() ?? '').length > max)
      problems[field] = translate('useAtMostCharacters', { max })
  }
  if (!input.name.trim()) problems.name = translate('schedulingSettingsEnterAName')
  if (!inRange(input.duration_minutes, 5, 720))
    problems.duration_minutes = translate('schedulingSettingsDurationRange')
  if (!inRange(input.buffer_before, 0, 240))
    problems.buffer_before = translate('schedulingSettingsBufferRange')
  if (!inRange(input.buffer_after, 0, 240))
    problems.buffer_after = translate('schedulingSettingsBufferRange')
  if (!inRange(input.max_horizon_days, 1, 365))
    problems.max_horizon_days = translate('schedulingSettingsHorizonRange')
  if (!inRange(input.min_notice_minutes, 0, 525600))
    problems.min_notice_minutes = translate('schedulingSettingsNoticeRange')
  if (input.cancel_deadline)
    Object.assign(problems, deadlineProblems(input.cancel_deadline, 'cancel_deadline.'))
  return problems
}

/** Event types: what clients can book, with its length, buffers and who hosts it. Owners and admins edit. */
export function EventTypesSection({ canEdit }: { canEdit: boolean }) {
  const types = useEventTypes()
  const [editing, setEditing] = useState<EventType | 'new' | null>(null)
  const [deleting, setDeleting] = useState<EventType | null>(null)
  const remove = useDeleteEventType()
  const add = canEdit && (
    <Button size="sm" variant="outline" onClick={() => setEditing('new')}>
      <Plus />
      {translate('schedulingSettingsNewEventType')}
    </Button>
  )
  const list = types.data?.filter((type) => !type.archived_at) ?? []
  return (
    <SettingsSection
      id="scheduling-event-types"
      icon={CalendarCheck}
      title={translate('schedulingSettingsEventTypes')}
      description={translate('schedulingSettingsEventTypesDescription')}
      action={list.length > 0 && add}
    >
      {types.error && !types.data ? (
        <p className="text-body text-muted-foreground">
          {translate('schedulingSettingsLoadFailed')}
        </p>
      ) : list.length === 0 ? (
        <SettingsEmpty
          icon={<CalendarCheck />}
          title={translate('schedulingSettingsNoEventTypes')}
          action={add || undefined}
        >
          {translate('schedulingSettingsNoEventTypesBody')}
        </SettingsEmpty>
      ) : (
        <ul className="grid max-w-[var(--settings-form,44rem)] divide-y">
          {list.map((type) => (
            <SettingsRow
              key={type.id}
              icon={type.mode === 'online' ? <Video /> : <MapPin />}
              title={type.name}
              meta={
                <MetaList>
                  <MetaItem icon={<Clock />}>{durationText(type.duration_minutes)}</MetaItem>
                  {type.mode === 'online' ? (
                    <MetaItem icon={<Video />}>{translate('schedulingSettingsOnline')}</MetaItem>
                  ) : (
                    <MetaItem icon={<MapPin />}>{translate('schedulingSettingsLive')}</MetaItem>
                  )}
                  {type.bookable && (
                    <MetaItem tone="success" icon={<CalendarCheck />}>
                      {translate('schedulingSettingsBookable')}
                    </MetaItem>
                  )}
                </MetaList>
              }
            >
              {canEdit ? (
                <>
                  <IconAction
                    label={translate('schedulingSettingsEditEventType', { name: type.name })}
                    tip={translate('schedulingSettingsEdit')}
                    onClick={() => setEditing(type)}
                  >
                    <Pencil />
                  </IconAction>
                  <IconAction
                    label={translate('schedulingSettingsDeleteEventType', { name: type.name })}
                    tip={translate('schedulingSettingsDelete')}
                    onClick={() => setDeleting(type)}
                  >
                    <Trash2 />
                  </IconAction>
                </>
              ) : null}
            </SettingsRow>
          ))}
        </ul>
      )}
      {editing && (
        <EventTypeDrawer
          type={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
      {deleting && (
        <ConfirmDialog
          tone="destructive"
          title={translate('schedulingSettingsDeleteTitle', { name: deleting.name })}
          body={translate('schedulingSettingsDeleteBody')}
          confirmLabel={translate('schedulingSettingsDelete')}
          onDecide={(approved) => {
            const type = deleting
            setDeleting(null)
            if (approved)
              remove.mutate(type.id, {
                onSuccess: () => toast.success(translate('schedulingSettingsEventTypeDeleted')),
                onError: toastError,
              })
          }}
        />
      )}
    </SettingsSection>
  )
}

function IconAction({
  label,
  tip,
  onClick,
  children,
}: {
  label: string
  tip: string
  onClick: () => void
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={label}
          className="text-muted-foreground"
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  )
}

const QUICK_DURATIONS = [15, 30, 45, 60]
const CUSTOM = 'custom'

const MEETING_NAME = {
  manual: () => translate('schedulingSettingsMeetingManual'),
  google_meet: () => translate('schedulingSettingsMeetingGoogle'),
  teams: () => translate('schedulingSettingsMeetingTeams'),
  zoom: () => translate('schedulingSettingsMeetingZoom'),
}

/** "30 min · Online · Google Meet · bookable 12 h–60 days ahead": the event type in one line, as typed. */
export function eventTypeSummary(input: EventTypeInput): string {
  const parts = [
    Number.isFinite(input.duration_minutes) && input.duration_minutes > 0
      ? durationText(input.duration_minutes)
      : '',
    input.mode === 'online'
      ? translate('schedulingSettingsOnline')
      : translate('schedulingSettingsLive'),
    input.mode === 'online'
      ? input.meeting_provider && input.meeting_provider !== 'manual'
        ? MEETING_NAME[input.meeting_provider]()
        : ''
      : (input.location?.trim() ?? ''),
    !input.bookable
      ? translate('schedulingEventTypeNotBookable')
      : Number.isFinite(input.max_horizon_days) && input.max_horizon_days > 0
        ? translate('schedulingEventTypeBookableWindow', {
            notice:
              Number.isFinite(input.min_notice_minutes) && input.min_notice_minutes > 0
                ? durationText(input.min_notice_minutes)
                : 'none',
            days: input.max_horizon_days,
          })
        : '',
  ]
  return parts.filter(Boolean).join(' · ')
}

/** The length as quick chips (15, 30, 45, 60 min) or Custom, which asks for minutes; they wrap on a narrow screen. */
function DurationChips({
  value,
  invalid,
  onChange,
}: {
  value: number
  invalid: boolean
  onChange: (minutes: number) => void
}) {
  const [custom, setCustom] = useState(() => !QUICK_DURATIONS.includes(value))
  const [typed, setTyped] = useState(Number.isFinite(value) ? String(value) : '')
  const name = useId()
  return (
    <>
      <fieldset className="flex flex-wrap gap-2">
        <legend className="sr-only">{translate('schedulingSettingsDuration')}</legend>
        {[
          ...QUICK_DURATIONS.map((minutes) => ({
            value: String(minutes),
            label: translate('schedulingEventTypeQuickMinutes', { count: minutes }),
          })),
          { value: CUSTOM, label: translate('schedulingSettingsCustom') },
        ].map((option) => (
          <label
            key={option.value}
            className="relative inline-flex h-9 cursor-pointer items-center rounded-lg border border-border bg-card px-3.5 text-sm whitespace-nowrap text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground has-checked:border-brand-solid/45 has-checked:bg-brand-surface/40 has-checked:font-medium has-checked:text-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring/50"
          >
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={(custom ? CUSTOM : String(value)) === option.value}
              onChange={() => {
                if (option.value === CUSTOM) {
                  setTyped(Number.isFinite(value) ? String(value) : '')
                  return setCustom(true)
                }
                setCustom(false)
                onChange(Number(option.value))
              }}
              className="absolute inset-0 cursor-pointer appearance-none opacity-0"
            />
            {option.label}
          </label>
        ))}
      </fieldset>
      {custom && (
        <InputGroup className="mt-2 max-w-48">
          <InputGroupInput
            id="event-type-duration"
            aria-invalid={invalid || undefined}
            aria-describedby={invalid ? 'event-type-duration-error' : undefined}
            aria-label={translate('schedulingEventTypeMinutes')}
            inputMode="numeric"
            autoComplete="off"
            className="tabular-nums"
            value={typed}
            onChange={(event) => {
              const digits = event.target.value.replace(/\D/g, '').slice(0, 3)
              setTyped(digits)
              onChange(digits === '' ? NaN : Number(digits))
            }}
          />
          <InputGroupAddon align="inline-end">
            <InputGroupText>{translate('schedulingEventTypeMinutesUnit')}</InputGroupText>
          </InputGroupAddon>
        </InputGroup>
      )}
    </>
  )
}

/** One drawer to add or change an event type. */
function EventTypeDrawer({ type, onClose }: { type: EventType | null; onClose: () => void }) {
  const [draft, setDraft] = useState(() => eventTypeDraft(type))
  const [errors, setErrors] = useState<FieldErrors>({})
  const members = useMembers()
  const create = useCreateEventType()
  const update = useUpdateEventType()
  const pending = create.isPending || update.isPending
  const set = (change: Partial<EventTypeInput>) => {
    setDraft((current) => ({ ...current, ...change }))
    setErrors({})
  }
  const submit = () => {
    const problems = eventTypeProblems(draft)
    if (Object.keys(problems).length > 0) return setErrors(problems)
    const input: EventTypeInput = {
      ...draft,
      name: draft.name.trim(),
      meeting_provider: draft.mode === 'online' ? (draft.meeting_provider ?? 'manual') : null,
      location: draft.mode === 'live' ? draft.location?.trim() || null : null,
    }
    const done = {
      onSuccess: () => {
        toast.success(translate('schedulingSettingsEventTypeSaved'))
        onClose()
      },
      onError: (error: unknown) => {
        const fields = apiFieldErrors(error)
        if (fields && Object.keys(fields).length > 0) setErrors(fields)
        else toastError(error)
      },
    }
    if (type) update.mutate({ ...input, id: type.id }, done)
    else create.mutate(input, done)
  }
  return (
    <Sheet open onOpenChange={(open) => !open && !pending && onClose()}>
      <SheetContent
        side="right"
        className="w-full! max-w-none! gap-0 p-0 sm:w-[min(900px,calc(100vw-6rem))]! dark:bg-card"
      >
        <div className="grid shrink-0 gap-1 border-b px-5 py-4 pr-12 md:px-8">
          <SheetTitle className="text-lg font-semibold">
            {type
              ? translate('schedulingSettingsEditEventTypeTitle')
              : translate('schedulingSettingsNewEventTypeTitle')}
          </SheetTitle>
          <SheetDescription aria-live="polite" className="text-body-sm text-muted-foreground">
            {eventTypeSummary(draft)}
          </SheetDescription>
        </div>
        <form
          noValidate
          onSubmit={(event) => {
            event.preventDefault()
            submit()
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="min-h-0 flex-1 overflow-y-auto">
            <FormSection icon={FileText} title={translate('schedulingEventTypeBasics')}>
              <FormField
                id="event-type-name"
                label={translate('name')}
                required
                error={errors.name}
              >
                <Input
                  {...describedBy('event-type-name', errors.name)}
                  value={draft.name}
                  placeholder={translate('schedulingSettingsEventTypeNamePlaceholder')}
                  onChange={(event) => set({ name: event.target.value })}
                />
              </FormField>
              <FormField
                id="event-type-description"
                label={translate('schedulingSettingsDescription')}
                tip={translate('schedulingEventTypeDescriptionTip')}
                error={errors.description}
              >
                <Textarea
                  {...describedBy('event-type-description', errors.description)}
                  rows={2}
                  value={draft.description ?? ''}
                  onChange={(event) => set({ description: event.target.value || null })}
                />
              </FormField>
              <FormField
                id="event-type-duration"
                label={translate('schedulingSettingsDuration')}
                required
                group
                error={errors.duration_minutes}
              >
                <DurationChips
                  value={draft.duration_minutes}
                  invalid={Boolean(errors.duration_minutes)}
                  onChange={(minutes) => set({ duration_minutes: minutes })}
                />
              </FormField>
            </FormSection>
            <FormSection icon={MapPin} title={translate('schedulingEventTypeLocation')}>
              <FormField
                id="event-type-mode"
                label={translate('schedulingSettingsMode')}
                required
                group
              >
                <ChoiceCards
                  label={translate('schedulingSettingsMode')}
                  value={draft.mode}
                  onChange={(mode) => set({ mode })}
                  options={[
                    {
                      value: 'online',
                      icon: Video,
                      title: translate('schedulingSettingsOnline'),
                      text: translate('schedulingEventTypeOnlineText'),
                    },
                    {
                      value: 'live',
                      icon: MapPin,
                      title: translate('schedulingSettingsLive'),
                      text: translate('schedulingEventTypeLiveText'),
                    },
                  ]}
                />
              </FormField>
              {draft.mode === 'online' ? (
                <FormField id="event-type-meeting" label={translate('schedulingSettingsMeeting')}>
                  <Combobox
                    id="event-type-meeting"
                    value={draft.meeting_provider ?? 'manual'}
                    searchable={false}
                    placeholder={translate('schedulingSettingsMeeting')}
                    onChange={(value) =>
                      set({
                        meeting_provider:
                          value === 'google_meet' || value === 'teams' || value === 'zoom'
                            ? value
                            : 'manual',
                      })
                    }
                    options={[
                      {
                        value: 'manual',
                        label: MEETING_NAME.manual(),
                        icon: <Link2 className="size-4 text-muted-foreground" />,
                      },
                      {
                        value: 'google_meet',
                        label: MEETING_NAME.google_meet(),
                        icon: <ProviderLogo mark={<GoogleMeetMark />} />,
                      },
                      {
                        value: 'teams',
                        label: MEETING_NAME.teams(),
                        icon: <ProviderLogo mark={<TeamsMark />} />,
                      },
                      {
                        value: 'zoom',
                        label: MEETING_NAME.zoom(),
                        icon: <ProviderLogo mark={<ZoomMark />} />,
                      },
                    ]}
                  />
                </FormField>
              ) : (
                <FormField id="event-type-location" label={translate('schedulingSettingsLocation')}>
                  <AddressInput
                    id="event-type-location"
                    maxLength={200}
                    value={draft.location ?? ''}
                    placeholder={translate('schedulingSettingsLocationPlaceholder')}
                    onChange={(location) => set({ location: location || null })}
                    className={inputClass}
                  />
                </FormField>
              )}
            </FormSection>
            <FormSection icon={Users} title={translate('schedulingEventTypeWhoHosts')}>
              <FormField
                id="event-type-hosts"
                label={translate('schedulingSettingsHosts')}
                tip={translate('schedulingSettingsHostsTip')}
              >
                <Combobox
                  id="event-type-hosts"
                  value=""
                  values={draft.host_ids}
                  disabled={!members.data || members.data.length === 0}
                  placeholder={translate('schedulingSettingsAnyHost')}
                  options={(members.data ?? []).map((member) => ({
                    value: member.user_id,
                    label: member.name,
                  }))}
                  onChange={(id) =>
                    set({
                      host_ids: draft.host_ids.includes(id)
                        ? draft.host_ids.filter((one) => one !== id)
                        : [...draft.host_ids, id],
                    })
                  }
                  onClear={() => set({ host_ids: [] })}
                  clearLabel={translate('schedulingSettingsAnyHost')}
                />
              </FormField>
            </FormSection>
            <FormSection
              icon={CalendarClock}
              title={translate('schedulingEventTypeBookingRules')}
              description={translate('schedulingEventTypeBookingRulesDescription')}
            >
              <div className="grid gap-x-4 gap-y-5 sm:grid-cols-2">
                <FormField
                  id="event-type-buffer-before"
                  label={translate('schedulingEventTypeBreakBefore')}
                  tip={translate('schedulingEventTypeBreakTip')}
                  error={errors.buffer_before}
                >
                  <DurationSelect
                    id="event-type-buffer-before"
                    value={draft.buffer_before}
                    onChange={(minutes) => set({ buffer_before: minutes })}
                    presets={BUFFER_PRESETS}
                    units={['minutes', 'hours']}
                    zero={translate('schedulingSettingsNoBuffer')}
                    invalid={Boolean(errors.buffer_before)}
                  />
                </FormField>
                <FormField
                  id="event-type-buffer-after"
                  label={translate('schedulingEventTypeBreakAfter')}
                  tip={translate('schedulingEventTypeBreakTip')}
                  error={errors.buffer_after}
                >
                  <DurationSelect
                    id="event-type-buffer-after"
                    value={draft.buffer_after}
                    onChange={(minutes) => set({ buffer_after: minutes })}
                    presets={BUFFER_PRESETS}
                    units={['minutes', 'hours']}
                    zero={translate('schedulingSettingsNoBuffer')}
                    invalid={Boolean(errors.buffer_after)}
                  />
                </FormField>
                <FormField
                  id="event-type-min-notice"
                  label={translate('schedulingEventTypeBookAtLeast')}
                  tip={translate('schedulingSettingsMinNoticeTip')}
                  error={errors.min_notice_minutes}
                >
                  <DurationSelect
                    id="event-type-min-notice"
                    value={draft.min_notice_minutes}
                    onChange={(minutes) => set({ min_notice_minutes: minutes })}
                    presets={MIN_NOTICE_PRESETS}
                    units={['hours', 'days']}
                    suffix="before"
                    zero={translate('schedulingSettingsNoticeAnytime')}
                    invalid={Boolean(errors.min_notice_minutes)}
                  />
                </FormField>
                <FormField
                  id="event-type-horizon"
                  label={translate('schedulingEventTypeBookAtMost')}
                  tip={translate('schedulingEventTypeBookAtMostTip')}
                  required
                  error={errors.max_horizon_days}
                >
                  <InputGroup>
                    <InputGroupInput
                      {...describedBy('event-type-horizon', errors.max_horizon_days)}
                      inputMode="numeric"
                      autoComplete="off"
                      className="tabular-nums"
                      value={Number.isFinite(draft.max_horizon_days) ? draft.max_horizon_days : ''}
                      onChange={(event) =>
                        set({
                          max_horizon_days:
                            event.target.value.trim() === '' ? NaN : Number(event.target.value),
                        })
                      }
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupText>{translate('schedulingSettingsDaysAhead')}</InputGroupText>
                    </InputGroupAddon>
                  </InputGroup>
                </FormField>
              </div>
            </FormSection>
            <FormSection icon={CalendarX2} title={translate('schedulingSettingsPolicy')}>
              <DeadlineOverride
                value={draft.cancel_deadline}
                onChange={(cancel_deadline) => set({ cancel_deadline })}
                errors={errors}
              />
            </FormSection>
            <FormSection icon={Eye} title={translate('schedulingEventTypeVisibility')}>
              <SwitchRow
                label={translate('schedulingSettingsBookableSwitch')}
                description={translate('schedulingSettingsBookableSwitchDescription')}
                checked={draft.bookable}
                onCheckedChange={(bookable) => set({ bookable })}
              />
            </FormSection>
          </div>
          <div className="flex shrink-0 justify-end gap-2 border-t px-5 py-3 md:px-8">
            <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
              {translate('cancel')}
            </Button>
            <Button type="submit" disabled={pending}>
              {pending ? translate('saving') : translate('schedulingSettingsSaveEventType')}
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  )
}

/** A service's logo at the size of a list icon. */
/**
 * An event type's (or a series') own free-cancellation deadline: the workspace's (or what it follows), shown in words,
 * or a custom one in the same fields as the workspace's, starting from it.
 */
export function DeadlineOverride({
  value,
  onChange,
  errors,
  fallback,
}: {
  value: CancelDeadline | null
  onChange: (deadline: CancelDeadline | null) => void
  errors: FieldErrors
  /** What the default is; the workspace's when left out. */
  fallback?: CancelDeadline
}) {
  const workspace = useSchedulingSettings().data?.cancel_deadline
  const inherited = fallback ?? workspace ?? DEFAULT_SETTINGS.cancel_deadline
  const prefix = 'cancel_deadline.'
  const deadlineErrors = Object.fromEntries(
    Object.entries(errors).flatMap(([key, message]) =>
      key.startsWith(prefix) ? [[key.slice(prefix.length), message]] : [],
    ),
  )
  return (
    <>
      <FormField
        id="cancel-deadline-override"
        label={translate('schedulingDeadlineOverride')}
        tip={translate('schedulingDeadlineOverrideTip')}
        group
        status={value ? undefined : policyText(inherited)}
      >
        <Segmented
          label={translate('schedulingDeadlineOverride')}
          value={value ? 'custom' : 'default'}
          onChange={(choice) => onChange(choice === 'custom' ? inherited : null)}
          options={[
            {
              value: 'default',
              label: translate(
                fallback ? 'schedulingDeadlineDefault' : 'schedulingDeadlineWorkspace',
              ),
            },
            { value: 'custom', label: translate('schedulingDeadlineCustom') },
          ]}
        />
      </FormField>
      {value && (
        <CancelDeadlineFields
          id="cancel-deadline-override"
          value={value}
          onChange={onChange}
          errors={deadlineErrors}
        />
      )}
    </>
  )
}

function ProviderLogo({ mark }: { mark: ReactNode }) {
  return <span className="flex size-4 shrink-0 [&_svg]:size-4">{mark}</span>
}
