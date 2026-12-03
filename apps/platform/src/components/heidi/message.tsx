'use client'
import { dateLocale } from '@helvetly/i18n'
import { Button } from '@helvetly/ui/components/button'
import { ConfirmDialog } from '@helvetly/ui/components/confirm-dialog'
import { HeidiSparkle } from '@helvetly/ui/components/heidi-mark'
import { switchLanguage } from '@helvetly/ui/components/language-switcher'
import { useSidebarIfAny } from '@helvetly/ui/components/sidebar'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { cn } from '@helvetly/ui/lib/utils'
import { AlertCircle, Check, Copy, FileText, Info, RotateCw } from 'lucide-react'
import { useTheme } from 'next-themes'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { lazy, Suspense, useRef, useState } from 'react'
import { toast } from 'sonner'

import { useAIApproval } from '@/components/ai/ai-approval'
import { useOpenHref } from '@/components/record-link'
import { errorMessage } from '@/lib/api'
import type { HeidiAction } from '@/lib/heidi'
import { translate } from '@/lib/i18n'
import { documentName, useSendInvoice } from '@/lib/invoices'

import { ActivityLine } from './activity-line'
import { HeidiFormView } from './heidi-form'
import { ImportCard } from './import-card'
import { MessageMenu } from './message-menu'
import { splitQuote } from './quote'
import { Records, recordsText } from './records'
import type { BoundScreenAction } from './screen-controls'
import type { ChatMessage } from './use-heidi'

// react-markdown and remark-gfm load with the first answer, not with every page that has the panel.
const Markdown = lazy(() => import('./markdown').then((module) => ({ default: module.Markdown })))

/** What an action button does: a page of ours, or (for sending) a confirmation first. */
function Actions({ actions, screen }: { actions: HeidiAction[]; screen?: BoundScreenAction }) {
  const [review, setReview] = useState(false)
  const [used, setUsed] = useState(false)
  const apply = () => {
    setReview(false)
    setUsed(true)
    if (!screen?.apply()) toast.error(translate('heidiScreenChanged'))
  }
  const router = useRouter()
  const openHref = useOpenHref()
  const [sending, setSending] = useState<Extract<HeidiAction, { id: 'send_invoice' }> | null>(null)
  const send = useSendInvoice()
  const { setTheme } = useTheme()
  const sidebar = useSidebarIfAny()

  const run = (action: HeidiAction) => {
    switch (action.id) {
      case 'screen_action':
        return setReview(true)
      case 'open_client':
        return openHref(`/clients?id=${encodeURIComponent(action.client_id)}`)
      case 'open_engagement':
        return openHref(`/engagements?id=${encodeURIComponent(action.engagement_id)}`)
      case 'open_invoice':
        return openHref(`/invoices?id=${encodeURIComponent(action.invoice_id)}`)
      case 'open_session':
        return openHref(`/scheduling?session=${encodeURIComponent(action.occurrence_id)}`)
      case 'list_overdue_invoices':
        return router.push('/invoices?status=overdue&kind=invoice')
      case 'create_invoice':
        return openHref('/invoices/new')
      case 'send_invoice':
        return setSending(action)
      // The same code as the language menu, the theme menu and ⌘B: the person sees the change at once.
      case 'set_language':
        return switchLanguage(action.value)
      case 'set_theme':
        return setTheme(action.value)
      case 'toggle_sidebar':
        return sidebar?.toggleSidebar()
      case 'open_page':
        return openHref(action.href)
    }
  }

  return (
    <div className="mt-3 flex flex-wrap gap-2">
      {actions.slice(0, 2).map((action) =>
        action.id === 'screen_action' && screen?.href && !used ? (
          <Button key={action.id} variant="outline" size="sm" asChild>
            <Link
              href={screen.href}
              onClick={(event) => {
                if (!screen.apply()) {
                  event.preventDefault()
                  toast.error(translate('heidiScreenChanged'))
                }
                setUsed(true)
              }}
            >
              {screen.label}
            </Link>
          </Button>
        ) : (
          <Button
            key={action.id}
            variant="outline"
            size="sm"
            disabled={action.id === 'screen_action' && (used || !screen)}
            onClick={() => run(action)}
          >
            {action.id === 'screen_action'
              ? (screen?.label ?? translate('heidiScreenChanged'))
              : action.label}
          </Button>
        ),
      )}
      {review && screen && (
        <fieldset className="basis-full space-y-2" aria-label={translate('confirm')}>
          <p className="break-words whitespace-pre-wrap">{screen.review}</p>
          <Button size="sm" onClick={apply}>
            {translate('confirm')}
          </Button>{' '}
          <Button size="sm" variant="outline" onClick={() => setReview(false)}>
            {translate('cancel')}
          </Button>
        </fieldset>
      )}
      {sending && (
        <ConfirmDialog
          key={sending.invoice_id}
          title={translate('sendThisInvoice')}
          body={translate('itGoesToTheClientByEmailWithThe', { subject: sending.subject })}
          confirmLabel={translate('sendInvoice')}
          tone="default"
          onDecide={(approved) => {
            setSending(null)
            if (approved)
              send.mutate(
                { id: sending.invoice_id, input: { subject: sending.subject } },
                {
                  onSuccess: (invoice) =>
                    toast.success(translate('sent2', { value1: documentName(invoice) })),
                  onError: (error) => toast.error(errorMessage(error)),
                },
              )
          }}
        />
      )}
    </div>
  )
}

