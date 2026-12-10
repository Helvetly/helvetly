// Helvetly's client emails as a send step shows them, typed by hand. Nobody can change their wording.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { request } from '@/lib/api'

export const EMAIL_LANGUAGES = ['de', 'fr', 'it', 'en'] as const
export type EmailKind =
  | 'invoice'
  | 'credit_note'
  | 'proforma'
  | 'quote'
  | 'payment_confirmation'
  | 'document'
  | 'signature_request'
  | 'signature_reminder'
export type EmailLanguage = (typeof EMAIL_LANGUAGES)[number]

/** `reply_to`: where the client's answer goes (the reply-to email, else the company's, else the sender's). */
export type EmailDraft = {
  to: string[]
  subject: string
  message: string
  reply_to?: string
  amount_due?: string
}

/** An email as the client would get it, from a send step's preview route. */
export type EmailPreview = { subject: string; html: string }

type One<T> = { data: T }

export const emailKeys = {
  invoiceDraft: (id: string) => ['invoices', 'detail', id, 'email-draft'] as const,
  quoteDraft: (id: string) => ['quotes', 'detail', id, 'email-draft'] as const,
}

/** The email a send dialog sends: recipients, and Helvetly's subject and message in the document's language. */
export const invoiceDraftQuery = (id: string) => ({
  queryKey: emailKeys.invoiceDraft(id),
  queryFn: async () =>
    (await request<One<EmailDraft>>(`/invoices/${encodeURIComponent(id)}/email`)).data,
})
export const quoteDraftQuery = (id: string) => ({
  queryKey: emailKeys.quoteDraft(id),
  queryFn: async () =>
    (await request<One<EmailDraft>>(`/quotes/${encodeURIComponent(id)}/email`)).data,
})

export const useInvoiceEmailDraft = (id: string) => useQuery(invoiceDraftQuery(id))
export const useQuoteEmailDraft = (id: string) => useQuery(quoteDraftQuery(id))

/** A language for an email: the client's when it is one of ours, else the given fallback. */
export const emailLanguage = (
  language: string | null | undefined,
  fallback: EmailLanguage = 'en',
): EmailLanguage => EMAIL_LANGUAGES.find((code) => code === language) ?? fallback

/** value, once it has stopped changing for `ms`. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value)
  const key = JSON.stringify(value)
  useEffect(() => {
    const timer = setTimeout(() => setSettled(JSON.parse(key) as T), ms)
    return () => clearTimeout(timer)
  }, [key, ms])
  return settled
}

/**
 * The real branded email for what a send step has so far, from its preview route (`/signatures/email-preview`,
 * `/templates/email-preview`): asked again once typing pauses, the last one shown meanwhile.
 */
export function useEmailPreview(path: string, body: Record<string, unknown>, enabled = true) {
  const settled = useSettled(body, 400)
  return useQuery({
    queryKey: ['email-preview', path, settled],
    queryFn: async () =>
      (await request<One<EmailPreview>>(path, { method: 'POST', json: settled })).data,
    placeholderData: keepPreviousData,
    enabled,
  })
}
