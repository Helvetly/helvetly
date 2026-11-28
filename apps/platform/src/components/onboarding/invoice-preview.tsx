import { cn } from '@helvetly/ui/lib/utils'
import Image from 'next/image'
import { Fragment } from 'react'

import { COUNTRY_OPTIONS } from '@/components/clients/fields'
import { LOGO_BOX_ASPECT } from '@/components/shared/document-logo-frame'
import { streetLine } from '@/lib/clients'
import { translate, translateFor } from '@/lib/i18n'
import {
  DEFAULT_TERMS_DAYS,
  ibanInfo,
  toCents,
  type DocLanguage,
  type InvoiceSettings,
} from '@/lib/invoices'

import { vatNumber, type Values } from './onboarding-model'

const WORDS: Record<
  DocLanguage,
  {
    invoice: string
    vat: string
    vatIncluded: string
    total: string
    terms: (days: number) => string
    pay: string
  }
> = {
  de: {
    invoice: 'Rechnung',
    vat: 'MWST',
    vatIncluded: 'inkl. MWST',
    total: 'Total',
    terms: (days) => `Zahlbar innert ${days} Tagen`,
    pay: 'Zahlteil',
  },
  fr: {
    invoice: 'Facture',
    vat: 'TVA',
    vatIncluded: 'dont TVA',
    total: 'Total',
    terms: (days) => `Payable dans les ${days} jours`,
    pay: 'Section paiement',
  },
  it: {
    invoice: 'Fattura',
    vat: 'IVA',
    vatIncluded: 'di cui IVA',
    total: 'Totale',
    terms: (days) => `Pagabile entro ${days} giorni`,
    pay: 'Sezione pagamento',
  },
  en: {
    invoice: 'Invoice',
    vat: 'VAT',
    vatIncluded: 'incl. VAT',
    total: 'Total',
    terms: (days) => `Payable within ${days} days`,
    pay: 'Payment part',
  },
}

const LINES = [
  { text: translate('consulting'), amount: 1800 },
  { text: translate('bookkeeping'), amount: 650 },
]

/** The VAT settings the sample follows; the welcome never asks for them. */
type PreviewVat = Pick<InvoiceSettings, 'default_vat_rate' | 'default_vat_mode'>

/**
 * The sample's VAT and total in cents, rounded like the API's calculator (half away from zero, rate in hundredths
 * of a percent): gross prices contain their VAT, net prices get it added.
 */
function sampleTotals(registered: boolean, vat: PreviewVat | undefined) {
  const base = BigInt(LINES.reduce((sum, line) => sum + line.amount, 0)) * 100n
  if (!registered || !vat) return { rate: 0n, inclusive: false, vat: 0n, total: base }
  const rate = toCents(vat.default_vat_rate)
  const inclusive = vat.default_vat_mode === 'inclusive'
  const divisor = inclusive ? 10_000n + rate : 10_000n
  const amount = (2n * base * rate + divisor) / (2n * divisor)
  return { rate, inclusive, vat: amount, total: inclusive ? base : base + amount }
}