const NOTICES = {
  empty: 'heidiNoticeEmpty',
  truncated: 'heidiNoticeTruncated',
  withheld: 'heidiNoticeWithheld',
  declined: 'heidiNoticeDeclined',
  submitted: 'heidiNoticeSubmitted',
  done: 'heidiNoticeDone',
  failed: 'heidiNoticeFailed',
  no_model: 'heidiNoticeNoModel',
  no_approval: 'heidiNoticeNoApproval',
} as const satisfies Record<NonNullable<ChatMessage['notice']>, string>

/**
 * A system notice on an answer, in the reader's language: muted, like the other words Helvetly adds around
 * Heidi's. Without AI approval it offers the approval and sends the question again.
 */
export function Notice({
  message,
  busy,
  onRetry,
}: {
  message: ChatMessage
  busy: boolean
  onRetry: () => void
}) {
  const { ensure } = useAIApproval()
  if (!message.notice) return null
  return (
    <div
      role="note"
      data-notice={message.notice}
      className="mt-2 grid gap-2 rounded-lg bg-muted/50 px-3 py-2 text-body-sm text-muted-foreground"
    >
      <div className="flex items-start gap-2">
        <Info aria-hidden className="mt-0.5 size-3.5 shrink-0" />
        <div className="grid min-w-0 gap-1 text-pretty">
          <p>{translate(NOTICES[message.notice])}</p>
          {message.noticeText && (
            <Suspense fallback={<p className="whitespace-pre-wrap">{message.noticeText}</p>}>
              <div className="text-foreground">
                <Markdown text={message.noticeText} streaming={false} />
              </div>
            </Suspense>
          )}
        </div>
      </div>
      {message.notice === 'no_approval' && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pl-5.5">
          <Button
            variant="outline"
            size="sm"
            className="bg-background"
            disabled={busy}
            onClick={() => void ensure().then((approved) => approved && onRetry())}
          >
            {translate('heidiNoticeApproveAndSend')}
          </Button>
          <Link
            href="/account#ai-approval"
            className="underline underline-offset-2 transition-colors hover:text-foreground"
          >
            {translate('aiApprovalSettings')}
          </Link>
        </div>
      )}
    </div>
  )
}

/** A quiet icon button under a finished answer; a check confirms the copy. */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false)
  const label = copied ? translate('copied2') : translate('copy5')
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label={label}
          // Keeps the row shown while "Copied" confirms the click.
          data-copied={copied || undefined}
          className="text-muted-foreground"
          onClick={() =>
            void navigator.clipboard.writeText(text).then(
              () => {
                setCopied(true)
                setTimeout(() => setCopied(false), 1500)
              },
              () => toast.error(translate('couldnTCopyTheAnswer')),
            )
          }
        >
          {copied ? <Check /> : <Copy />}
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  )
}

const clock = new Intl.DateTimeFormat(dateLocale, { hour: '2-digit', minute: '2-digit' })
const dayAndClock = new Intl.DateTimeFormat(dateLocale, {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})
const fullDate = new Intl.DateTimeFormat(dateLocale, { dateStyle: 'full', timeStyle: 'short' })

/** "08:31" today, "10 Nov, 08:31" on another day. */
export function messageTime(at: Date, now = new Date()) {
  return (at.toDateString() === now.toDateString() ? clock : dayAndClock).format(at)
}

function Time({ at, className }: { at?: Date; className?: string }) {
  if (!at) return null
  return (
    <time dateTime={at.toISOString()} title={fullDate.format(at)} className={className}>
      {messageTime(at)}
    </time>
  )
}

