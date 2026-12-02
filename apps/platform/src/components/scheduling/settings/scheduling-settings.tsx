'use client'
import { Callout } from '@helvetly/ui/components/callout'
import { ChoiceCards } from '@helvetly/ui/components/choice-cards'
import { FormField } from '@helvetly/ui/components/form-field'
import { Input } from '@helvetly/ui/components/input'
import { Loader } from '@helvetly/ui/components/loader'
import { Segmented } from '@helvetly/ui/components/segmented'
import { SwitchRow } from '@helvetly/ui/components/switch-row'
import { Bell, CalendarDays, CalendarPlus, CalendarX2, MapPin } from 'lucide-react'

import { apiFieldErrors, useSectionForm } from '@/components/section-form'
import {
  FieldGrid,
  SettingsEmpty,
  SettingsPage,
  SettingsSection,
} from '@/components/settings/layout'
import { isManager, SettingsHeader } from '@/components/settings/settings-tabs'
import { errorMessage } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { useCan } from '@/lib/permissions'
import { useSession } from '@/lib/queries'
import {
  deadlineProblems,
  policySummary,
  strictPolicy,
  useSaveSchedulingSettings,
  useSchedulingSettings,
  type SchedulingSettings,
} from '@/lib/scheduling-settings'

import { Calendars } from './calendars'
import { CancelDeadlineFields } from './cancel-deadline'
import { DurationSelect } from './duration-select'
import { EventTypesSection } from './event-types'
import { HolidaysSection } from './holidays'
import { LeadTimeChips } from './lead-time-chips'

type SectionId = 'booking' | 'policy' | 'reminders' | 'calendar'

const SECTIONS: { id: SectionId; fields: (keyof SchedulingSettings & string)[] }[] = [
  { id: 'booking', fields: ['booking_mode', 'confirmation'] },
  {
    id: 'policy',
    fields: [
      'cancel_deadline',
      'auto_approve_on_time',
      'late_cancel_counts',
      'no_show_counts',
      'late_reschedule_counts',
      'cancel_policy',
    ],
  },
  { id: 'reminders', fields: ['client_reminders', 'host_reminders', 'auto_attended_after_hours'] },
  { id: 'calendar', fields: ['feed_details', 'default_location'] },
]

const AUTO_ATTEND_PRESETS = [60, 120, 240, 720, 1440, 2880, 4320, 10080]

export function settingsProblems(values: SchedulingSettings) {
  const problems: Record<string, string> = deadlineProblems(
    values.cancel_deadline,
    'cancel_deadline.',
  )
  const after = values.auto_attended_after_hours
  if (after !== null && (!Number.isInteger(after) || after < 1 || after > 720))
    problems.auto_attended_after_hours = translate('schedulingSettingsAutoAttendRange')
  return problems
}

/**
 * Settings → Scheduling: first your own calendars, feed and hours (per workspace and member, everyone who opens the
 * page edits them), then how clients book and cancel, reminders, event types and holidays, which owners and admins edit.
 */
export function SchedulingSettingsPage() {
  const canRead = useCan('read:scheduling')
  const session = useSession().data
  const manager = isManager(session?.role)
  return (
    <>
      <SettingsHeader />
      <SettingsPage
        title={translate('schedulingSettingsTitle')}
        description={translate('schedulingSettingsPageDescription')}
      >
        {canRead ? (
          <>
            {session && <Calendars userId={session.user.id} />}
            <Settings canEdit={manager} />
          </>
        ) : (
          <SettingsEmpty icon={<CalendarDays />} title={translate('schedulingSettingsNoAccess')}>
            {translate('schedulingSettingsNoAccessBody')}
          </SettingsEmpty>
        )}
      </SettingsPage>
    </>
  )
}

function Settings({ canEdit }: { canEdit: boolean }) {
  const settings = useSchedulingSettings()
  if (settings.error && !settings.data)
    return <p className="text-body text-muted-foreground">{errorMessage(settings.error)}</p>
  if (!settings.data) return <Loader className="min-h-64" />
  return (
    <>
      {!canEdit && (
        <output className="block text-body-sm text-muted-foreground">
          {translate('schedulingSettingsReadOnly')}
        </output>
      )}
      {/* Keyed by what was saved last, so a refetch starts the form from it. */}
      <SettingsForm key={JSON.stringify(settings.data)} saved={settings.data} canEdit={canEdit} />
      <EventTypesSection canEdit={canEdit} />
      <HolidaysSection canEdit={canEdit} />
    </>
  )
}

