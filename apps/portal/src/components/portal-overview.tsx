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
  CircleCheck,
  Download,
  FolderOpen,
  Gauge,
  PenLine,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import Link from 'next/link'
import { useState, type ReactNode } from 'react'

import { civilToday, daysBetween, dueText, greeting, sharedText } from '@/lib/dates'
import { isActive, mostRelevant, usedShare } from '@/lib/engagements'
import { translate } from '@/lib/i18n'
import { byUrgency, isOpen, sumByCurrency } from '@/lib/invoices'
import {
  getPortalProfile,
  getPortalSession,
  listPortalDocuments,
  listPortalEngagements,
  listPortalInvoices,
  listPortalSignatures,
  portalDocumentUrl,
  portalInvoicePdfUrl,
  portalKeys,
  type PortalInvoice,
} from '@/lib/portal'
import { documentTitle } from '@/lib/quotes'
import {
  formatClock,
  formatDay,
  isOpen as isOpenSession,
  relativeDay,
  sessionAttention,
  sessionIcsUrl,
  useSessionsVisible,
  type ClientSession,
  type SessionAttention,
} from '@/lib/scheduling'
import { scoped } from '@/lib/scope'
import { shorten } from '@/lib/text'

import {
  cardClass,
  DownloadLink,
  FileTile,
  PageHeader,
  RetryAlert,
  SectionTitle,
  ViewAll,
} from './portal-bits'
import { JoinButton, Place, useUpcomingSessions, when } from './portal-sessions'
import { PrivateDocumentDownload } from './private-recipient-key'

const moneyText = (sums: [string, string][]) =>
  sums.map(([currency, total]) => formatMoney(total, currency)).join(' + ')

/** The homepage mock's figure colours (`app/portal.css`): a thin bar on top and the icon's chip, never the value. */
type StatTone = 'sky' | 'mint' | 'peach' | 'lilac'
const STAT_TONES: Record<StatTone, { bar: string; chip: string }> = {
  sky: { bar: 'bg-(--sky-solid)', chip: 'bg-(--sky) text-(--sky-ink)' },
  mint: { bar: 'bg-(--mint-solid)', chip: 'bg-(--mint) text-(--mint-ink)' },
  peach: { bar: 'bg-(--peach-solid)', chip: 'bg-(--peach) text-(--peach-ink)' },
  lilac: { bar: 'bg-(--lilac-solid)', chip: 'bg-(--lilac) text-(--lilac-ink)' },
}

/** One figure of the overview's row: a label, a large value in ink, one line under it; `tone` colours the accents. */
function Stat({
  id,
  href,
  icon: Icon,
  label,
  value,
  caption,
  tone,
}: {
  id: string
  href: string
  icon: LucideIcon
  label: string
  value: ReactNode
  caption?: ReactNode
  tone: StatTone
}) {
  return (
    <Link
      href={scoped(href)}
      data-stat={id}
      data-tone={tone}
      className={cn(
        cardClass,
        'group/stat relative grid min-w-0 content-start gap-2 overflow-hidden p-4 transition-colors outline-none hover:border-brand-solid/40 focus-visible:ring-3 focus-visible:ring-ring/50 sm:p-5',
      )}
    >
      <span aria-hidden className={cn('absolute inset-x-0 top-0 h-0.75', STAT_TONES[tone].bar)} />
      <span className="flex items-center gap-2 text-body-sm text-muted-foreground">
        <span
          className={cn(
            'flex size-7 shrink-0 items-center justify-center rounded-full',
            STAT_TONES[tone].chip,
          )}
        >
          <Icon aria-hidden className="size-4 stroke-[1.75]" />
        </span>
        <span className="truncate">{label}</span>
      </span>
      <span className="truncate text-title font-medium tracking-tight text-foreground tabular-nums sm:text-page">
        {value}
      </span>
      {caption && <span className="truncate text-body-sm text-muted-foreground">{caption}</span>}
    </Link>
  )
}

/** "Today", "Tomorrow" or "on Tue, 1 Dec 2026" as the word the sentences below select on. */
function dayWord(iso: string, zone: string) {
  const relative = relativeDay(iso, zone)
  if (relative === translate('today')) return 'today'
  if (relative === translate('tomorrow')) return 'tomorrow'
  return 'other'
}

