'use client'
import { dateLocale } from '@helvetly/i18n'
import { Badge } from '@helvetly/ui/components/badge'
import { Button } from '@helvetly/ui/components/button'
import { Callout } from '@helvetly/ui/components/callout'
import { EmptyState } from '@helvetly/ui/components/empty-state'
import { HelpTip } from '@helvetly/ui/components/form-field'
import { Loader } from '@helvetly/ui/components/loader'
import { Panel } from '@helvetly/ui/components/panel'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import {
  BellRing,
  CalendarClock,
  CircleCheck,
  FileText,
  Mail,
  MailX,
  Paperclip,
  Send,
  type LucideIcon,
} from 'lucide-react'

import { TimelineItem, type TimelineTone } from '@/components/timeline'
import { Person } from '@/components/user-avatar'
import { errorMessage } from '@/lib/api'
import { translate } from '@/lib/i18n'
import { useInvoiceEmails, type Invoice, type InvoiceEmail } from '@/lib/invoices'

// The viewer's own time zone: when the email actually left, not the invoice's civil day.
const sentAt = new Intl.DateTimeFormat(dateLocale, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

/** The viewer's calendar day of an instant, as YYYY-MM-DD. */
const dayOf = (at: string) => {
  const d = new Date(at)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Whole days from `from` to `to` (YYYY-MM-DD). */
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)

type Schedule = Pick<Invoice, 'instalments' | 'plan' | 'due_date'>

/** How many instalments the invoice has, and when instalment `seq` falls due. */
export function instalmentOf(invoice: Schedule, seq: number) {
  if (invoice.instalments) {
    const item = invoice.instalments.items.find((entry) => entry.seq === seq)
    return { count: invoice.instalments.items.length, due: item?.due_date ?? null }
  }
  return { count: invoice.plan?.count ?? null, due: invoice.plan ? invoice.due_date : null }
}

/** "5 days before due", "On the due date", "3 days overdue": when a reminder went, against its due date. */
export function timingLabel(due: string, day: string) {
  const days = daysBetween(day, due)
  if (days > 0) return translate('emailTimingBefore', { days })
  if (days === 0) return translate('emailTimingDueDay')
  return translate('emailTimingOverdue', { days: -days })
}

type Look = { icon: LucideIcon; tone: TimelineTone; title: string; detail?: string }

/** The title, icon and colour of one email; `again` for an invoice that had gone out before. */
export function emailLook(email: InvoiceEmail, invoice: Schedule, again: boolean): Look {
  switch (email.kind) {
    case 'invoice':
      return {
        icon: again ? Send : FileText,
        tone: 'brand',
        title: again ? translate('emailInvoiceSentAgain') : translate('emailInvoiceSent'),
      }
    case 'payment_confirmation':
      return { icon: CircleCheck, tone: 'success', title: translate('paymentConfirmation') }
    case 'dunning': {
      const level = email.level ?? 1
      const final = level === email.levels && level > 1
      return {
        icon: BellRing,
        tone: final ? 'danger' : 'warning',
        title: final
          ? translate('emailDunningFinal')
          : level === 1
            ? translate('emailDunningFirst')
            : translate('emailDunningLevel', { level }),
        detail: email.title ?? undefined,
      }
    }
    case 'instalment_reminder': {
      const seq = email.seq ?? 1
      const { count, due } = instalmentOf(invoice, seq)
      return {
        icon: CalendarClock,
        tone: 'violet',
        title: count
          ? translate('emailInstalmentReminder', { seq, count })
          : translate('emailInstalmentReminderOne', { seq }),
        detail: due ? timingLabel(due, dayOf(email.sent_at)) : undefined,
      }
    }
  }
}

/**
 * The Emails tab: one history of every email Helvetly sent the client about this invoice (the invoice itself,
 * payment confirmations, dunning and instalment reminders), newest first, each with whom it went to, when, who sent
 * it (or that it went on its own) and whether the mail server confirmed it.
 */
export function InvoiceEmails({ invoice }: { invoice: Invoice }) {
  const query = useInvoiceEmails(invoice.id)
  const list = query.data ?? []
  // The oldest invoice email is its first send; every later one is "sent again".
  const firstInvoice = list.findLast((email) => email.kind === 'invoice')?.id
  return (
    <Panel
      title={
        <span className="flex items-center gap-1.5">
          {translate('emailHistoryTitle')}
          <HelpTip label={translate('emailHistoryTitle')}>{translate('emailHistoryTip')}</HelpTip>
        </span>
      }
    >
      {invoice.send_uncertain_at && (
        <Callout tone="warning" icon={MailX} className="mb-3">
          {translate('emailInvoiceUncertain', {
            date: sentAt.format(new Date(invoice.send_uncertain_at)),
          })}
        </Callout>
      )}
      {query.isPending ? (
        <Loader className="py-10" label={translate('loading')} />
      ) : query.error ? (
        <div className="grid justify-items-center gap-2 py-8 text-center">
          <p className="text-body-sm text-muted-foreground">
            {translate('emailHistoryLoadError')} {errorMessage(query.error)}
          </p>
          <Button variant="outline" size="sm" onClick={() => void query.refetch()}>
            {translate('tryAgain')}
          </Button>
        </div>
      ) : list.length === 0 ? (
        <EmptyState
          icon={Mail}
          className="py-8"
          title={translate('emailHistoryEmpty')}
          description={translate('notSentYetUseSendAboveOrDownload')}
        />
      ) : (
        <ol aria-label={translate('emailHistoryTitle')} className="grid pt-1">
          {list.map((email, index) => (
            <Entry
              key={email.id}
              email={email}
              look={emailLook(
                email,
                invoice,
                email.kind === 'invoice' && email.id !== firstInvoice,
              )}
              last={index === list.length - 1}
            />
          ))}
        </ol>
      )}
    </Panel>
  )
}

function Entry({ email, look, last }: { email: InvoiceEmail; look: Look; last: boolean }) {
  const to = email.to.length ? email.to.join(', ') : translate('emailToClient')
  return (
    <TimelineItem tone={look.tone} icon={look.icon} last={last}>
      {/* On a phone the time drops under the title instead of cutting it short. */}
      <div className="flex min-w-0 flex-wrap items-baseline justify-between gap-x-3">
        <p className="min-w-0 text-body-sm font-medium text-pretty">
          {look.title}
          {look.detail && (
            <>
              {' '}
              <span className="font-normal whitespace-nowrap text-muted-foreground">
                · {look.detail}
              </span>
            </>
          )}
        </p>
        <time
          dateTime={email.sent_at}
          className="shrink-0 text-caption text-muted-foreground tabular-nums"
        >
          {sentAt.format(new Date(email.sent_at))}
        </time>
      </div>
      <p className="truncate text-body-sm text-muted-foreground" title={to}>
        {translate('reminderSentTo', { email: to })}
        {email.cc.length > 0 && ` · ${translate('emailCc', { cc: email.cc.join(', ') })}`}
      </p>
      {email.attachments && email.attachments.length > 0 && (
        <p
          className="flex min-w-0 items-center gap-1.5 text-body-sm text-muted-foreground"
          title={email.attachments.join(', ')}
        >
          <Paperclip className="size-3.5 shrink-0" aria-hidden />
          <span className="truncate">
            {translate('emailAlsoAttached', { names: email.attachments.join(', ') })}
          </span>
        </p>
      )}
      <div className="flex min-h-5 flex-wrap items-center gap-2 pt-0.5 text-caption text-muted-foreground">
        {email.sent_by ? (
          <Person person={email.sent_by} size="xs" />
        ) : (
          <Tooltip>
            <TooltipTrigger asChild>
              <Badge size="sm" tabIndex={0}>
                {translate('emailAutomatic')}
              </Badge>
            </TooltipTrigger>
            <TooltipContent className="max-w-64">{translate('emailAutomaticTip')}</TooltipContent>
          </Tooltip>
        )}
        {!email.confirmed && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Badge size="sm" tone="amber" tabIndex={0}>
                {translate('emailUnconfirmed')}
              </Badge>
            </TooltipTrigger>
            <TooltipContent className="max-w-64">
              {translate('reminderDeliveryUnconfirmed')}
            </TooltipContent>
          </Tooltip>
        )}
      </div>
    </TimelineItem>
  )
}
