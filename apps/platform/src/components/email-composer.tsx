'use client'
import { describedBy, FormField } from '@helvetly/ui/components/form-field'
import { Loader } from '@helvetly/ui/components/loader'
import { Paperclip } from 'lucide-react'

import { inputClass as fieldClass, NativeSelect } from '@/components/clients/fields'
import { RecipientFields } from '@/components/recipient-fields'
import { EMAIL_LANGUAGES, type EmailLanguage, type EmailPreview } from '@/lib/email-texts'
import { translate } from '@/lib/i18n'

export type Recipients = { to: string; cc: string; bcc: string }

/**
 * The one way an email with a document is addressed, wherever a document is sent: To (Cc and Bcc behind their
 * toggles), a signature request's title, Helvetly's email as it goes out (its wording cannot be changed) and what
 * goes with it. Field ids are `<id>-to`, `<id>-cc`, `<id>-bcc` and `<id>-title`; errors use the same keys.
 */
export function EmailComposer({
  id,
  recipients,
  onRecipients,
  toTip = translate('separateSeveralAddressesWithCommasDefaultsToTheClient'),
  toPlaceholder = translate('accountsClientCh'),
  toReadOnly,
  title,
  onTitle,
  email,
  errors,
  replyTo,
  attachments,
  people,
}: {
  id: string
  /** None for an email whose recipients are chosen elsewhere (a signature request's signers). */
  recipients?: Recipients
  onRecipients?: (recipients: Recipients) => void
  toTip?: string
  toPlaceholder?: string
  /** Read-only, not disabled, while a draft loads: the dialog's first focus lands in To. */
  toReadOnly?: boolean
  /** A signature request's title, which its email names; none hides the field. */
  title?: string
  onTitle?: (title: string) => void
  /**
   * Helvetly's email for this document, shown as it goes out (a note alone without a subject); none where a preview
   * pane shows it.
   */
  email?: { subject?: string; message?: string }
  errors: Record<string, string>
  replyTo?: string
  /** The files the email carries, by name. */
  attachments?: string[]
  /** The client's contacts and participants, offered as recipients. */
  people?: { name: string; email: string }[]
}) {
  return (
    <>
      {recipients && onRecipients && (
        <RecipientFields
          id={id}
          to={recipients.to}
          onToChange={(to) => onRecipients({ ...recipients, to })}
          toTip={toTip}
          toPlaceholder={toPlaceholder}
          toReadOnly={toReadOnly}
          cc={recipients.cc}
          onCcChange={(cc) => onRecipients({ ...recipients, cc })}
          bcc={recipients.bcc}
          onBccChange={(bcc) => onRecipients({ ...recipients, bcc })}
          errors={errors}
          people={people}
        />
      )}
      {title !== undefined && onTitle && (
        <FormField id={`${id}-title`} label={translate('title')} required error={errors.title}>
          <input
            {...describedBy(`${id}-title`, errors.title)}
            value={title}
            maxLength={200}
            onChange={(event) => onTitle(event.target.value)}
            className={fieldClass}
          />
        </FormField>
      )}
      {email && <StandardEmail email={email} replyTo={replyTo} />}
      {attachments && attachments.length > 0 && (
        <ul aria-label={translate('attachments')} className="grid gap-1">
          {attachments.map((name) => (
            <li
              key={name}
              className="flex min-w-0 items-center gap-2 text-body-sm text-muted-foreground"
            >
              <Paperclip className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{name}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

/** Helvetly's email, read-only: its subject and message when known, and where replies go. */
function StandardEmail({
  email,
  replyTo,
}: {
  email: { subject?: string; message?: string }
  replyTo?: string
}) {
  const note = (
    <p className="text-xs text-muted-foreground">
      {translate('standardEmailNote')}
      {replyTo && ` ${translate('repliesGoTo', { email: replyTo })}`}
    </p>
  )
  // Without a subject only the note shows: a preview pane beside the form may already be the "Email preview" region.
  if (!email.subject) return note
  return (
    <section aria-label={translate('emailPreview')} className="grid gap-1.5">
      <div className="grid max-h-56 gap-1 overflow-y-auto rounded-lg border bg-muted/40 px-3 py-2.5 text-body-sm">
        <span data-slot="email-subject" className="font-medium">
          {email.subject}
        </span>
        {email.message && (
          <p className="whitespace-pre-line text-muted-foreground">{email.message}</p>
        )}
      </div>
      {note}
    </section>
  )
}

/**
 * The email as the recipient gets it: the subject, then the real branded email in a sandboxed frame (no scripts,
 * no navigation), updated as one writes.
 */
export function EmailPreviewPane({
  preview,
  pending,
}: {
  preview: EmailPreview | undefined
  pending: boolean
}) {
  return (
    <section
      aria-label={translate('emailPreview')}
      className="absolute inset-0 grid min-h-0 grid-rows-[auto_1fr] gap-2 p-5 md:p-7"
    >
      <div className="grid gap-0.5">
        <span className="text-xs text-muted-foreground">{translate('emailPreview')}</span>
        <span data-slot="preview-subject" className="truncate text-body font-medium">
          {preview?.subject ?? ''}
        </span>
      </div>
      <div className="relative min-h-80 overflow-hidden rounded-xl border bg-white">
        {preview ? (
          <iframe
            title={translate('emailPreview')}
            sandbox=""
            srcDoc={preview.html}
            className="size-full min-h-80"
          />
        ) : (
          pending && <Loader className="min-h-80" />
        )}
      </div>
    </section>
  )
}

const LANGUAGE_NAMES: Record<EmailLanguage, () => string> = {
  de: () => translate('deutsch'),
  fr: () => translate('franAis'),
  it: () => translate('italiano'),
  en: () => translate('english'),
}

/** The language the email is written in. */
export function EmailLanguageField({
  id,
  value,
  onChange,
}: {
  id: string
  value: EmailLanguage
  onChange: (language: EmailLanguage) => void
}) {
  return (
    <FormField id={id} label={translate('emailLanguage')} tip={translate('emailLanguageTip')}>
      <NativeSelect
        id={id}
        value={value}
        onChange={(event) =>
          onChange(EMAIL_LANGUAGES.find((code) => code === event.target.value) ?? value)
        }
      >
        {EMAIL_LANGUAGES.map((code) => (
          <option key={code} value={code}>
            {LANGUAGE_NAMES[code]()}
          </option>
        ))}
      </NativeSelect>
    </FormField>
  )
}
