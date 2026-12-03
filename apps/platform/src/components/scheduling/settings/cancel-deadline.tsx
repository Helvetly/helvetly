'use client'
import { Button } from '@helvetly/ui/components/button'
import { describedBy, FormField } from '@helvetly/ui/components/form-field'
import { Input } from '@helvetly/ui/components/input'
import { SwitchRow } from '@helvetly/ui/components/switch-row'
import { cn } from '@helvetly/ui/lib/utils'
import { ChevronDown } from 'lucide-react'
import { useId, useState } from 'react'

import { NativeSelect } from '@/components/clients/fields'
import { FieldGrid } from '@/components/settings/layout'
import { translate } from '@/lib/i18n'
import {
  advancedDeadline,
  cancelRule,
  noticeUnit,
  weekdayName,
  type CancelDeadline,
  type CancelKind,
  type CancelRule,
} from '@/lib/scheduling-settings'

import { NoticeInput } from './notice-input'
import { WeekdayPicker } from './weekday-picker'

const NO_ERRORS: Record<string, string | undefined> = {}
const KINDS: readonly CancelKind[] = ['notice', 'cutoff', 'week', 'month']
const KIND_LABEL = {
  notice: () => translate('schedulingDeadlineKindNotice'),
  cutoff: () => translate('schedulingDeadlineKindCutoff'),
  week: () => translate('schedulingDeadlineKindWeek'),
  month: () => translate('schedulingDeadlineKindMonth'),
} satisfies Record<CancelKind, () => string>

