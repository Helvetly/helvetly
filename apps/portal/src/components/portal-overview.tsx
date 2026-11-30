'use client'
import { localizedHref } from '@helvetly/i18n'
import { Button } from '@helvetly/ui/components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@helvetly/ui/components/dialog'
import { Loader } from '@helvetly/ui/components/loader'
import { formatDate, formatMoney, formatSize } from '@helvetly/ui/lib/format'
import { cn } from '@helvetly/ui/lib/utils'
import { useQuery } from '@tanstack/react-query'
import {
  CalendarClock,
  CalendarDays,
  ChevronRight,
  CircleCheck,
  Download,
  FileText,
  FolderOpen,
  Gauge,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import { useState, type ReactNode } from 'react'

import { civilToday, daysLeftText, dueText, greeting, sharedText } from '@/lib/dates'
import { isActive, mostRelevant, usedShare } from '@/lib/engagements'
import { translate } from '@/lib/i18n'
import { byUrgency, isOpen, sumByCurrency } from '@/lib/invoices'
import {
  getPortalProfile,
  getPortalSession,
  listPortalDocuments,
  listPortalEngagements,
  listPortalInvoices,
  portalDocumentUrl,
  portalInvoicePdfUrl,
  portalKeys,
  type PortalEngagement,
  type PortalInvoice,
} from '@/lib/portal'
import { documentTitle } from '@/lib/quotes'
import {
  formatClock,
  isOpen as isOpenSession,
  relativeDay,
  sessionAttention,
  sessionIcsUrl,
  useSessionsVisible,
  zoneName,
  type ClientSession,
  type SessionAttention,
} from '@/lib/scheduling'
import { scoped } from '@/lib/scope'
import { shorten } from '@/lib/text'
import { amountOf } from '@/lib/units'

import {
  cardClass,
  DownloadLink,
  FileTile,
  PageHeader,
  RetryAlert,
  SectionTitle,
  StatusDot,
  ViewAll,
  type KeyFigure,
} from './portal-bits'
import { UsageBar } from './portal-engagements'
import { DateTile, JoinButton, Place, useUpcomingSessions, when } from './portal-sessions'

const moneyLines = (sums: [string, string][]) =>
  sums.map(([currency, total]) => (
    <span key={currency} className="block whitespace-nowrap">
      {formatMoney(total, currency)}
    </span>
  ))

const viewAll = (href: string, label: string) => <ViewAll href={href} label={label} />

/** A titled card of the overview; `className` sets its place in the grid. */
function Card({
  id,
  title,
  action,
  className,
  children,
}: {
  id: string
  title: string
  action?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn(cardClass, 'grid min-w-0 content-start gap-5 p-5 sm:p-6', className)}
    >
      <SectionTitle id={id} action={action}>
        {title}
      </SectionTitle>
      {children}
    </section>
  )
}

const sessionWhen = (iso: string, zone: string) =>
  `${relativeDay(iso, zone)}, ${formatClock(iso, zone)}`

/** The hero: the first session still to come, with its date, time, host, place, Join and Add to calendar. */
function NextSession({ next, className }: { next: ClientSession; className?: string }) {
  const zone = next.time_zone
  return (
    <Card
      id="next-session"
      title={translate('sessionsNext')}
      action={viewAll('/sessions', translate('sessionsSeeAll'))}
      className={className}
    >
      <div className="flex gap-4 sm:gap-5">
        <DateTile iso={next.starts_at} zone={zone} />
        <div className="grid min-w-0 flex-1 content-start gap-1">
          <p className="truncate text-title font-medium tracking-tight">{next.title}</p>
          <p className="text-body text-muted-foreground tabular-nums">
            {sessionWhen(next.starts_at, zone)}–{formatClock(next.ends_at, zone)} · {zoneName(zone)}
          </p>
          {next.host_name && (
            <p className="truncate text-body text-muted-foreground">
              {translate('sessionsWith', { host: next.host_name })}
            </p>
          )}
          <div className="mt-1 text-body">
            <Place session={next} />
          </div>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <JoinButton session={next} />
        <DownloadLink
          href={sessionIcsUrl(next.id)}
          label={translate('sessionsAddToCalendarLabel', { title: next.title, when: when(next) })}
          text={translate('sessionsAddToCalendar')}
        />
      </div>
    </Card>
  )
}

