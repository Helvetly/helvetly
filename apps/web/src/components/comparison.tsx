import type { Locale } from '@helvetly/i18n'
import { HelpPopover } from '@helvetly/ui/components/help-popover'
import { Logo } from '@helvetly/ui/components/logo'
import { Check, Minus } from 'lucide-react'
import Image from 'next/image'
import type { ReactNode } from 'react'

import { OfferPrice } from '@/components/offer-provider'
import { cn } from '@/lib/cn'
import {
  cellOf,
  type Competitor,
  compareIn,
  type Entry,
  NOT_COMPARED,
  PRICE_ROWS,
  type RowKey,
} from '@/lib/compare'
import { translatorFor } from '@/lib/i18n'
import { TEAM_SIZES } from '@/lib/team-pricing'

// The shared body of every comparison page: the yearly prices by team size and the table by section. A wide screen
// gets one table with a sticky header; a phone gets one two-column card per section.

const logoClass = 'size-6 shrink-0 rounded-md bg-white p-0.5 ring-1 ring-black/5'

function HelvetlyMark({ lang }: { lang: Locale }) {
  return (
    <span className="flex items-center gap-2">
      <Logo className={logoClass} />
      {translatorFor(lang)('helvetly')}
    </span>
  )
}

function TheirMark({ them }: { them: Competitor }) {
  return (
    <span className="flex items-center gap-2">
      <Image src={them.logo} alt="" width={24} height={24} className={logoClass} />
      {them.name}
    </span>
  )
}

/** A tick, a dash or a short value, with its note behind a (?). */
function CompareValue({
  lang,
  entry,
  label,
  price = false,
}: {
  lang: Locale
  entry: Entry
  label: string
  price?: boolean
}) {
  const translate = translatorFor(lang)
  const { value, note } = cellOf(entry)
  let shown: ReactNode
  if (value === NOT_COMPARED) shown = translate('cmpNotCompared')
  else if (value === true)
    shown = (
      <>
        <Check aria-hidden className="size-4 text-brand" />
        <span className="sr-only">{translate('yes')}</span>
      </>
    )
  else if (value === null) shown = translate('notFoundOnTheirWebsite')
  else if (value === false)
    shown = (
      <>
        <Minus aria-hidden className="size-4 text-placeholder" />
        <span className="sr-only">{translate('notOffered')}</span>
      </>
    )
  else shown = <span>{value}</span>
  return (
    <span className="inline-flex items-center gap-1.5">
      {price ? <OfferPrice>{shown}</OfferPrice> : shown}
      {note && (
        <HelpPopover label={translate('cmpAbout', { label })} title={label}>
          <p className="text-muted-foreground">{note}</p>
        </HelpPopover>
      )}
    </span>
  )
}

/** What a year costs for 1, 3 and 5 people, Helvetly's plans beside the other product's package. A phone gets
 * one row per plan with its three prices beneath, since no language's labels fit four columns there. */
