'use client'

import { Button } from '@helvetly/ui/components/button'
import { ButtonGroup } from '@helvetly/ui/components/button-group'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@helvetly/ui/components/dropdown-menu'
import { cn } from '@helvetly/ui/lib/utils'
import { ChevronDown } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'

import { Combobox, inputClass } from '@/components/clients/fields'
import { HelpTip } from '@/components/settings/help-tip'
import { TypeCodesEditor } from '@/components/settings/type-codes-editor'
import { translate } from '@/lib/i18n'
import {
  exampleNumber,
  hasCountryNumberFormats,
  numberFormatsFor,
  today,
  useInvoiceSettings,
  type NumberFormat,
} from '@/lib/invoices'

const CUSTOM = 'custom'

const YEARS = [
  { token: '{YYYY}', label: translate('numberTokenYear') },
  { token: '{YY}', label: translate('numberTokenShortYear') },
] as const
type YearToken = (typeof YEARS)[number]['token']
const isYearToken = (value: string): value is YearToken => YEARS.some((y) => y.token === value)

/** The running number's width: {N} prints 7, {NNNN} 0007; the API takes {N} to {NNNNNN}. */
const RUNNING = ['{N}', '{NN}', '{NNN}', '{NNNN}', '{NNNNN}', '{NNNNNN}']
const RUNNING_TOKEN = /\{N{1,6}\}/
const runningSample = (token: string) => '7'.padStart(token.length - 2, '0')

/** A placeholder's button: its name, the placeholder itself on hover. */
function TokenButton({
  token,
  label,
  onInsert,
}: {
  token: string
  label: ReactNode
  onInsert: (token: string) => void
}) {
  return (
    <Button type="button" variant="outline" size="xs" title={token} onClick={() => onInsert(token)}>
      {label}
    </Button>
  )
}

/** The number format: a preset, each shown as the number it makes today, or one's own with placeholders.
 * Settings → Documents and the welcome share it. */