export function Message({
  message,
  answer,
  busy,
  highlighted,
  onRetry,
  onSubmitForm,
  onQuote,
  turnFiles,
}: {
  message: ChatMessage
  /** The message that answered this one's form, if any. */
  answer?: string
  busy: boolean
  highlighted: boolean
  onRetry: () => void
  onSubmitForm: (text: string, files: File[]) => void
  /** Quotes part of this message in the next one (from the right-click menu). */
  onQuote: (quote: string) => void
  /** Files of the question this answer replies to, kept in this browser. */
  turnFiles?: File[]
}) {
  const answerText = useRef<HTMLDivElement>(null)

  if (message.role === 'user') {
    const { quote, body } = splitQuote(message.text)
    return (
      <li data-message={message.id} className="grid justify-items-end gap-1">
        <MessageMenu plain={() => body} onQuote={onQuote}>
          <div
            className={cn(
              'grid max-w-[85%] justify-items-end gap-1.5 rounded-2xl rounded-br-md bg-heidi-soft px-3.5 py-2 text-body-sm leading-relaxed whitespace-pre-wrap text-foreground @sm/heidi:text-body',
              highlighted && 'ring-2 ring-heidi/50',
            )}
          >
            {quote && (
              <blockquote className="line-clamp-3 justify-self-stretch border-l-2 border-heidi/50 pl-2 text-body-sm text-muted-foreground">
                {quote}
              </blockquote>
            )}
            {body}
            {message.attachments.length > 0 && (
              <ul className="flex flex-wrap justify-end gap-1">
                {message.attachments.map((name) => (
                  <li
                    key={name}
                    className="flex items-center gap-1 rounded-md bg-card px-1.5 py-0.5 text-caption text-muted-foreground"
                  >
                    <FileText className="size-3" /> {name}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </MessageMenu>
        <Time at={message.at} className="px-1 text-caption text-muted-foreground" />
      </li>
    )
  }

  const streaming = message.state === 'streaming'
  const records = message.records?.length ? recordsText(message.records) : ''
  const markdown = records ? `${message.text}\n\n${records}` : message.text
  return (
    <li
      data-message={message.id}
      className="group/answer grid gap-1.5 motion-safe:animate-in motion-safe:duration-300 motion-safe:fade-in motion-safe:slide-in-from-bottom-1"
    >
      <div className="flex items-center gap-1.5 px-1 text-caption text-muted-foreground">
        <HeidiSparkle className="size-3.5" />
        <span className="font-medium text-foreground">{translate('heidi')}</span>
        <Time at={message.at} />
      </div>
      <MessageMenu
        markdown={markdown}
        plain={() => {
          const text = answerText.current?.innerText || answerText.current?.textContent || ''
          return records ? `${text.trim()}\n\n${records}` : text.trim()
        }}
        onQuote={onQuote}
      >
        <div
          className={cn(
            // The answer sits on the panel itself, like a page of text; only the question is a bubble.
            'min-w-0 rounded-lg px-1 text-body-sm leading-relaxed text-foreground @sm/heidi:text-body',
            highlighted && 'ring-2 ring-heidi/50 ring-offset-4 ring-offset-background',
          )}
        >
          <ActivityLine message={message} />
          {message.text && (
            <div
              ref={answerText}
              // A finished answer's text can be selected and quoted in a reply (see the panel).
              data-answer={streaming ? undefined : ''}
            >
              <Suspense fallback={<p className="whitespace-pre-wrap">{message.text}</p>}>
                <Markdown text={message.text} streaming={streaming} />
              </Suspense>
              {streaming && (
                <span
                  aria-hidden
                  className="ml-0.5 inline-block h-[1.05em] w-[2px] translate-y-[3px] animate-pulse rounded-full bg-heidi/70 motion-reduce:animate-none"
                />
              )}
            </div>
          )}
          <Notice message={message} busy={busy} onRetry={onRetry} />
          {message.records && message.records.length > 0 && <Records records={message.records} />}
          {message.importId && <ImportCard batchId={message.importId} />}
          {message.form && (
            <HeidiFormView
              form={message.form}
              answer={answer}
              disabled={busy}
              attachments={turnFiles}
              onSubmit={onSubmitForm}
            />
          )}
          {message.actions.length > 0 && message.state !== 'streaming' && (
            <Actions actions={message.actions} screen={message.screen} />
          )}
          {message.state === 'stopped' && (
            <p className="mt-1 text-body-sm text-muted-foreground">{translate('stopped')}</p>
          )}
          {message.state === 'error' && (
            <div
              role="alert"
              className="mt-2 flex items-center gap-3 rounded-lg border border-destructive/20 bg-destructive-surface/40 py-2 pr-2 pl-3 text-body-sm"
            >
              {/* The icon sits on the first line of the words; Retry stays at the end, centred beside them. */}
              <span className="flex min-w-0 flex-1 items-start gap-2.5 self-center">
                <AlertCircle aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
                <span className="min-w-0 text-pretty text-foreground">
                  {message.error ?? translate('somethingWentWrong2')}
                </span>
              </span>
              <Button
                variant="outline"
                size="sm"
                className="shrink-0 gap-1.5 self-center bg-background"
                disabled={busy}
                onClick={onRetry}
              >
                <RotateCw className="size-3.5" aria-hidden />
                {translate('retry2')}
              </Button>
            </div>
          )}
        </div>
      </MessageMenu>
      {message.state === 'done' && message.text && (
        // Quiet until the answer is hovered or focused; always there on touch screens.
        <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-focus-within/answer:opacity-100 group-hover/answer:opacity-100 has-data-copied:opacity-100 motion-reduce:transition-none pointer-coarse:opacity-100">
          <CopyButton text={markdown} />
        </div>
      )}
    </li>
  )
}
