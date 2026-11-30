'use client'
import { localizedHref } from '@helvetly/i18n'
// Small pieces every portal screen shares: page header, card, section states, file and invoice bits.
import { Avatar, AvatarFallback, AvatarImage } from '@helvetly/ui/components/avatar'
import { Badge, TONES, type Tone } from '@helvetly/ui/components/badge'
import { Button } from '@helvetly/ui/components/button'
import { EmptyState as SharedEmptyState } from '@helvetly/ui/components/empty-state'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@helvetly/ui/components/tabs'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { STATUS_TONES } from '@helvetly/ui/lib/status-tones'
import { cn } from '@helvetly/ui/lib/utils'
import {
  ArrowRight,
  Download,
  File,
  FileImage,
  FileSpreadsheet,
  FileText,
  RotateCw,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'

import { translate } from '@/lib/i18n'
import { portalInvoicePdfUrl, type PortalInvoice } from '@/lib/portal'
import { scoped } from '@/lib/scope'
import { initialsOf } from '@/lib/text'

/** The one page frame: the header, every signed-in page and the booking page share its width, centred. */
export const containerClass = 'mx-auto w-full max-w-6xl px-4 sm:px-6 lg:px-8'
/** Every portal card: the card surface with a hairline border tinted by the accent, large calm corners, no shadow. */
export const cardClass =
  'rounded-3xl border border-[color-mix(in_oklch,var(--brand-solid)_16%,var(--border))] bg-card'
/** A list row inside a card: the same side padding as a card's `p-5 sm:p-6`, a quiet hover tint. */
export const rowClass =
  'flex items-center gap-3 px-5 py-4 transition-colors hover:bg-muted/50 sm:gap-4 sm:px-6'
/** A card's secondary line: readable size and contrast, never the tiny grey of a caption. */
export const metaClass = 'text-body text-muted-foreground'
/** A card's small uppercase label ("NEXT SESSION", "AMOUNT DUE"). */
export const labelClass = 'text-caption font-medium tracking-wider text-muted-foreground uppercase'

/**
 * The page behind every portal screen: a soft lavender wash in light, near-black in dark, both with violet and blue
 * glows at the top. The portal's accent is violet: the brand tokens (links, date tiles, the active tab, focus rings)
 * take the violet ones here, so both themes come from the same semantic tokens. The glow is decorative.
 */
export function PortalCanvas({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div
      className={cn(
        '[--brand-solid:var(--violet-solid)] [--brand-surface:var(--violet-surface)] [--brand:var(--violet)] [--link:var(--violet)] [--ring:var(--violet-solid)]',
        'relative isolate min-h-svh bg-[color-mix(in_oklch,var(--violet-surface)_45%,var(--card))] text-foreground dark:bg-background',
        className,
      )}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[40rem] bg-[radial-gradient(60rem_30rem_at_85%_-10%,color-mix(in_oklch,var(--violet-solid)_24%,transparent),transparent),radial-gradient(50rem_26rem_at_10%_-12%,color-mix(in_oklch,var(--brand-solid)_10%,transparent),transparent)] dark:bg-[radial-gradient(60rem_30rem_at_85%_-10%,color-mix(in_oklch,var(--violet-solid)_22%,transparent),transparent),radial-gradient(50rem_26rem_at_10%_-12%,color-mix(in_oklch,var(--violet-solid)_8%,transparent),transparent)]"
      />
      {children}
    </div>
  )
}

/** The supplier's mark: its logo when it has one (and it loads), else its initials on the brand tile. */
export function WorkspaceMark({
  name,
  logoUrl,
  large = false,
}: {
  name: string
  logoUrl?: string
  large?: boolean
}) {
  return (
    // A tile, not a face: `--mark-r` is the frame's radius, the logo's is 1px less so the corners stay concentric
    // around the gap. With a logo the gap is the muted surface inside an outer ring (the Avatar's inner border would
    // cover it), so a white logo still reads as framed; the initials fill the tile edge to edge.
    <Avatar
      aria-hidden
      className={cn(
        'rounded-(--mark-r) after:hidden',
        large ? 'size-12 [--mark-r:var(--radius-xl)]' : 'size-9 [--mark-r:var(--radius-lg)]',
        logoUrl && 'bg-muted ring-1 ring-black/10 dark:ring-white/15',
      )}
    >
      {logoUrl && (
        <AvatarImage
          src={logoUrl}
          alt=""
          className="size-[calc(100%-2px)] rounded-mark-inner object-cover"
        />
      )}
      <AvatarFallback
        // Not cn(): tailwind-merge would drop the type-scale size for the colour.
        className={`size-full rounded-(--mark-r) ${large ? 'text-title' : 'text-body-sm'} bg-brand-surface font-semibold text-brand`}
      >
        {initialsOf(name)}
      </AvatarFallback>
    </Avatar>
  )
}

/** The signed-in login: its photo, else the client's initials. Decorative: the name is always next to it. */
export function LoginAvatar({
  name,
  src,
  large = false,
}: {
  name: string
  src: string
  large?: boolean
}) {
  return (
    <Avatar aria-hidden className={large ? 'size-16' : 'size-8'}>
      {src && <AvatarImage src={src} alt="" />}
      <AvatarFallback
        className={`${large ? 'text-title-sm' : 'text-caption'} font-medium text-foreground/80`}
      >
        {initialsOf(name)}
      </AvatarFallback>
    </Avatar>
  )
}

/** One key figure of the page header: a small label over a value. */
export type KeyFigure = { key: string; label: string; value: ReactNode; caption?: ReactNode }

/**
 * Every page's header: a large light title, one line on what the page holds (cut with an ellipsis on wide screens,
 * wrapping on phones), and on the right a few key figures between thin rules (only those that mean something) or the
 * page's main action.
 */
export function PageHeader({
  title,
  children,
  action,
  figures,
}: {
  title: string
  children?: ReactNode
  action?: ReactNode
  figures?: KeyFigure[]
}) {
  return (
    <header className="flex flex-wrap items-end justify-between gap-x-10 gap-y-5">
      <div className="grid min-w-0 flex-1 basis-80 gap-2">
        <h1 className="text-page font-light tracking-tight text-balance sm:text-display">
          {title}
        </h1>
        {children && (
          <p
            data-page-subtitle
            className="text-body text-pretty text-muted-foreground sm:truncate sm:text-title-sm"
          >
            {children}
          </p>
        )}
      </div>
      {figures && figures.length > 0 && (
        <dl
          aria-label={translate('summary')}
          className="flex flex-wrap gap-y-4 divide-x divide-border max-sm:w-full"
        >
          {figures.map((figure) => (
            <div
              key={figure.key}
              data-figure={figure.key}
              className="grid min-w-0 content-start gap-1 px-5 first:pl-0 last:pr-0 sm:px-6"
            >
              <dt className={labelClass}>{figure.label}</dt>
              <dd className="text-title font-light tracking-tight whitespace-nowrap text-brand tabular-nums sm:text-page">
                {figure.value}
              </dd>
              {figure.caption && (
                <dd className="truncate text-body-sm text-muted-foreground">{figure.caption}</dd>
              )}
            </div>
          ))}
        </dl>
      )}
      {action}
    </header>
  )
}

/** One tab of `ListTabs`: its key, label and how many records it holds. */
export type ListTab<K extends string> = { key: K; label: string; count: number }

/** A page's segmented tabs over one list (Active/Past, Upcoming/Past), each with its count; `action` on the right. */
export function ListTabs<K extends string>({
  tabs,
  value,
  onChange,
  action,
  children,
}: {
  tabs: ListTab<K>[]
  value: K
  onChange: (value: K) => void
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <Tabs
      value={value}
      onValueChange={(next) => {
        const tab = tabs.find((t) => t.key === next)
        if (tab) onChange(tab.key)
      }}
      className="gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <TabsList aria-label={translate('show')} className="max-w-full overflow-x-auto">
          {tabs.map(({ key, label, count }) => (
            <TabsTrigger key={key} value={key}>
              {label}
              <span className="text-xs font-normal text-muted-foreground tabular-nums">
                {count}
              </span>
            </TabsTrigger>
          ))}
        </TabsList>
        {action}
      </div>
      <TabsContent value={value}>{children}</TabsContent>
    </Tabs>
  )
}

/** A card's title row; `action` sits on the right (usually an underlined "View all" link). */
export function SectionTitle({
  id,
  children,
  action,
}: {
  id: string
  children: ReactNode
  action?: ReactNode
}) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <h2 id={id} className={labelClass}>
        {children}
      </h2>
      {action}
    </div>
  )
}