export function NumberFormatField({
  id,
  country,
  value,
  invalid,
  onChange,
  aside,
}: {
  id: string
  /** The seller's country, which picks the presets. */
  country: string | undefined
  value: NumberFormat
  invalid?: boolean
  onChange: (format: NumberFormat) => void
  /** Beside the select, in a column of its own, so the custom format below has the select's width. */
  aside?: ReactNode
}) {
  const date = today()
  const codes = useInvoiceSettings().data?.type_codes
  const [customChosen, setCustomChosen] = useState(false)
  const [year, setYear] = useState<YearToken>(
    value.includes('{YY}') && !value.includes('{YYYY}') ? '{YY}' : '{YYYY}',
  )
  const running = value.match(RUNNING_TOKEN)?.[0] ?? '{NNN}'
  const presets = numberFormatsFor(country)
  const custom = customChosen || !presets.includes(value)
  const input = useRef<HTMLInputElement>(null)
  const insert = (token: string) => {
    const field = input.current
    const start = field?.selectionStart ?? value.length
    const end = field?.selectionEnd ?? value.length
    onChange(value.slice(0, start) + token + value.slice(end))
    requestAnimationFrame(() => {
      field?.focus()
      field?.setSelectionRange(start + token.length, start + token.length)
    })
  }
  // The select and the custom format share one width: each row keeps an icon column of the same size.
  return (
    <div className="@container grid gap-2">
      <div className="grid gap-2 @2xl:grid-cols-2">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <Combobox
              id={id}
              value={custom ? CUSTOM : value}
              options={[
                ...presets.map((format, index) => ({
                  value: format,
                  label: exampleNumber(format, date, 1, 'invoice', codes),
                  hint: format,
                  adornment: index === 0 && country && hasCountryNumberFormats(country) && (
                    <span className="shrink-0 rounded-full bg-muted px-1.5 py-px text-micro text-muted-foreground">
                      {translate('numberFormatUsualIn', { country })}
                    </span>
                  ),
                })),
                { value: CUSTOM, label: translate('customNumberFormat') },
              ]}
              renderValue={(option) => (
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className={cn('shrink-0', option.value !== CUSTOM && 'font-code')}>
                    {option.label}
                  </span>
                  {option.hint && (
                    <span className="min-w-0 truncate text-body-sm text-muted-foreground">
                      {option.hint}
                    </span>
                  )}
                </span>
              )}
              placeholder={translate('chooseAFormat')}
              onChange={(format) => {
                setCustomChosen(format === CUSTOM)
                if (format !== CUSTOM) onChange(format)
              }}
            />
          </div>
          {/* (i) and, in settings, a preset's cog: the codes change without a format of one's own. The welcome
              has neither, so its select keeps the other fields' width until a custom format needs the column. */}
          {(aside || custom) && (
            <span className="flex h-9 w-12 shrink-0 items-center gap-1.5">
              {aside}
              {aside && !custom && <TypeCodesEditor format={value} saved={codes} />}
            </span>
          )}
        </div>
        {custom && (
          <div className="flex items-start gap-2">
            <input
              ref={input}
              aria-label={translate('customNumberFormat')}
              aria-invalid={invalid || undefined}
              className={cn(inputClass, 'font-code min-w-0 flex-1')}
              value={value}
              maxLength={40}
              spellCheck={false}
              autoComplete="off"
              onChange={(event) => onChange(event.target.value)}
            />
            <span className="flex h-9 w-12 shrink-0 items-center">
              <HelpTip label={translate('customNumberFormat')}>
                {translate('numberFormatHelp')}
              </HelpTip>
            </span>
          </div>
        )}
      </div>
      {custom && (
        <fieldset
          aria-label={translate('insertAPlaceholder')}
          className="flex min-w-0 flex-wrap gap-1.5"
        >
          <ButtonGroup>
            <TokenButton
              token={year}
              label={
                <>
                  {translate('numberTokenYear')}{' '}
                  <span className="font-code text-muted-foreground">
                    {year === '{YY}' ? date.slice(2, 4) : date.slice(0, 4)}
                  </span>
                </>
              }
              onInsert={insert}
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  aria-label={translate('yearFormat')}
                >
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuRadioGroup
                  value={year}
                  onValueChange={(token) => {
                    if (isYearToken(token)) setYear(token)
                  }}
                >
                  {YEARS.map(({ token, label }) => (
                    <DropdownMenuRadioItem key={token} value={token}>
                      <span className="font-code">
                        {token === '{YY}' ? date.slice(2, 4) : date.slice(0, 4)}
                      </span>
                      <span className="text-muted-foreground">{label}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </ButtonGroup>
          <TokenButton token="{MM}" label={translate('numberTokenMonth')} onInsert={insert} />
          <TokenButton token="{DD}" label={translate('numberTokenDay')} onInsert={insert} />
          <ButtonGroup>
            <TokenButton token="{TYPE}" label={translate('numberTokenType')} onInsert={insert} />
            <TypeCodesEditor format={value} saved={codes} />
          </ButtonGroup>
          <ButtonGroup>
            {/* The running number goes in once: a second press, or another width, replaces it. */}
            <TokenButton
              token={running}
              label={
                <>
                  {translate('numberTokenRunning')}{' '}
                  <span className="font-code text-muted-foreground">{runningSample(running)}</span>
                </>
              }
              onInsert={(token) =>
                RUNNING_TOKEN.test(value)
                  ? onChange(value.replace(RUNNING_TOKEN, token))
                  : insert(token)
              }
            />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  type="button"
                  variant="outline"
                  size="icon-xs"
                  aria-label={translate('runningNumberWidth')}
                >
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuRadioGroup
                  value={running}
                  onValueChange={(token) =>
                    onChange(
                      RUNNING_TOKEN.test(value)
                        ? value.replace(RUNNING_TOKEN, token)
                        : value + token,
                    )
                  }
                >
                  {RUNNING.map((token) => (
                    <DropdownMenuRadioItem key={token} value={token}>
                      <span className="font-code">{runningSample(token)}</span>
                      <span className="font-code text-muted-foreground">{token}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </ButtonGroup>
        </fieldset>
      )}
    </div>
  )
}
