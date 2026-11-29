'use client'
import { formatLocale, languageTag, locale, localeDetails, regionalTag } from '@helvetly/i18n'
import { useMemo } from 'react'

import { Combobox, type Option } from '@/components/clients/fields'
import { translate } from '@/lib/i18n'

/** The usual regions first; any region Intl knows can still be saved through the API and is then listed too. */
const COMMON_FORMATS = [
  'en-US',
  'en-GB',
  'en-CA',
  'en-AU',
  'en-IE',
  'en-IN',
  'de-CH',
  'de-DE',
  'de-AT',
  'fr-CH',
  'fr-FR',
  'fr-BE',
  'fr-CA',
  'it-CH',
  'it-IT',
  'nl-NL',
  'nl-BE',
  'pl-PL',
  'cs-CZ',
  'sv-SE',
  'da-DK',
  'nb-NO',
  'fi-FI',
  'es-ES',
  'es-MX',
  'pt-PT',
  'pt-BR',
  'ja-JP',
]

const SAMPLE_DAY = Date.UTC(2026, 11, 31)

/** "1,234.56 · 12/31/2026": how `tag` writes an amount and a date. */
export function formatSample(tag: string): string {
  const amount = new Intl.NumberFormat(tag, { minimumFractionDigits: 2 }).format(1234.56)
  const day = new Intl.DateTimeFormat(tag, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(SAMPLE_DAY)
  // The app writes Swiss grouping with the typographic apostrophe (formatAmount), so the sample does too.
  return `${amount.replaceAll("'", '’')} · ${day}`
}

/** What "Automatic" means in this browser: its first language with a region, else the language's own format. */
const browserFormat = () =>
  formatLocale(
    { getItem: () => null },
    typeof navigator === 'undefined' ? [] : navigator.languages,
    localeDetails(locale).numberLocale,
  )

/** Automatic first, then every common region (and `current`) by its name in the interface language. */
export function numberFormatOptions(current: string, browser = browserFormat()): Option[] {
  const names = new Intl.DisplayNames([languageTag], { type: 'language' })
  const saved = regionalTag(current)
  const tags =
    saved && !COMMON_FORMATS.includes(saved) ? [...COMMON_FORMATS, saved] : COMMON_FORMATS
  return [
    { value: '', label: translate('automaticBrowser'), hint: formatSample(browser) },
    ...tags
      .map((tag) => ({ value: tag, label: names.of(tag) ?? tag, hint: formatSample(tag) }))
      .toSorted((a, b) => a.label.localeCompare(b.label, languageTag)),
  ]
}

/** The workspace's number and date format: '' is each browser's own region. */
export function NumberFormatSelect({
  id,
  value,
  onChange,
  invalid,
}: {
  id: string
  value: string
  onChange: (tag: string) => void
  invalid?: boolean
}) {
  const options = useMemo(() => numberFormatOptions(value), [value])
  return (
    <Combobox
      id={id}
      value={value}
      options={options}
      renderValue={(option) => (
        <span className="flex items-baseline gap-2">
          {option.label}
          <span className="text-muted-foreground tabular-nums">{option.hint}</span>
        </span>
      )}
      contentClassName="w-96"
      invalid={invalid}
      placeholder={translate('chooseARegion')}
      onChange={onChange}
    />
  )
}