/** A card's "All invoices →" link to the page with everything. */
export function ViewAll({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={scoped(href)}
      className="inline-flex shrink-0 items-center gap-1 text-body-sm text-link underline underline-offset-2 hover:no-underline"
    >
      {label}
      <ArrowRight aria-hidden className="size-3.5" />
    </Link>
  )
}

/** "{What} couldn’t be loaded" with an inline retry, inside the section that failed. */
export function RetryAlert({ what, onRetry }: { what: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      <p className="text-muted-foreground">
        {what}
        {translate('couldnTBeLoadedTryAgainInAMoment')}
      </p>
      <Button variant="outline" onClick={onRetry}>
        <RotateCw />
        {translate('tryAgain')}
      </Button>
    </div>
  )
}

export function PortalLoadError({ retry }: { retry: () => void }) {
  return (
    <main className="grid min-h-svh place-items-center p-6">
      <RetryAlert what={translate('clientPortal')} onRetry={retry} />
    </main>
  )
}

/** A list with nothing in it: a compact card with the brand tile, a title and one helpful sentence. */
export function EmptyState({
  icon,
  title,
  children,
  action,
}: {
  icon: LucideIcon
  title: string
  children?: ReactNode
  action?: ReactNode
}) {
  return (
    <div className={cardClass}>
      <SharedEmptyState
        icon={icon}
        title={title}
        description={children}
        action={action}
        className="py-8 sm:py-10"
      />
    </div>
  )
}