/** Amounts as they print: in the document's language, grouped the way the company's country writes them. */
const money = (amount: number, currency: string, language: string, country: string) =>
  `${currency} ${amount.toLocaleString(`${language}-${country}`, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** A gray bar where a value is still missing. */
const Gap = ({ className }: { className?: string }) => (
  <span className={cn('inline-block h-2 rounded-full bg-neutral-200', className)} />
)

/**
 * The welcome's right half: the first page of an invoice that fills in as the company is typed.
 * Always on white, like the PDF.
 */
export function InvoicePreview({
  values,
  logo,
  vat,
}: {
  values: Values | null
  logo: string | null
  vat: PreviewVat | undefined
}) {
  const language = values?.language ?? 'de'
  const documentText = translateFor(language)
  const countryCode = values?.country || 'CH'
  const words = WORDS[language]
  const currency = values?.currency ?? 'CHF'
  const days = values?.default_terms_days ?? DEFAULT_TERMS_DAYS
  const totals = sampleTotals(!!values?.vat_registered, vat)
  const locale = `${language}-${countryCode}`
  const rate = (Number(totals.rate) / 100).toLocaleString(locale, { maximumFractionDigits: 2 })
  const country = COUNTRY_OPTIONS.find((option) => option.value === values?.country)?.label
  const iban = values && ibanInfo(values.iban)
  const payment = [
    [documentText('invoiceAccountHolder'), iban?.valid ? values?.name.trim() : ''],
    [documentText('invoiceBankName'), values?.bank_name.trim()],
    ['SWIFT / BIC', values?.bic.replace(/\s/g, '').toUpperCase()],
    ['IBAN', iban?.valid ? iban.formatted : ''],
  ].filter(([, value]) => value)
  const place = [values?.zip, values?.city].filter(Boolean).join(' ')
  const street = values ? streetLine(values) : ''

  return (
    <div className="relative w-full max-w-[25rem] rounded-xl bg-white p-7 text-[10.5px] leading-relaxed text-neutral-900 shadow-[0_24px_60px_-20px_rgb(0_0_0/0.35),0_2px_8px_rgb(0_0_0/0.06)] ring-1 ring-black/5">
      <div className="flex items-start justify-between gap-4">
        <span
          className="relative flex h-9 shrink-0 items-center"
          // The PDFs' logo box (75 × 18 mm), so the logo shows here at the shape it prints.
          style={{ aspectRatio: LOGO_BOX_ASPECT }}
        >
          {logo ? (
            <Image
              src={logo}
              alt=""
              fill
              unoptimized
              sizes="150px"
              className="object-contain object-left"
            />
          ) : (
            <span className="flex size-full items-center justify-center rounded-md border border-dashed border-neutral-300 text-[9px] text-neutral-500">
              {translate('logo')}
            </span>
          )}
        </span>
        <span className="grid min-w-0 justify-items-end gap-0.5 text-right">
          {values?.name ? (
            <span className="max-w-44 truncate font-semibold">{values.name}</span>
          ) : (
            <Gap className="w-28" />
          )}
          {street ? <span>{street}</span> : <Gap className="mt-1 w-20" />}
          {place ? <span>{place}</span> : <Gap className="mt-1 w-16" />}
          {country && <span className="text-neutral-500">{country}</span>}
          {values?.vat_registered && values.vat_number && (
            <span className="text-neutral-500">{vatNumber(values)}</span>
          )}
        </span>
      </div>

      <p className="mt-8 text-[15px] font-semibold tracking-tight">{words.invoice} 2026-001</p>
      <div className="mt-4 grid gap-1.5 border-t border-neutral-200 pt-3">
        {LINES.map((line) => (
          <p key={line.text} className="flex justify-between gap-4">
            <span>{line.text}</span>
            <span className="tabular-nums">
              {money(line.amount, currency, language, countryCode)}
            </span>
          </p>
        ))}
        {values?.vat_registered && vat && (
          <p className="flex justify-between gap-4 text-neutral-500">
            <span>
              {totals.inclusive ? words.vatIncluded : words.vat} {rate}%
            </span>
            <span className="tabular-nums">
              {money(Number(totals.vat) / 100, currency, language, countryCode)}
            </span>
          </p>
        )}
        <p className="mt-1 flex justify-between gap-4 border-t border-neutral-200 pt-2 font-semibold">
          <span>{words.total}</span>
          <span className="tabular-nums">
            {money(Number(totals.total) / 100, currency, language, countryCode)}
          </span>
        </p>
      </div>
      <p className="mt-3 text-neutral-500">{words.terms(days)}</p>

      {payment.length > 0 && (
        <section aria-label={documentText('invoicePaymentDetails')} className="mt-4">
          <p className="mb-1 font-semibold">{documentText('invoicePaymentDetails')}</p>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-0.5">
            {payment.map(([label, value]) => (
              <Fragment key={label}>
                <dt className="text-neutral-600">{label}</dt>
                <dd className="wrap-anywhere">{value}</dd>
              </Fragment>
            ))}
          </dl>
        </section>
      )}

      {/* The QR bill's payment part, as on the PDF's last page. */}
      <div className="mt-6 flex gap-4 border-t border-dashed border-neutral-300 pt-4">
        <span
          aria-hidden
          className="grid size-16 shrink-0 grid-cols-6 gap-px rounded-sm bg-white p-1 ring-1 ring-neutral-300"
        >
          {Array.from({ length: 36 }, (_, i) => (
            <span key={i} className={(i * 7 + (i >> 2)) % 3 === 0 ? 'bg-neutral-900' : ''} />
          ))}
        </span>
        <span className="grid min-w-0 content-start gap-0.5">
          <span className="font-semibold">{words.pay}</span>
          {iban?.valid ? (
            <span className="font-code text-[9.5px]">{iban.formatted}</span>
          ) : (
            <Gap className="mt-1 w-36" />
          )}
          {values?.name ? (
            <span className="truncate">{values.name}</span>
          ) : (
            <Gap className="mt-1 w-24" />
          )}
        </span>
      </div>
    </div>
  )
}