export function PriceBlock({ lang, them }: { lang: Locale; them: Competitor }) {
  const translate = translatorFor(lang)
  const { HELVETLY_YEARLY } = compareIn(lang)
  const cell = 'px-4 py-3 text-right tabular-nums'
  const ours = HELVETLY_YEARLY.map(({ id, plan, prices }) => ({
    id,
    mark: (
      <span className="flex items-center gap-2">
        <Logo className={logoClass} />
        {translate('helvetly')} {plan}
      </span>
    ),
    prices: prices.map((price, i) => <OfferPrice key={TEAM_SIZES[i]}>{price}</OfferPrice>),
  }))
  const theirMark = (
    <span className="flex items-center gap-2">
      <Image src={them.logo} alt="" width={24} height={24} className={logoClass} />
      {them.name} {them.yearly.plan}
      <HelpPopover
        label={translate('cmpAbout', { label: them.name })}
        title={`${them.name} ${them.yearly.plan}`}
      >
        <p className="text-muted-foreground">{them.yearly.note}</p>
      </HelpPopover>
    </span>
  )
  const theirPrices = them.yearly.prices.map(
    (price) =>
      price ?? (
        <>
          <Minus aria-hidden className="inline-block size-4 text-placeholder" />
          <span className="sr-only">{translate('notFoundOnTheirWebsite')}</span>
        </>
      ),
  )
  const people = TEAM_SIZES.map((count) => translate('cmpPeople', { count }))
  return (
    <section
      data-reveal
      aria-label={translate('cmpYearByTeamSize')}
      className="border-site-line relative overflow-hidden rounded-3xl border"
    >
      <table className="hidden w-full border-collapse text-left text-body sm:table">
        <caption className="sr-only">{translate('cmpYearByTeamSize')}</caption>
        <thead className="bg-site-tint text-body-sm text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-3 font-medium">
              {translate('cmpAYear')}
            </th>
            {people.map((label) => (
              <th key={label} scope="col" className={cn(cell, 'font-medium')}>
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ours.map(({ id, mark, prices }) => (
            <tr key={id} className="border-site-line bg-mint/25 border-t">
              <th scope="row" className="px-4 py-3 font-medium">
                {mark}
              </th>
              {prices.map((price, i) => (
                <td key={TEAM_SIZES[i]} className={cn(cell, 'font-medium')}>
                  {price}
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-site-line border-t text-muted-foreground">
            <th scope="row" className="px-4 py-3 font-normal">
              {theirMark}
            </th>
            {theirPrices.map((price, i) => (
              <td key={TEAM_SIZES[i]} className={cell}>
                {price}
              </td>
            ))}
          </tr>
        </tbody>
      </table>

      <ul className="text-body sm:hidden">
        <li
          aria-hidden
          className="bg-site-tint px-4 py-2.5 text-body-sm font-medium text-muted-foreground"
        >
          {translate('cmpAYear')}
        </li>
        {[
          ...ours.map((row) => ({ ...row, theirs: false })),
          { id: 'theirs', mark: theirMark, prices: theirPrices, theirs: true },
        ].map(({ id, mark, prices, theirs }) => (
          <li
            key={id}
            className={cn(
              'border-site-line border-t px-4 py-3',
              theirs ? 'text-muted-foreground' : 'bg-mint/25 font-medium',
            )}
          >
            {mark}
            <dl className="mt-2 grid grid-cols-3 gap-3">
              {prices.map((price, i) => (
                <div key={TEAM_SIZES[i]}>
                  <dt className="text-body-sm font-normal text-muted-foreground">{people[i]}</dt>
                  <dd className="tabular-nums">{price}</dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Feature by feature, grouped by section. */
export function CompareTable({
  lang,
  them,
  prices = false,
}: {
  lang: Locale
  them: Competitor
  prices?: boolean
}) {
  const translate = translatorFor(lang)
  const { ROW_GROUPS, OURS } = compareIn(lang)
  const sections = ROW_GROUPS.filter(({ rows }) => PRICE_ROWS.has(rows[0]!.key) === prices)
  const ours = (key: RowKey, label: string) => (
    <CompareValue lang={lang} entry={OURS[key]} label={label} price={PRICE_ROWS.has(key)} />
  )
  const theirs = (key: RowKey, label: string) => (
    <CompareValue lang={lang} entry={them.rows[key]} label={`${them.name}: ${label}`} />
  )

  return (
    <>
      {/* overflow-clip keeps the rounded corners without making a scroll box, so the header can stick. */}
      <div
        data-reveal
        className="border-site-line hidden overflow-clip rounded-3xl border md:block"
      >
        <table className="w-full table-fixed border-collapse text-left">
          <caption className="sr-only">
            {translate('helvetlyComparedWith')}
            {them.name}
          </caption>
          <thead>
            <tr>
              <th scope="col" className="bg-site-tint sticky top-18 z-10 w-2/5 p-4">
                <span className="sr-only">{translate('cmpFeature')}</span>
              </th>
              <th
                scope="col"
                className="bg-mint sticky top-18 z-10 p-4 text-title-sm font-semibold"
              >
                <HelvetlyMark lang={lang} />
              </th>
              <th
                scope="col"
                className="bg-site-tint sticky top-18 z-10 p-4 text-title-sm font-semibold text-muted-foreground"
              >
                <TheirMark them={them} />
              </th>
            </tr>
          </thead>
          {sections.map(({ group, rows }) => (
            <tbody key={group}>
              <tr className="border-site-line bg-site-tint border-t">
                <th
                  scope="rowgroup"
                  colSpan={3}
                  className="px-4 py-2.5 text-body-sm font-medium text-muted-foreground"
                >
                  {group}
                </th>
              </tr>
              {rows.map(({ key, label }) => (
                <tr key={key} className="border-site-line border-t">
                  <th scope="row" className="px-4 py-3 text-body font-normal">
                    {label}
                  </th>
                  {/* Helvetly's column is tinted, so it reads as one band down the table. */}
                  <td className="bg-mint/25 px-4 py-3 text-body font-medium">{ours(key, label)}</td>
                  <td className="px-4 py-3 text-body text-muted-foreground">
                    {theirs(key, label)}
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>

      <div className="grid gap-4 md:hidden">
        {sections.map(({ group, rows }) => (
          <section
            key={group}
            aria-label={group}
            className="border-site-line overflow-hidden rounded-3xl border"
          >
            <h3 className="bg-site-tint px-4 py-2.5 text-body-sm font-medium text-muted-foreground">
              {group}
            </h3>
            <div
              aria-hidden
              className="border-site-line grid grid-cols-2 border-t text-body-sm font-semibold"
            >
              <span className="bg-mint/25 px-4 py-2">
                <HelvetlyMark lang={lang} />
              </span>
              <span className="px-4 py-2 text-muted-foreground">
                <TheirMark them={them} />
              </span>
            </div>
            <dl>
              {rows.map(({ key, label }) => (
                <div key={key} className="border-site-line border-t">
                  <dt className="px-4 pt-3 text-body-sm text-muted-foreground">{label}</dt>
                  <dd className="grid grid-cols-2 text-body">
                    <span className="px-4 py-2 font-medium">
                      <span className="sr-only">{translate('helvetly')}: </span>
                      {ours(key, label)}
                    </span>
                    <span className="px-4 py-2 text-muted-foreground">
                      <span className="sr-only">{them.name}: </span>
                      {theirs(key, label)}
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </>
  )
}