/**
 * Money: with nothing due a single calm line; with something due a card with the total, what is overdue, and
 * each open invoice with Pay and its PDF, the most urgent first.
 */
function Money({
  invoices,
  today,
  onPay,
  className,
}: {
  invoices: PortalInvoice[]
  today: string
  onPay: (invoice: PortalInvoice) => void
  className?: string
}) {
  const open = byUrgency(invoices)
  if (open.length === 0)
    return (
      <section
        aria-labelledby="overview-money"
        className={cn(
          cardClass,
          'flex flex-wrap items-center gap-x-4 gap-y-2 p-5 sm:px-6',
          className,
        )}
      >
        <CircleCheck aria-hidden className="size-5 shrink-0 text-success-solid" />
        <h2 id="overview-money" className="min-w-0 flex-1 text-title-sm font-medium">
          {translate(invoices.length > 0 ? 'allInvoicesPaid' : 'nothingDue')}
        </h2>
        {invoices.length > 0 && viewAll('/invoices', translate('allInvoices'))}
      </section>
    )
  const overdue = open.filter((i) => i.is_overdue)
  const next = open.find((i) => !i.is_overdue && i.due_date)?.due_date
  return (
    <Card
      id="overview-money"
      title={translate('amountDue')}
      action={viewAll('/invoices', translate('allInvoices'))}
      className={className}
    >
      <div className="grid gap-1">
        <p className="text-display font-light tracking-tight tabular-nums">
          {moneyLines(sumByCurrency(open, (i) => i.amount_due))}
        </p>
        <p className="text-body text-muted-foreground">
          {overdue.length > 0 ? (
            <span className="text-destructive">
              {translate('overviewOverdue', {
                amount: sumByCurrency(overdue, (i) => i.amount_due)
                  .map(([currency, total]) => formatMoney(total, currency))
                  .join(' + '),
              })}
            </span>
          ) : next ? (
            translate('nextDueOn', { date: formatDate(next) })
          ) : (
            translate('invoiceCount', { count: open.length })
          )}
        </p>
      </div>
      <ul aria-label={translate('overviewOpenInvoices')} className="-mx-2 grid divide-y">
        {open.slice(0, 4).map((invoice) => (
          <li
            key={invoice.id}
            data-invoice={invoice.id}
            className="flex flex-wrap items-center gap-x-3 gap-y-2 px-2 py-3"
          >
            <span className="grid min-w-0 flex-1 basis-40 gap-0.5">
              <span className="truncate text-body font-medium">
                {translate('invoiceNumber', { number: invoice.number })}
              </span>
              <span
                // Not cn(): tailwind-merge would drop the type-scale size for the colour.
                className={`truncate text-body-sm ${invoice.is_overdue ? 'text-destructive' : 'text-muted-foreground'}`}
              >
                {invoice.due_date ? dueText(invoice.due_date, today) : translate('noDueDate')}
                {invoice.due_date && (
                  <span className="max-sm:hidden"> · {formatDate(invoice.due_date)}</span>
                )}
              </span>
            </span>
            <span className="text-body font-medium tabular-nums">
              {formatMoney(invoice.amount_due, invoice.currency)}
            </span>
            <span className="flex shrink-0 gap-2">
              <Button
                variant="secondary"
                aria-label={translate('payInvoice', { number: invoice.number })}
                onClick={() => onPay(invoice)}
              >
                <Wallet aria-hidden />
                {translate('pay')}
              </Button>
              {invoice.has_pdf !== false && (
                <DownloadLink
                  href={portalInvoicePdfUrl(invoice.id)}
                  label={translate('downloadPDFOfInvoice', { number: invoice.number })}
                />
              )}
            </span>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** Only what asks something of the client about a session: a proposed time to answer, a free cancellation ending. */
function Attention({ items, className }: { items: SessionAttention[]; className?: string }) {
  return (
    <Card id="overview-attention" title={translate('needsYourAttention')} className={className}>
      <ul className="-mx-2 grid divide-y">
        {items.map(({ session, reason, at }) => {
          const zone = session.time_zone
          return (
            <li
              key={`${reason}-${session.id}`}
              data-attention={session.id}
              className="flex flex-wrap items-center gap-3 px-2 py-3"
            >
              <span className="grid min-w-0 flex-1 basis-48 gap-0.5">
                <span className="truncate text-body font-medium">{session.title}</span>
                <StatusDot tone={reason === 'proposal' ? 'blue' : 'amber'}>
                  {reason === 'proposal'
                    ? translate('attentionProposal', {
                        when: sessionWhen(
                          session.request?.staff_proposal ?? session.starts_at,
                          zone,
                        ),
                      })
                    : translate('attentionDeadline', {
                        when: sessionWhen(new Date(at).toISOString(), zone),
                      })}
                </StatusDot>
              </span>
              <Button asChild variant="secondary">
                <Link href={scoped('/sessions')}>
                  <CalendarClock aria-hidden />
                  {translate(reason === 'proposal' ? 'attentionRespond' : 'attentionManage')}
                </Link>
              </Button>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

/** The engagement closest to its limit: how much is used, of what, and how long the period still runs. */
function Usage({
  engagements,
  today,
  className,
}: {
  engagements: PortalEngagement[]
  today: string
  className?: string
}) {
  const active = engagements.filter(isActive)
  const shown = mostRelevant(active)
  const period = shown?.current_period
  if (!shown || !period) return null
  return (
    <Card
      id="overview-usage"
      title={translate('engagementUsage')}
      action={
        active.length > 1
          ? viewAll('/engagements', translate('moreEngagements', { count: active.length - 1 }))
          : undefined
      }
      className={className}
    >
      <div className="grid gap-3">
        <p
          // Not cn(): tailwind-merge would drop the type-scale size for the colour.
          className={`text-display font-light tracking-tight tabular-nums ${usedShare(shown) > 1 ? 'text-warning' : ''}`}
        >
          {translate('percentUsed', { percent: Math.round(usedShare(shown) * 100) })}
        </p>
        <UsageBar engagement={shown} />
        <div className="grid gap-0.5 text-body">
          <span className="flex min-w-0 items-center gap-2">
            <Link
              href={scoped(`/engagements#${shown.id}`)}
              className="truncate font-medium underline underline-offset-2 hover:no-underline"
            >
              {shown.name}
            </Link>
            <StatusDot tone="green">{translate('activeBadge')}</StatusDot>
          </span>
          <span className="truncate text-muted-foreground tabular-nums">
            {translate('ofUsed', {
              used: Number(period.used),
              total: amountOf(shown.quantity, shown.unit),
            })}
            {' · '}
            {daysLeftText(period.ends_on, today)}
          </span>
        </div>
      </div>
    </Card>
  )
}

type QuickLink = { href: string; label: string; icon: LucideIcon; count?: string }

/** The other sections, each with how much is in it. */
function QuickLinks({ links, className }: { links: QuickLink[]; className?: string }) {
  return (
    <Card id="overview-links" title={translate('overviewYourPortal')} className={className}>
      <ul className="-mx-3 -my-1 grid gap-0.5">
        {links.map(({ href, label, icon: Icon, count }) => (
          <li key={href}>
            <Link
              href={scoped(href)}
              className="group/link flex items-center gap-3 rounded-xl px-3 py-2.5 transition-colors outline-none hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground transition-colors group-hover/link:text-foreground">
                <Icon aria-hidden className="size-4 stroke-[1.75]" />
              </span>
              <span className="min-w-0 flex-1 truncate text-body font-medium">{label}</span>
              {count && (
                <span className="shrink-0 text-body-sm text-muted-foreground tabular-nums">
                  {count}
                </span>
              )}
              <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          </li>
        ))}
      </ul>
    </Card>
  )
}

/** The archived payment slip is usable only while its amount matches the balance. */
function PayDialog({
  invoice,
  today,
  checking,
  retry,
  onClose,
}: {
  invoice: PortalInvoice
  today: string
  checking: boolean
  retry?: () => void
  onClose: () => void
}) {
  const canPay = !checking && !retry && isOpen(invoice)
  let description = translate('nothingDue')
  if (checking) {
    description = translate('loadingInvoices')
  } else if (retry) {
    description = translate('yourInvoices') + translate('couldnTBeLoadedTryAgainInAMoment')
  } else if (canPay) {
    description = translate(
      invoice.current_qr
        ? 'payWithTheQRBillSteps'
        : invoice.has_pdf === false
          ? 'askSupplierForPaymentDetails'
          : 'useCurrentBalanceWhenPaying',
    )
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{translate('payInvoice', { number: invoice.number })}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {canPay && (
          <dl className="grid grid-cols-2 gap-4 rounded-2xl bg-muted/60 p-4">
            <div className="grid gap-0.5">
              <dt className="text-body-sm text-muted-foreground">{translate('amountDue')}</dt>
              <dd className="text-title-sm font-semibold tabular-nums">
                {formatMoney(invoice.amount_due, invoice.currency)}
              </dd>
            </div>
            <div className="grid gap-0.5">
              <dt className="text-body-sm text-muted-foreground">{translate('due')}</dt>
              <dd
                className={`text-body font-medium ${invoice.is_overdue ? 'text-destructive' : ''}`}
              >
                {invoice.due_date
                  ? `${formatDate(invoice.due_date)} · ${dueText(invoice.due_date, today)}`
                  : translate('noDueDate')}
              </dd>
            </div>
          </dl>
        )}
        {canPay && invoice.has_pdf !== false && (
          <DialogFooter>
            <Button asChild>
              <a href={localizedHref(portalInvoicePdfUrl(invoice.id))}>
                <Download aria-hidden />
                {translate('downloadPDF')}
              </a>
            </Button>
          </DialogFooter>
        )}
        {!checking && retry && (
          <DialogFooter>
            <Button variant="outline" onClick={retry}>
              {translate('tryAgain')}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

function RecentDocuments({ today }: { today: string }) {
  const query = useQuery({ queryKey: portalKeys.documents, queryFn: listPortalDocuments })
  if (query.isSuccess && query.data.length === 0) return null
  return (
    <section
      aria-labelledby="overview-documents"
      className={cn(cardClass, 'grid min-w-0 content-start gap-3 p-5 sm:p-6 lg:col-span-2')}
    >
      <SectionTitle
        id="overview-documents"
        action={viewAll('/documents', translate('allDocuments'))}
      >
        {translate('recentlyShared')}
      </SectionTitle>
      {query.isPending ? (
        <Loader className="mt-2 min-h-12" />
      ) : query.error ? (
        <RetryAlert what={translate('documents')} onRetry={() => void query.refetch()} />
      ) : (
        <ul className="-mx-2 grid divide-y">
          {query.data.slice(0, 3).map((doc) => (
            <li key={doc.id} className="flex items-center gap-3 px-2 py-3">
              <FileTile contentType={doc.content_type} />
              <span className="grid min-w-0 flex-1 leading-tight">
                <span className="truncate text-body">{documentTitle(doc)}</span>
                <span className="text-body-sm text-muted-foreground">
                  <span className="max-sm:hidden">{formatSize(doc.size)} · </span>
                  {sharedText(doc.shared_at, today)}
                </span>
              </span>
              <DownloadLink
                href={portalDocumentUrl(doc.id)}
                label={translate('download2', { name: documentTitle(doc) })}
              />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** A long legal name would fill the header; the full one stays in the tooltip and the shell. */
const NAME_MAX = 40

/** The name to greet: the preferred name, else a person's first name, else the company's name. */
function greetingName(profile: {
  name: string
  preferred_name: string | null
  is_company: boolean
}) {
  if (profile.preferred_name?.trim()) return profile.preferred_name.trim()
  return profile.is_company ? profile.name : (profile.name.trim().split(/\s+/)[0] ?? profile.name)
}

/**
 * The greeting with a few key figures, then the next session as the hero beside the money, what needs an answer,
 * the engagement's usage, new files and links to the other sections.
 */
export function PortalOverview() {
  const today = civilToday()
  const [hour] = useState(() => new Date().getHours())
  const [payingID, setPayingID] = useState<string | null>(null)
  const session = useQuery({ queryKey: portalKeys.session, queryFn: getPortalSession })
  const profile = useQuery({ queryKey: portalKeys.profile, queryFn: getPortalProfile })
  const invoices = useQuery({ queryKey: portalKeys.invoices, queryFn: listPortalInvoices })
  const paying = invoices.data?.data.find((invoice) => invoice.id === payingID)
  // Engagements add a card; a failure there leaves it out, its page says why.
  const engagements = useQuery({
    queryKey: portalKeys.engagements,
    queryFn: listPortalEngagements,
  })
  const documents = useQuery({ queryKey: portalKeys.documents, queryFn: listPortalDocuments })
  const sessions = useUpcomingSessions()
  const sessionsVisible = useSessionsVisible(true)
  const supplier = session.data?.workspace.name
  // Until the profile answers no name, so a person's first name never replaces their full name on screen.
  const name = profile.data
    ? greetingName(profile.data.profile)
    : profile.isError
      ? session.data?.client.name
      : undefined

  const open = invoices.data ? byUrgency(invoices.data.data) : []
  const next = sessions.data?.find(isOpenSession)
  const attention = sessionAttention(sessions.data ?? []).filter((item) => item.reason !== 'next')
  const active = (engagements.data ?? []).filter(isActive)

  const figures: KeyFigure[] = []
  if (open.length > 0)
    figures.push({
      key: 'due',
      label: translate('amountDue'),
      value: moneyLines(sumByCurrency(open, (i) => i.amount_due)),
    })
  if (next)
    figures.push({
      key: 'session',
      label: translate('sessionsNext'),
      value: relativeDay(next.starts_at, next.time_zone),
      caption: formatClock(next.starts_at, next.time_zone),
    })
  if (documents.data && documents.data.length > 0)
    figures.push({ key: 'documents', label: translate('documents'), value: documents.data.length })

  const links: QuickLink[] = [
    {
      href: '/invoices',
      label: translate('invoices'),
      icon: FileText,
      count: invoices.data ? translate('overviewOpenCount', { count: open.length }) : undefined,
    },
    ...(sessionsVisible
      ? [
          {
            href: '/sessions',
            label: translate('sessions'),
            icon: CalendarDays,
            count: sessions.data
              ? translate('overviewUpcomingCount', {
                  count: sessions.data.filter(isOpenSession).length,
                })
              : undefined,
          },
        ]
      : []),
    {
      href: '/engagements',
      label: translate('engagements'),
      icon: Gauge,
      count: engagements.data
        ? translate('overviewActiveCount', { count: active.length })
        : undefined,
    },
    {
      href: '/documents',
      label: translate('documents'),
      icon: FolderOpen,
      count: documents.data
        ? translate('overviewFileCount', { count: documents.data.length })
        : undefined,
    },
  ]

  const usage = engagements.data ? (
    <Usage engagements={engagements.data} today={today} className="lg:col-span-1" />
  ) : null
  const hasUsage = Boolean(mostRelevant(active)?.current_period)

  return (
    <div className="grid gap-8 sm:gap-10">
      <PageHeader
        title={`${greeting(hour)}${name ? `, ${shorten(name, NAME_MAX)}` : ''}`}
        figures={figures}
      >
        {supplier && (
          <span title={supplier}>
            {translate('sharesYourInvoicesWorkAndDocumentsHere', {
              name: shorten(supplier, NAME_MAX),
            })}
          </span>
        )}
      </PageHeader>

      {/* Phones: one column in priority order. Wide screens: three columns, the wider cards two of them. */}
      <div className="grid gap-4 sm:gap-6 lg:grid-cols-3">
        {next && <NextSession next={next} className="lg:col-span-2" />}
        {invoices.isPending ? (
          <Loader className={cn('min-h-24', next ? 'lg:col-span-1' : 'lg:col-span-3')} />
        ) : invoices.error ? (
          <section
            aria-label={translate('amountDue')}
            className={cn(cardClass, 'p-5 sm:p-6', next ? 'lg:col-span-1' : 'lg:col-span-3')}
          >
            <RetryAlert what={translate('yourInvoices')} onRetry={() => void invoices.refetch()} />
          </section>
        ) : (
          <Money
            invoices={invoices.data.data}
            today={today}
            className={cn(
              next ? 'lg:col-span-1' : 'lg:col-span-3',
              // The calm line sits at the top of its column, not stretched to the hero's height.
              open.length === 0 && 'self-start',
            )}
            onPay={(invoice) => {
              setPayingID(invoice.id)
              void invoices.refetch()
            }}
          />
        )}
        {attention.length > 0 && (
          <Attention items={attention} className={hasUsage ? 'lg:col-span-2' : 'lg:col-span-3'} />
        )}
        {usage}
        <RecentDocuments today={today} />
        <QuickLinks links={links} className="lg:col-span-1" />
      </div>

      {paying && (
        <PayDialog
          invoice={paying}
          today={today}
          checking={invoices.isFetching}
          retry={invoices.isError ? () => void invoices.refetch() : undefined}
          onClose={() => setPayingID(null)}
        />
      )}
    </div>
  )
}