/** One line of "Important now": what it is in plain words, a quieter second line, and what the client can do. */
function Item({
  id,
  icon: Icon,
  tone,
  text,
  detail,
  children,
}: {
  id: string
  icon: LucideIcon
  tone: 'brand' | 'warning' | 'danger'
  text: string
  detail?: ReactNode
  children?: ReactNode
}) {
  return (
    <li data-item={id} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4 sm:px-6">
      <span
        className={cn(
          'flex size-9 shrink-0 items-center justify-center rounded-full',
          tone === 'brand' && 'bg-brand-surface text-brand',
          tone === 'warning' && 'bg-warning-surface text-warning',
          tone === 'danger' && 'bg-destructive/10 text-destructive',
        )}
      >
        <Icon aria-hidden className="size-4 stroke-[1.75]" />
      </span>
      <span className="grid min-w-0 flex-1 basis-56 gap-0.5">
        <span className="text-body font-medium text-pretty">{text}</span>
        {detail && <span className="min-w-0 text-body-sm text-muted-foreground">{detail}</span>}
      </span>
      {children && <span className="flex shrink-0 flex-wrap gap-2 max-sm:ml-13">{children}</span>}
    </li>
  )
}

/** The next session in a sentence, with its meeting link when it has one, Join and Add to calendar. */
function SessionItem({ session }: { session: ClientSession }) {
  const zone = session.time_zone
  const values = {
    day: dayWord(session.starts_at, zone),
    date: formatDay(session.starts_at, zone),
    time: formatClock(session.starts_at, zone),
  }
  return (
    <Item
      id="session"
      icon={CalendarDays}
      tone="brand"
      text={
        session.host_name
          ? translate('overviewSessionWith', { ...values, host: session.host_name })
          : translate('overviewSession', values)
      }
      detail={
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="truncate">{session.title}</span>
          <Place session={session} />
        </span>
      }
    >
      <JoinButton session={session} />
      <DownloadLink
        href={sessionIcsUrl(session.id)}
        label={translate('sessionsAddToCalendarLabel', {
          title: session.title,
          when: when(session),
        })}
        text={translate('sessionsAddToCalendar')}
      />
    </Item>
  )
}

/** An open invoice in a sentence: its number, amount and when it is due, with Pay and its PDF. */
function InvoiceItem({
  invoice,
  today,
  onPay,
}: {
  invoice: PortalInvoice
  today: string
  onPay: (invoice: PortalInvoice) => void
}) {
  const amount = formatMoney(invoice.amount_due, invoice.currency)
  const days = invoice.due_date ? daysBetween(today, invoice.due_date) : null
  const text =
    days === null
      ? translate('overviewInvoiceOpen', { number: invoice.number, amount })
      : days < 0
        ? translate('overviewInvoiceOverdue', { number: invoice.number, amount, count: -days })
        : translate('overviewInvoiceDue', { number: invoice.number, amount, count: days })
  return (
    <Item
      id={`invoice-${invoice.id}`}
      icon={Wallet}
      tone={days !== null && days < 0 ? 'danger' : days !== null && days <= 7 ? 'warning' : 'brand'}
      text={text}
      detail={
        invoice.due_date
          ? translate('overviewDueOn', { date: formatDate(invoice.due_date) })
          : undefined
      }
    >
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
    </Item>
  )
}

/** A session that asks something of the client: a proposed time to answer, a free cancellation ending. */
function AttentionItem({ item }: { item: SessionAttention }) {
  const { session, reason, at } = item
  const zone = session.time_zone
  const sessionWhen = (iso: string) => `${relativeDay(iso, zone)}, ${formatClock(iso, zone)}`
  return (
    <Item
      id={`${reason}-${session.id}`}
      icon={CalendarClock}
      tone="warning"
      text={
        reason === 'proposal'
          ? translate('attentionProposal', {
              when: sessionWhen(session.request?.staff_proposal ?? session.starts_at),
            })
          : translate('attentionDeadline', { when: sessionWhen(new Date(at).toISOString()) })
      }
      detail={session.title}
    >
      <Button asChild variant="secondary">
        <Link href={scoped('/sessions')}>
          {translate(reason === 'proposal' ? 'attentionRespond' : 'attentionManage')}
        </Link>
      </Button>
    </Item>
  )
}