function SettingsForm({ saved, canEdit }: { saved: SchedulingSettings; canEdit: boolean }) {
  const save = useSaveSchedulingSettings()
  const form = useSectionForm<SchedulingSettings, SectionId>({
    initial: saved,
    sections: SECTIONS,
    validate: settingsProblems,
    save: (values) => save.mutateAsync(values),
    fieldErrors: apiFieldErrors,
    savedMessage: () => translate('schedulingSettingsSaved'),
  })
  const v = form.values
  const e = form.errors
  const deadlineErrors = Object.fromEntries(
    Object.entries(e).map(([key, message]) => [key.replace(/^cancel_deadline\./, ''), message]),
  )
  const footer = (id: SectionId) => (canEdit ? form.section(id) : undefined)

  return (
    <>
      <SettingsSection
        id="scheduling-booking"
        icon={CalendarDays}
        title={translate('schedulingSettingsBooking')}
        description={translate('schedulingSettingsBookingDescription')}
        section={footer('booking')}
      >
        <fieldset disabled={!canEdit} className="grid max-w-[var(--settings-form,44rem)] gap-4">
          <FormField id="booking-mode" label={translate('schedulingSettingsWhoSchedules')} group>
            <Segmented
              label={translate('schedulingSettingsWhoSchedules')}
              value={v.booking_mode}
              onChange={(mode) => form.set('booking_mode', mode)}
              options={[
                { value: 'staff', label: translate('schedulingSettingsOnlyWe') },
                { value: 'clients', label: translate('schedulingSettingsClientsToo') },
              ]}
            />
          </FormField>
          {v.booking_mode === 'clients' && (
            <FormField
              id="booking-confirmation"
              label={translate('schedulingSettingsConfirmation')}
              group
              hint={
                v.confirmation === 'auto'
                  ? translate('schedulingSettingsConfirmAutoHint')
                  : translate('schedulingSettingsConfirmManualHint')
              }
            >
              <Segmented
                label={translate('schedulingSettingsConfirmation')}
                value={v.confirmation}
                onChange={(confirmation) => form.set('confirmation', confirmation)}
                options={[
                  { value: 'auto', label: translate('schedulingSettingsConfirmAuto') },
                  { value: 'manual', label: translate('schedulingSettingsConfirmManual') },
                ]}
              />
            </FormField>
          )}
        </fieldset>
      </SettingsSection>

      <SettingsSection
        id="scheduling-policy"
        icon={CalendarX2}
        title={translate('schedulingSettingsPolicy')}
        description={translate('schedulingSettingsPolicyDescription')}
        section={footer('policy')}
      >
        <fieldset disabled={!canEdit} className="grid max-w-[var(--settings-form,44rem)] gap-4">
          <FormField
            id="policy-outcome"
            label={translate('schedulingSettingsCancelOutcome')}
            tip={translate('schedulingSettingsCancelOutcomeTip')}
            group
          >
            <ChoiceCards
              label={translate('schedulingSettingsCancelOutcome')}
              value={v.cancel_policy}
              onChange={(policy) => form.set('cancel_policy', policy)}
              options={[
                {
                  value: 'move_to_end',
                  icon: CalendarPlus,
                  title: translate('schedulingSettingsMoveToEnd'),
                  text: translate('schedulingSettingsMoveToEndText'),
                },
                {
                  value: 'cancel',
                  icon: CalendarX2,
                  title: translate('schedulingSettingsJustCancel'),
                  text: translate('schedulingSettingsJustCancelText'),
                },
              ]}
            />
          </FormField>
          <CancelDeadlineFields
            id="policy"
            value={v.cancel_deadline}
            onChange={(deadline) => form.set('cancel_deadline', deadline)}
            errors={deadlineErrors}
          />
          <Callout tone={strictPolicy(v) ? 'warning' : 'info'}>{policySummary(v)}</Callout>
          <SwitchRow
            label={translate('schedulingSettingsLateCounts')}
            description={translate('schedulingSettingsLateCountsDescription')}
            checked={v.late_cancel_counts}
            onCheckedChange={(on) => form.set('late_cancel_counts', on)}
          />
          <SwitchRow
            label={translate('schedulingSettingsNoShowCounts')}
            description={translate('schedulingSettingsNoShowCountsDescription')}
            checked={v.no_show_counts}
            onCheckedChange={(on) => form.set('no_show_counts', on)}
          />
          <SwitchRow
            label={translate('schedulingSettingsLateRescheduleCounts')}
            description={translate('schedulingSettingsLateRescheduleCountsDescription')}
            checked={v.late_reschedule_counts}
            onCheckedChange={(on) => form.set('late_reschedule_counts', on)}
          />
          <SwitchRow
            label={translate('schedulingSettingsAutoApprove')}
            description={translate('schedulingSettingsAutoApproveDescription')}
            checked={v.auto_approve_on_time}
            onCheckedChange={(on) => form.set('auto_approve_on_time', on)}
          />
        </fieldset>
      </SettingsSection>

      <SettingsSection
        id="scheduling-reminders"
        icon={Bell}
        title={translate('schedulingSettingsReminders')}
        description={translate('schedulingSettingsRemindersDescription')}
        section={footer('reminders')}
      >
        <fieldset disabled={!canEdit} className="grid max-w-[var(--settings-form,44rem)] gap-5">
          <FormField
            id="reminders-client"
            label={translate('schedulingSettingsClientReminders')}
            group
          >
            <LeadTimeChips
              id="reminders-client"
              label={translate('schedulingSettingsClientReminders')}
              value={v.client_reminders}
              onChange={(minutes) => form.set('client_reminders', minutes)}
            />
          </FormField>
          <FormField id="reminders-host" label={translate('schedulingSettingsHostReminders')} group>
            <LeadTimeChips
              id="reminders-host"
              label={translate('schedulingSettingsHostReminders')}
              value={v.host_reminders}
              onChange={(minutes) => form.set('host_reminders', minutes)}
            />
          </FormField>
          <SwitchRow
            label={translate('schedulingSettingsAutoAttend')}
            description={translate('schedulingSettingsAutoAttendDescription')}
            checked={v.auto_attended_after_hours !== null}
            onCheckedChange={(on) => form.set('auto_attended_after_hours', on ? 24 : null)}
          />
          {v.auto_attended_after_hours !== null && (
            <FieldGrid>
              <FormField
                id="reminders-auto-attend"
                label={translate('schedulingSettingsAutoAttendAfter')}
                width="md"
                error={e.auto_attended_after_hours}
              >
                <DurationSelect
                  id="reminders-auto-attend"
                  value={v.auto_attended_after_hours * 60}
                  onChange={(minutes) => form.set('auto_attended_after_hours', minutes / 60)}
                  presets={AUTO_ATTEND_PRESETS}
                  units={['hours', 'days']}
                  suffix="after"
                  invalid={Boolean(e.auto_attended_after_hours)}
                />
              </FormField>
            </FieldGrid>
          )}
        </fieldset>
      </SettingsSection>

      <SettingsSection
        id="scheduling-calendar"
        icon={MapPin}
        title={translate('schedulingSettingsCalendar')}
        description={translate('schedulingSettingsCalendarDescription')}
        section={footer('calendar')}
      >
        <fieldset disabled={!canEdit} className="grid max-w-[var(--settings-form,44rem)] gap-4">
          <FormField
            id="calendar-feed-details"
            group
            label={translate('schedulingSettingsFeedDetails')}
            tip={translate('schedulingSettingsFeedDetailsHelp')}
          >
            <Segmented
              label={translate('schedulingSettingsFeedDetails')}
              value={v.feed_details}
              onChange={(details) => form.set('feed_details', details)}
              options={[
                { value: 'full', label: translate('schedulingSettingsFeedFull') },
                { value: 'busy', label: translate('schedulingSettingsFeedBusy') },
              ]}
            />
          </FormField>
          <FieldGrid>
            <FormField
              id="calendar-location"
              label={translate('schedulingSettingsDefaultLocation')}
              width="lg"
              hint={translate('schedulingSettingsDefaultLocationHint')}
            >
              <Input
                maxLength={200}
                value={v.default_location ?? ''}
                placeholder={translate('schedulingSettingsDefaultLocationPlaceholder')}
                onChange={(event) => form.set('default_location', event.target.value || null)}
              />
            </FormField>
          </FieldGrid>
        </fieldset>
      </SettingsSection>
    </>
  )
}