/** Every half hour of a day, then 24:00 (the end of the day), plus a saved time off the grid. */
function dayClocks(value: string): string[] {
  const all = Array.from(
    { length: 48 },
    (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`,
  )
  all.push('24:00')
  if (value && !all.includes(value)) all.push(value)
  return all.toSorted()
}

/**
 * The free-cancellation deadline: the notice ("Free cancellation until 24 hours before") as it always was, and under
 * "Advanced" the kind of deadline, a deadline of its own for weekend sessions and whether holidays count. Advanced
 * starts open when the policy uses any of it. Errors are keyed as the API's ("rule.time", "weekend.days", …).
 */
export function CancelDeadlineFields({
  id,
  value,
  onChange,
  errors = NO_ERRORS,
}: {
  id: string
  value: CancelDeadline
  onChange: (deadline: CancelDeadline) => void
  errors?: Record<string, string | undefined>
}) {
  const [open, setOpen] = useState(() => advancedDeadline(value))
  const panel = useId()
  const rule = value.rule
  const set = (change: Partial<CancelDeadline>) => onChange({ ...value, ...change })
  const usesDays = [value.rule, value.weekend].some((one) => one && one.kind !== 'notice')
  return (
    <div className="grid gap-4">
      {(rule.kind === 'notice' || rule.kind === 'cutoff') && (
        <NoticeField
          id={`${id}-notice`}
          rule={rule}
          onChange={(next) => set({ rule: next })}
          error={errors['rule.notice_minutes']}
        />
      )}
      <Button
        type="button"
        variant="link"
        size="sm"
        className="justify-self-start px-0"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen(!open)}
      >
        {translate('schedulingDeadlineAdvanced')}
        <ChevronDown
          data-icon="inline-end"
          aria-hidden
          className={cn('transition-transform duration-200', open && 'rotate-180')}
        />
      </Button>
      {open && (
        <div id={panel} className="grid gap-4">
          <RuleFields
            id={`${id}-rule`}
            label={translate('schedulingDeadlineKind')}
            rule={rule}
            onChange={(next) => set({ rule: next })}
            errors={errors}
            at="rule"
          />
          <SwitchRow
            label={translate('schedulingDeadlineWeekend')}
            description={translate('schedulingDeadlineWeekendDescription')}
            checked={value.weekend !== null}
            onCheckedChange={(on) => set({ weekend: on ? cancelRule(rule.kind, rule) : null })}
          />
          {value.weekend && (
            <RuleFields
              id={`${id}-weekend`}
              label={translate('schedulingDeadlineWeekendKind')}
              rule={value.weekend}
              onChange={(next) => set({ weekend: next })}
              errors={errors}
              at="weekend"
              withNotice
            />
          )}
          {usesDays && (
            <SwitchRow
              label={translate('schedulingSettingsCutoffSkipsHolidays')}
              description={translate('schedulingDeadlineSkipHolidaysDescription')}
              checked={value.skip_holidays}
              onCheckedChange={(on) => set({ skip_holidays: on })}
            />
          )}
        </div>
      )}
    </div>
  )
}

function NoticeField({
  id,
  rule,
  onChange,
  error,
}: {
  id: string
  rule: CancelRule
  onChange: (rule: CancelRule) => void
  error?: string
}) {
  const unit = rule.notice_unit || noticeUnit(rule.notice_minutes)
  return (
    <FieldGrid>
      <FormField
        id={id}
        label={translate('schedulingSettingsNotice')}
        width="md"
        error={error}
        status={translate(
          rule.notice_minutes === 0
            ? 'schedulingSettingsNoticeZero'
            : 'schedulingSettingsNoticeZeroHint',
        )}
      >
        <NoticeInput
          id={id}
          value={rule.notice_minutes}
          unit={unit}
          onUnit={(next) => onChange({ ...rule, notice_unit: next })}
          // The unit typed in stays the window's unit, also when the value would read as days.
          onChange={(minutes) => onChange({ ...rule, notice_minutes: minutes, notice_unit: unit })}
          invalid={Boolean(error)}
        />
      </FormField>
    </FieldGrid>
  )
}

function RuleFields({
  id,
  label,
  rule,
  onChange,
  errors,
  at,
  withNotice = false,
}: {
  id: string
  label: string
  rule: CancelRule
  onChange: (rule: CancelRule) => void
  errors: Record<string, string | undefined>
  at: 'rule' | 'weekend'
  withNotice?: boolean
}) {
  const error = (field: string) => errors[`${at}.${field}`]
  const time = (
    <FormField
      id={`${id}-time`}
      label={translate('schedulingDeadlineTime')}
      width="xs"
      error={error('time')}
    >
      {rule.kind === 'cutoff' ? (
        <Input
          {...describedBy(`${id}-time`, error('time'))}
          type="time"
          value={rule.time}
          onChange={(event) => onChange({ ...rule, time: event.target.value })}
        />
      ) : (
        <NativeSelect
          {...describedBy(`${id}-time`, error('time'))}
          className="tabular-nums"
          value={rule.time}
          onChange={(event) => onChange({ ...rule, time: event.target.value })}
        >
          {dayClocks(rule.time).map((clock) => (
            <option key={clock} value={clock}>
              {clock === '24:00' ? translate('schedulingDeadlineEndOfDay') : clock}
            </option>
          ))}
        </NativeSelect>
      )}
    </FormField>
  )
  return (
    <>
      <FieldGrid>
        <FormField
          id={`${id}-kind`}
          label={label}
          width="lg"
          tip={translate('schedulingDeadlineKindTip')}
        >
          <NativeSelect
            id={`${id}-kind`}
            value={rule.kind}
            onChange={(event) =>
              onChange(
                cancelRule(KINDS.find((kind) => kind === event.target.value) ?? rule.kind, rule),
              )
            }
          >
            {KINDS.map((kind) => (
              <option key={kind} value={kind}>
                {KIND_LABEL[kind]()}
              </option>
            ))}
          </NativeSelect>
        </FormField>
      </FieldGrid>
      {withNotice && (rule.kind === 'notice' || rule.kind === 'cutoff') && (
        <NoticeField
          id={`${id}-notice`}
          rule={rule}
          onChange={onChange}
          error={error('notice_minutes')}
        />
      )}
      {rule.kind === 'cutoff' && (
        <>
          <FieldGrid>{time}</FieldGrid>
          <FormField
            id={`${id}-days`}
            label={translate('schedulingSettingsCutoffDays')}
            group
            error={error('days')}
          >
            <WeekdayPicker
              label={translate('schedulingSettingsCutoffDays')}
              value={rule.days ?? []}
              onChange={(days) => onChange({ ...rule, days })}
            />
          </FormField>
        </>
      )}
      {rule.kind === 'week' && (
        <FieldGrid>
          <FormField id={`${id}-weekday`} label={translate('schedulingDeadlineWeekday')} width="sm">
            <NativeSelect
              id={`${id}-weekday`}
              value={rule.weekday}
              onChange={(event) => onChange({ ...rule, weekday: Number(event.target.value) })}
            >
              {[1, 2, 3, 4, 5, 6, 7].map((day) => (
                <option key={day} value={day}>
                  {weekdayName(day, 'long')}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          {time}
        </FieldGrid>
      )}
      {rule.kind === 'month' && (
        <FieldGrid>
          <FormField id={`${id}-day`} label={translate('schedulingDeadlineDay')} width="sm">
            <NativeSelect
              id={`${id}-day`}
              value={rule.day}
              onChange={(event) => onChange({ ...rule, day: Number(event.target.value) })}
            >
              <option value={0}>{translate('schedulingDeadlineLastDay')}</option>
              {Array.from({ length: 30 }, (_, i) => i + 1).map((day) => (
                <option key={day} value={day}>
                  {day}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          {time}
        </FieldGrid>
      )}
    </>
  )
}
