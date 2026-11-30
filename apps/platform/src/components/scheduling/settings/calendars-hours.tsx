'use client'
import { FormField } from '@helvetly/ui/components/form-field'
import { Loader } from '@helvetly/ui/components/loader'
import { SwitchRow } from '@helvetly/ui/components/switch-row'
import { Clock } from 'lucide-react'

import { apiFieldErrors, useSectionForm } from '@/components/section-form'
import { SettingsSection } from '@/components/settings/layout'
import { TimeZoneSelect } from '@/components/settings/workspace-settings'
import { errorMessage } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { useSession } from '@/lib/queries'
import {
  useHostHours,
  useSaveHours,
  windowProblem,
  type HostHours,
} from '@/lib/scheduling-settings'
import { defaultWeek } from '@/lib/weekly-schedule'

import { ExceptionList, overrideProblem } from './exceptions'
import { WeeklySchedule } from './weekly-schedule'

const intro = () => ({
  id: 'availability',
  icon: Clock,
  title: translate('schedulingSettingsWeekly'),
  description: translate('schedulingSettingsHoursDescription'),
})

/** My weekly hours (when clients may book me), date overrides and zone. */
export function WeeklyHours({ userId }: { userId: string }) {
  const hours = useHostHours(userId)
  if (hours.data)
    return <HoursForm key={JSON.stringify(hours.data)} userId={userId} saved={hours.data} />
  return (
    <SettingsSection {...intro()}>
      {hours.error ? (
        <p className="text-body text-muted-foreground">{errorMessage(hours.error)}</p>
      ) : (
        <Loader className="min-h-24" />
      )}
    </SettingsSection>
  )
}

function HoursForm({ userId, saved }: { userId: string; saved: HostHours }) {
  const save = useSaveHours(userId)
  const form = useSectionForm<HostHours, 'hours'>({
    initial: saved,
    // Someone who never saved hours cannot be booked; they start from a usual week to save or change.
    draft: saved.saved === false ? { ...saved, weekly: defaultWeek() } : undefined,
    sections: [{ id: 'hours', fields: ['time_zone', 'bookable', 'weekly', 'overrides'] }],
    validate: (values) => ({
      ...(windowProblem(values.weekly) ? { weekly: windowProblem(values.weekly) ?? '' } : {}),
      ...(overrideProblem(values.overrides)
        ? { overrides: overrideProblem(values.overrides) ?? '' }
        : {}),
    }),
    save: (values) => save.mutateAsync({ ...values, userId }),
    fieldErrors: apiFieldErrors,
    savedMessage: () => translate('schedulingSettingsHoursSaved'),
  })
  const workspaceZone = useSession().data?.workspace.timezone
  const v = form.values
  // No zone of my own follows the workspace's; it is shown until I pick one.
  const zone = v.time_zone ?? workspaceZone ?? 'UTC'
  const section = form.section('hours')
  return (
    <SettingsSection {...intro()} section={section}>
      <form
        noValidate
        className="grid max-w-[var(--settings-form,44rem)] gap-5"
        onSubmit={(event) => {
          event.preventDefault()
          section.save()
        }}
      >
        <FormField id="hours-zone" label={translate('schedulingSettingsMyZone')} width="md">
          <TimeZoneSelect
            id="hours-zone"
            value={zone}
            onChange={(picked) => form.set('time_zone', picked)}
          />
        </FormField>
        <SwitchRow
          label={translate('schedulingSettingsBookableMe')}
          description={translate('schedulingSettingsBookableMeDescription')}
          checked={v.bookable}
          onCheckedChange={(bookable) => form.set('bookable', bookable)}
        />
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-body-sm font-medium">
            {translate('schedulingSettingsWeekly')}
          </legend>
          <WeeklySchedule value={v.weekly} onChange={(weekly) => form.set('weekly', weekly)} />
        </fieldset>
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-body-sm font-medium">
            {translate('schedulingSettingsOverrides')}
          </legend>
          <p className="text-body-sm text-muted-foreground">
            {translate('schedulingSettingsOverridesHint')}
          </p>
          <ExceptionList
            value={v.overrides}
            onChange={(overrides) => form.set('overrides', overrides)}
          />
          {form.errors.overrides && (
            <p role="alert" className="text-body-sm text-destructive">
              {form.errors.overrides}
            </p>
          )}
        </fieldset>
      </form>
    </SettingsSection>
  )
}
