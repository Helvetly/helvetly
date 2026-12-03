import { formatDate } from '@helvetly/ui/lib/format'
// An invoice's dunning, typed by hand from "Dunning" in docs/invoices-contract.md.
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { request } from '@/lib/api'
import { translate } from '@/lib/i18n'
import type { Decimal } from '@/lib/invoices'

export type DunningNotice = {
  /** 0: the whole invoice; n ≥ 1: instalment n of its schedule, which has its own series of levels. */
  seq: number
  level: number
  levels: number
  /** In the invoice's language: "Zahlungserinnerung", "2. Mahnung", "Letzte Mahnung". */
  title: string
  sent_at: string
  sent_on: string
  open_amount: Decimal
  fee: Decimal
  interest: Decimal
  total: Decimal
  interest_rate: Decimal
  interest_from: string | null
  email: string
  /** The person's name when sent by hand; null for the hourly job. */
  sent_by: string | null
  /** The mail server took it; false while it goes out, or when it may have gone (never sent again by itself). */
  confirmed: boolean
}

export type Dunning = {
  /** Issued, open, receivable. */
  applies: boolean
  /** Automatic reminders run for this invoice: the instalments switch for one with instalments, else dunning's. */
  enabled: boolean
  client_enabled: boolean
  paused: boolean
  /** The client has the invoice (emailed, marked as sent, or issued elsewhere); no reminder goes before. */
  invoice_sent: boolean
  /** When the next step may go (one reminder a day per invoice and instalment); null when it may go now. */
  next_at: string | null
  /** The most pressing next step; for instalments the earliest due open one's. */
  next: { level: number; levels: number; title: string; due_on: string; seq: number } | null
  notices: DunningNotice[]
}

type One<T> = { data: T }
export type DunningAction = 'send' | 'pause' | 'resume'

const path = (id: string) => `/invoices/${encodeURIComponent(id)}/dunning`

export const dunningApi = {
  get: (id: string) => request<One<Dunning>>(path(id)),
  run: (id: string, action: DunningAction) =>
    request<One<Dunning>>(`${path(id)}/${action}`, { method: 'POST', json: {} }),
}

/** The letter of a sent notice, opened in the browser (the session cookie goes along). */
export const noticePdfUrl = (id: string, level: number, seq = 0) =>
  `/api/v1${path(id)}/${level}/pdf${seq > 0 ? `?seq=${seq}` : ''}`

export const dunningKey = (id: string) => ['invoices', 'detail', id, 'dunning'] as const

export function useDunning(id: string, enabled = true) {
  return useQuery({
    queryKey: dunningKey(id),
    queryFn: async () => (await dunningApi.get(id)).data,
    enabled,
  })
}

export function useDunningAction(id: string) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (action: DunningAction) => (await dunningApi.run(id, action)).data,
    onSuccess: (dunning) => queryClient.setQueryData(dunningKey(id), dunning),
    // A refusal (sent meanwhile, too soon) means the card is stale: read it again.
    onError: () => queryClient.invalidateQueries({ queryKey: dunningKey(id) }),
  })
}

/** What happens next, in a few words, for the invoice's dunning card. */
export function dunningSummary(dunning: Dunning): string {
  if (!dunning.applies || !dunning.next)
    return dunning.notices.length > 0
      ? translate('allRemindersWereSent')
      : translate('nothingIsDue')
  if (!dunning.enabled) return translate('dunningIsOffInTheInvoiceSettingsYouCan')
  if (!dunning.client_enabled) return translate('thisClientGetsNoRemindersYouCanSendBy')
  if (dunning.paused) return translate('pausedNoReminderGoesOutUntilYouResume')
  const { title, seq, due_on } = dunning.next
  if (seq > 0) return translate('instalmentGoesOutOn', { title, seq, date: formatDate(due_on) })
  return translate('goesOutOn', { title, value2: formatDate(due_on) })
}