const FILE_KINDS: { test: RegExp; icon: LucideIcon; tone: Tone; label: string }[] = [
  { test: /pdf/, icon: FileText, tone: 'red', label: 'PDF' },
  { test: /^image\//, icon: FileImage, tone: 'blue', label: translate('image') },
  {
    test: /sheet|excel|csv/,
    icon: FileSpreadsheet,
    tone: 'green',
    label: translate('spreadsheet'),
  },
]

/** A tinted tile with the file type's icon: PDF, image, spreadsheet or any other file. */
export function FileTile({ contentType, className }: { contentType: string; className?: string }) {
  const kind = FILE_KINDS.find(({ test }) => test.test(contentType))
  const Icon = kind?.icon ?? File
  return (
    <span
      title={kind?.label ?? translate('file')}
      className={cn(
        'flex size-9 shrink-0 items-center justify-center rounded-lg',
        TONES[kind?.tone ?? 'neutral'],
        className,
      )}
    >
      <Icon className="size-[18px]" aria-hidden />
    </span>
  )
}

const STATUS: Record<string, string> = {
  open: translate('open'),
  paid: translate('paid'),
  void: translate('void'),
  replaced: translate('replaced'),
  overdue: translate('overdue'),
  credited: translate('credited'),
}
const TONE: Record<string, Tone> = STATUS_TONES.invoice

function invoiceStatus(invoice: PortalInvoice): string {
  if (invoice.is_overdue) return 'overdue'
  // The server marks a fully credited invoice void; one paid before it was credited (and refunded) was not cancelled.
  if (invoice.status === 'void' && Number(invoice.amount_paid) > 0) return 'credited'
  return invoice.status
}

export function invoiceStatusLabel(invoice: PortalInvoice) {
  const status = invoiceStatus(invoice)
  return STATUS[status] ?? status.replaceAll('_', ' ')
}

/** A status as a coloured dot and its word: green done, blue under way, amber due, red wrong, grey over. */
export function StatusDot({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <Badge
      variant="dot"
      tone={tone}
      className="h-auto border-transparent px-0 text-body-sm text-(color:--badge-ink)"
    >
      {children}
    </Badge>
  )
}

export function InvoiceStatus({ invoice }: { invoice: PortalInvoice }) {
  return (
    <StatusDot tone={TONE[invoiceStatus(invoice)] ?? 'neutral'}>
      {invoiceStatusLabel(invoice)}
    </StatusDot>
  )
}

/** A download: icon and `text` from `sm` up; the icon alone (with a tooltip) below, or always without `text`. */
export function DownloadLink({
  href,
  label,
  text,
}: {
  href: string
  label: string
  text?: string
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          asChild
          variant="outline"
          className={cn('shrink-0', text ? 'max-sm:w-8 max-sm:px-0' : 'w-8 px-0')}
        >
          <a
            href={localizedHref(href)}
            aria-label={label}
            // A download never leaves the page, so a clicked link would keep its focus and tooltip.
            onPointerUp={(event) => event.currentTarget.blur()}
          >
            <Download /> {text && <span className="max-sm:hidden">{text}</span>}
          </a>
        </Button>
      </TooltipTrigger>
      <TooltipContent className={text ? 'sm:hidden' : undefined}>
        {translate('download')}
      </TooltipContent>
    </Tooltip>
  )
}

export const PdfLink = ({ invoice }: { invoice: PortalInvoice }) => (
  <DownloadLink
    href={portalInvoicePdfUrl(invoice.id)}
    label={translate('downloadPDFOfInvoice', { number: invoice.number })}
    text="PDF"
  />
)
