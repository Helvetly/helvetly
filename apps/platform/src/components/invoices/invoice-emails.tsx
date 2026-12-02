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
import { useState } from 'react'
import { toast } from 'sonner'

import { toastError } from '@/components/billing/upgrade-prompt'
import { RecipientFields } from '@/components/recipient-fields'
import { TimelineItem, type TimelineTone } from '@/components/timeline'
import { Person } from '@/components/user-avatar'
import { errorMessage } from '@/lib/api'
import { recipientPeople, useClient } from '@/lib/clients'
import { translate } from '@/lib/i18n'
import {
  formatDay,
  formatMoney,
  useInvoiceEmails,
  useReminderPreview,
  useSendReminder,
  type Invoice,
  type InvoiceEmail,
} from '@/lib/invoices'

import { emails as split, fieldErrors, FormDialog, recipientErrors } from './invoice-dialogs'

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
export function InvoiceEmails({
  invoice,
  onSend,
}: {
  invoice: Invoice
  /** Send (again) the invoice itself; none hides the button. */
  onSend?: () => void
}) {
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
      action={
        onSend && (
          <Button variant="ghost" size="sm" className="text-muted-foreground" onClick={onSend}>
            <Send className="size-3.5" />
            {invoice.sent_at ? translate('sendAgain') : translate('send')}
          </Button>
        )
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
          description={translate('notSentYetSendItFromHereOrDownload')}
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

/**
 * Sends the payment reminder of one instalment now, as the automatic reminders word it (the invoice's language, its
 * PDF attached): the client's address in To, Cc and Bcc as in every send dialog, and the email as the client gets it.
 */
export function ReminderDialog({
  invoice,
  seq,
  onClose,
}: {
  invoice: Invoice
  seq: number
  onClose: () => void
}) {
  const preview = useReminderPreview(invoice.id, seq)
  const client = useClient(invoice.client.id).data
  const send = useSendReminder(invoice.id)
  // One key per dialog: a retry after a lost answer is the same request, never a second email.
  const [key] = useState(() => crypto.randomUUID())
  const [to, setTo] = useState<string | null>(null)
  const [cc, setCc] = useState('')
  const [bcc, setBcc] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [mailDown, setMailDown] = useState(false)
  const recipients = to ?? preview.data?.to.join(', ') ?? ''
  const { count } = instalmentOf(invoice, seq)
  const data = preview.data
  const overdue = data?.timing === 'after'

  const submit = () => {
    const found = recipientErrors(recipients, cc, bcc)
    setErrors(found)
    if (Object.keys(found).length || !data) return
    const list = split(recipients)
    send.mutate(
      { seq, to: list, cc: split(cc), bcc: split(bcc), key },
      {
        onSuccess: () => {
          toast.success(translate('emailReminderSent', { to: list.join(', ') }))
          onClose()
        },
        onError: (error) => {
          if (error.code === 'mail_unavailable') return setMailDown(true)
          if (error.code === 'delivery_uncertain') {
            toast.error(translate('reminderDeliveryUnconfirmed'))
            return onClose()
          }
          const fromServer = fieldErrors(error)
          if (Object.keys(fromServer).length) setErrors(fromServer)
          else toastError(error)
        },
      },
    )
  }

  return (
    <FormDialog
      title={
        count
          ? translate('emailReminderDialogTitle', { seq, count })
          : translate('emailReminderDialogTitleOne', { seq })
      }
      description={translate('emailReminderDialogDescription', { name: invoice.client.name })}
      action={translate('sendReminder')}
      wide
      pending={send.isPending || !data}
      onSubmit={submit}
      onClose={onClose}
    >
      {mailDown && (
        <Callout tone="warning" icon={MailX}>
          {translate('emailReminderMailDown')}
        </Callout>
      )}
      {preview.error ? (
        <Callout tone="warning" icon={MailX}>
          {errorMessage(preview.error)}
        </Callout>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg bg-border/60 text-body-sm">
            <div className="grid min-w-0 content-start gap-0.5 bg-card px-3 py-2">
              <dt className="truncate text-caption text-muted-foreground">
                {translate('emailReminderOpen')}
              </dt>
              <dd className="flex h-5 items-center tabular-nums">
                {data ? formatMoney(data.open, invoice.currency) : '…'}
              </dd>
            </div>
            <div className="grid min-w-0 content-start gap-0.5 bg-card px-3 py-2">
              <dt className="truncate text-caption text-muted-foreground">
                {translate('dueDate')}
              </dt>
              <dd className="flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1 tabular-nums">
                {data ? formatDay(data.due_date) : '…'}
                {data && (
                  <Badge size="sm" tone={overdue ? 'amber' : 'blue'}>
                    {timingLabel(data.due_date, data.today)}
                  </Badge>
                )}
              </dd>
            </div>
          </dl>
          <RecipientFields
            id="remind"
            to={recipients}
            onToChange={setTo}
            toTip={translate('separateSeveralAddressesWithCommasDefaultsToTheClient')}
            toPlaceholder={translate('accountsClientCh')}
            toReadOnly={preview.isPending}
            cc={cc}
            onCcChange={setCc}
            bcc={bcc}
            onBccChange={setBcc}
            errors={errors}
            people={recipientPeople(client)}
          />
          <section aria-label={translate('emailPreview')} className="grid gap-1.5">
            <div className="flex min-w-0 items-baseline justify-between gap-3">
              <span className="text-caption text-muted-foreground">
                {translate('emailPreview')}
              </span>
              {data && (
                <span className="flex min-w-0 items-center gap-1 text-caption text-muted-foreground">
                  <Paperclip className="size-3 shrink-0" aria-hidden />
                  <span className="truncate">{data.attachment}</span>
                </span>
              )}
            </div>
            <p className="truncate text-body-sm font-medium">{data?.subject ?? '…'}</p>
            <div className="relative h-72 overflow-hidden rounded-xl border bg-white">
              {data ? (
                <iframe
                  title={translate('emailPreview')}
                  sandbox=""
                  srcDoc={data.html}
                  className="size-full"
                />
              ) : (
                <Loader className="h-full" />
              )}
            </div>
          </section>
        </>
      )}
    </FormDialog>
  )
}
