'use client'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'

import { FeatureLockNotice, useFeatureLock } from '@/components/billing/feature-lock'
import { NativeSelect } from '@/components/clients/fields'
import { LoadError } from '@/components/load-error'
import { HelpTip } from '@/components/settings/help-tip'
import {
  DIGEST_FREQUENCIES,
  engagementSettingsKey,
  getEngagementSettings,
  putEngagementSettings,
  type DigestFrequency,
  type EngagementSettings,
} from '@/lib/engagements'
import { translate } from '@/lib/i18n'
import { useSession } from '@/lib/queries'
import { WEEKDAYS, weekdayName } from '@/lib/scheduling'

const frequencyLabel = (choice: DigestFrequency | 'off') =>
  ({
    off: translate('roundupOff'),
    daily: translate('roundupDaily'),
    weekly: translate('roundupWeekly'),
    biweekly: translate('roundupBiweekly'),
    monthly: translate('roundupMonthly'),
  })[choice]

/**
 * The workspace roundup email (engagements to invoice or ending, instalments, dunning notices): one schedule per
 * workspace that owners and admins hold, saved as soon as it is chosen. Off is the roundup's switch; a weekly or
 * biweekly roundup also picks its day. Turning it on needs engagement automation; off stays possible.
 */
export function DigestPreference() {
  const client = useQueryClient()
  const role = useSession().data?.role
  const canManage = role === 'owner' || role === 'admin'
  const lock = useFeatureLock('automations')
  const settings = useQuery({
    queryKey: engagementSettingsKey,
    queryFn: getEngagementSettings,
    enabled: canManage,
  })
  const save = useMutation({
    mutationFn: putEngagementSettings,
    onMutate: async (body) => {
      await client.cancelQueries({ queryKey: engagementSettingsKey })
      const before = client.getQueryData(engagementSettingsKey)
      client.setQueryData(engagementSettingsKey, body)
      return { before }
    },
    onError: (_error, _body, context) => {
      client.setQueryData(engagementSettingsKey, context?.before)
      toast.error(translate('couldNotChangeTheRoundup'))
    },
  })
  if (!canManage) return null
  const current = settings.data
  const on = current?.digest ?? false
  const title = translate('workspaceRoundupEmail')
  if (settings.error)
    return <LoadError what={title} error={settings.error} onRetry={() => void settings.refetch()} />
  const change = (next: Partial<EngagementSettings>) =>
    current && save.mutate({ ...current, ...next })
  const choice = on && current ? current.digest_frequency : 'off'
  const disabled = !current || save.isPending
  return (
    <div className="grid gap-2 rounded-lg border px-3.5 py-3">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-body font-medium">
          {title}
          <HelpTip label={translate('about', { children: title })}>
            {translate('workspaceRoundupEmailHelp')}
          </HelpTip>
        </span>
        <div className="flex flex-wrap gap-2">
          {on && (choice === 'weekly' || choice === 'biweekly') && (
            <NativeSelect
              aria-label={translate('roundupDay')}
              value={current?.digest_weekday ?? 1}
              disabled={disabled}
              onChange={(e) => change({ digest_weekday: Number(e.target.value) })}
            >
              {WEEKDAYS.map((day, i) => (
                // Monday first; the API counts from Sunday = 0.
                <option key={day} value={(i + 1) % 7}>
                  {weekdayName(day, 'long')}
                </option>
              ))}
            </NativeSelect>
          )}
          <NativeSelect
            aria-label={title}
            value={choice}
            disabled={disabled}
            onChange={(e) => {
              const frequency = DIGEST_FREQUENCIES.find((value) => value === e.target.value)
              change(frequency ? { digest: true, digest_frequency: frequency } : { digest: false })
            }}
          >
            {(['off', ...DIGEST_FREQUENCIES] as const).map((value) => (
              // Switching off always works; only turning on needs the plan.
              <option key={value} value={value} disabled={value !== 'off' && Boolean(lock) && !on}>
                {frequencyLabel(value)}
              </option>
            ))}
          </NativeSelect>
        </div>
      </div>
      {lock && !on && <FeatureLockNotice lock={lock} kept={translate('dailyEMailDigestKept')} />}
    </div>
  )
}