/**
 * "Important now": only what is real and asks something of the client, most pressing first: sessions to answer,
 * the session in the next 7 days, overdue and open invoices, documents to sign. With nothing, one friendly line and
 * the next session if there is one.
 */
function ImportantNow({
  attention,
  soon,
  next,
  open,
  toSign,
  today,
  onPay,
}: {
  attention: SessionAttention[]
  soon?: ClientSession
  next?: ClientSession
  open: PortalInvoice[]
  toSign: number
  today: string
  onPay: (invoice: PortalInvoice) => void
}) {
  const empty = attention.length === 0 && !soon && open.length === 0 && toSign === 0
  return (
    <section
      aria-labelledby="overview-important"
      className={cn(cardClass, 'grid min-w-0 content-start overflow-hidden')}
    >
      <div className="px-5 pt-5 sm:px-6 sm:pt-6">
        <SectionTitle id="overview-important">{translate('overviewImportant')}</SectionTitle>
      </div>
      {empty ? (
        <div
          data-all-set
          className="flex flex-wrap items-center gap-3 px-5 pt-3 pb-5 sm:px-6 sm:pb-6"
        >
          <CircleCheck aria-hidden className="size-5 shrink-0 text-success-solid" />
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="text-body font-medium">{translate('overviewAllSet')}</span>
            {next && (
              <span className="text-body-sm text-muted-foreground tabular-nums">
                {translate('sessionsNextDate', {
                  when: `${relativeDay(next.starts_at, next.time_zone)}, ${formatClock(next.starts_at, next.time_zone)}`,
                })}
              </span>
            )}
          </span>
        </div>
      ) : (
        <ul className="mt-2 grid divide-y border-t">
          {attention.map((item) => (
            <AttentionItem key={`${item.reason}-${item.session.id}`} item={item} />
          ))}
          {soon && <SessionItem session={soon} />}
          {open.slice(0, 4).map((invoice) => (
            <InvoiceItem key={invoice.id} invoice={invoice} today={today} onPay={onPay} />
          ))}
          {toSign > 0 && (
            <Item
              id="signatures"
              icon={PenLine}
              tone="warning"
              text={translate('overviewToSign', { count: toSign })}
              detail={translate('signWithTheLinkInYourEmail')}
            >
              <Button asChild variant="secondary">
                <Link href={scoped('/documents')}>{translate('documents')}</Link>
              </Button>
            </Item>
          )}
        </ul>
      )}
    </section>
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
      className={cn(cardClass, 'grid min-w-0 content-start gap-3 self-start p-5 sm:p-6')}
    >
      <SectionTitle
        id="overview-documents"
        action={<ViewAll href="/documents" label={translate('allDocuments')} />}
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
              {process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS === '1' && doc.has_private_grant ? (
                <PrivateDocumentDownload id={doc.id} />
              ) : (
                <DownloadLink
                  href={portalDocumentUrl(doc.id)}
                  label={translate('download2', { name: documentTitle(doc) })}
                />
              )}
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

/** The greeting, a row of key figures, what needs the client now, and what was shared lately. */
export function PortalOverview() {
  const today = civilToday()
  const [hour] = useState(() => new Date().getHours())
  const [payingID, setPayingID] = useState<string | null>(null)
  const session = useQuery({ queryKey: portalKeys.session, queryFn: getPortalSession })
  const profile = useQuery({ queryKey: portalKeys.profile, queryFn: getPortalProfile })
  const invoices = useQuery({ queryKey: portalKeys.invoices, queryFn: listPortalInvoices })
  const paying = invoices.data?.data.find((invoice) => invoice.id === payingID)
  // Each of these adds a figure or an item; a failure leaves it out, its page says why.
  const engagements = useQuery({
    queryKey: portalKeys.engagements,
    queryFn: listPortalEngagements,
  })
  const documents = useQuery({ queryKey: portalKeys.documents, queryFn: listPortalDocuments })
  const signatures = useQuery({ queryKey: portalKeys.signatures, queryFn: listPortalSignatures })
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
  const overdue = open.filter((i) => i.is_overdue)
  const nextDue = open.find((i) => !i.is_overdue && i.due_date)?.due_date
  const next = sessions.data?.find(isOpenSession)
  const attention = sessionAttention(sessions.data ?? [])
  const soon = attention.find((item) => item.reason === 'next')?.session
  const asks = attention.filter((item) => item.reason !== 'next')
  const active = (engagements.data ?? []).filter(isActive)
  const relevant = mostRelevant(active)
  const toSign = (signatures.data ?? []).filter((s) => s.status === 'pending' && s.awaiting_you)
  const onPay = (invoice: PortalInvoice) => {
    setPayingID(invoice.id)
    void invoices.refetch()
  }

  return (
    <div className="grid gap-6 sm:gap-8">
      <PageHeader title={`${greeting(hour)}${name ? `, ${shorten(name, NAME_MAX)}` : ''}`}>
        {supplier && (
          <span title={supplier}>
            {translate('sharesYourInvoicesWorkAndDocumentsHere', {
              name: shorten(supplier, NAME_MAX),
            })}
          </span>
        )}
      </PageHeader>

      <section
        aria-label={translate('summary')}
        className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-[repeat(auto-fit,minmax(12rem,1fr))]"
      >
        {invoices.isSuccess && (
          <Stat
            id="due"
            href="/invoices"
            icon={Wallet}
            label={translate('amountDue')}
            value={
              open.length > 0
                ? moneyText(sumByCurrency(open, (i) => i.amount_due))
                : translate('nothingDue')
            }
            tone={open.length === 0 ? 'mint' : overdue.length > 0 ? 'peach' : 'sky'}
            caption={
              open.length === 0
                ? translate(
                    invoices.data.data.length > 0 ? 'allInvoicesPaid' : 'overviewNoInvoices',
                  )
                : overdue.length > 0
                  ? translate('overviewOverdue', {
                      amount: moneyText(sumByCurrency(overdue, (i) => i.amount_due)),
                    })
                  : nextDue
                    ? translate('nextDueOn', { date: formatDate(nextDue) })
                    : translate('invoiceCount', { count: open.length })
            }
          />
        )}
        {sessionsVisible && sessions.isSuccess && (
          <Stat
            id="session"
            href="/sessions"
            icon={CalendarDays}
            tone="lilac"
            label={translate('sessionsNext')}
            value={
              next ? relativeDay(next.starts_at, next.time_zone) : translate('overviewNoSession')
            }
            caption={
              next
                ? `${formatClock(next.starts_at, next.time_zone)}${next.host_name ? ` · ${translate('sessionsWith', { host: next.host_name })}` : ''}`
                : undefined
            }
          />
        )}
        {documents.isSuccess && (
          <Stat
            id="documents"
            href="/documents"
            icon={FolderOpen}
            tone="mint"
            label={translate('documents')}
            value={documents.data.length}
            caption={
              toSign.length > 0
                ? translate('overviewToSignShort', { count: toSign.length })
                : translate('overviewFileCount', { count: documents.data.length })
            }
          />
        )}
        {engagements.isSuccess && (
          <Stat
            id="engagements"
            href="/engagements"
            icon={Gauge}
            tone="lilac"
            label={translate('engagements')}
            value={active.length}
            caption={
              relevant?.current_period
                ? `${shorten(relevant.name, 24)} · ${translate('percentUsed', { percent: Math.round(usedShare(relevant) * 100) })}`
                : undefined
            }
          />
        )}
      </section>

      <div className="grid gap-4 sm:gap-6 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          {invoices.isPending ? (
            <Loader className="min-h-32" />
          ) : invoices.error ? (
            <section
              aria-label={translate('overviewImportant')}
              className={cn(cardClass, 'p-5 sm:p-6')}
            >
              <RetryAlert
                what={translate('yourInvoices')}
                onRetry={() => void invoices.refetch()}
              />
            </section>
          ) : (
            <ImportantNow
              attention={asks}
              soon={soon}
              next={next}
              open={open}
              toSign={toSign.length}
              today={today}
              onPay={onPay}
            />
          )}
        </div>
        <RecentDocuments today={today} />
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
