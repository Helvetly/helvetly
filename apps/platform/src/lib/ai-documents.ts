'use client'
// New documents written with AI from Documents (`/api/v1/documents/ai/…`, templates/ai_document.go).
import { useQuery } from '@tanstack/react-query'

import { request } from '@/lib/api'
import type { Language } from '@/lib/clients'
import { translate } from '@/lib/i18n'
import { queryKeys } from '@/lib/queries'
import type {
  ContractClause,
  ContractWarning,
  Generated,
  GoverningLaw,
  WrittenContract,
} from '@/lib/templates'

export type AIDocumentGroup = 'agreements' | 'letters' | 'policies' | 'records' | 'other'

/** A kind of document the AI writes; its outline for the model stays on the server. */
export type AIDocumentType = {
  id: string
  group: AIDocumentGroup
  /** Written under a governing law: the law can be chosen. */
  legal: boolean
  /** Printed with a signature block: offered for signature once saved. */
  signable: boolean
}

export type AIDocumentTypes = {
  types: AIDocumentType[]
  law: { default: GoverningLaw; options: GoverningLaw[] }
}

/** A client whose details the document may use, and the participant of a company it is for. */
export type AIDocumentClient = { client_id: string; participant_id?: string }

export type AIDocumentInput = {
  type: string
  clients: AIDocumentClient[]
  language: Language
  /** Legal types only; "" = the default. */
  governing_law: string
}

export type AIDocumentText = { title: string; intro: string; clauses: ContractClause[] }

export type AIDocumentDraftRequest = AIDocumentInput & {
  description: string
  reference_ids: string[]
  /** Regenerating: the reviewed text and what to change in it. */
  draft?: AIDocumentText
  change?: string
}

export type AIDocumentRequest = AIDocumentInput & AIDocumentText & { folder_id: string | null }

const GROUPS: readonly AIDocumentGroup[] = ['agreements', 'letters', 'policies', 'records', 'other']

const GROUP_LABELS: Record<AIDocumentGroup, string> = {
  agreements: translate('aiDocGroupAgreements'),
  letters: translate('aiDocGroupLetters'),
  policies: translate('aiDocGroupPolicies'),
  records: translate('aiDocGroupRecords'),
  other: translate('aiDocGroupOther'),
}

const TYPE_LABELS: Record<string, string> = {
  contract: translate('aiDocTypeContract'),
  nda: translate('aiDocTypeNda'),
  engagement_letter: translate('aiDocTypeEngagementLetter'),
  power_of_attorney: translate('aiDocTypePowerOfAttorney'),
  consent_form: translate('aiDocTypeConsentForm'),
  proposal: translate('aiDocTypeProposal'),
  client_letter: translate('aiDocTypeClientLetter'),
  payment_reminder: translate('aiDocTypePaymentReminder'),
  termination_letter: translate('aiDocTypeTerminationLetter'),
  invoice_cover_letter: translate('aiDocTypeInvoiceCoverLetter'),
  terms: translate('aiDocTypeTerms'),
  privacy_policy: translate('aiDocTypePrivacyPolicy'),
  meeting_minutes: translate('aiDocTypeMeetingMinutes'),
  report: translate('aiDocTypeReport'),
  certificate: translate('aiDocTypeCertificate'),
  other: translate('aiDocTypeOther'),
}

/** A type's name; one the app does not know yet (a newer API) shows its id. */
export const aiTypeLabel = (id: string) => TYPE_LABELS[id] ?? id

/** The types in their groups, in the groups' order; empty groups left out. */
export function groupTypes(types: readonly AIDocumentType[]) {
  return GROUPS.map((group) => ({
    group,
    label: GROUP_LABELS[group],
    types: types.filter((type) => type.group === group),
  })).filter((entry) => entry.types.length > 0)
}

/** What the details step needs before the text is written, or null. */
export function detailsProblem(description: string) {
  return description.trim() ? null : translate('aiDocDescribeIt')
}

/** A warning as the review says it: what the inputs did not give, or what was removed. */
export function aiWarningText(warning: ContractWarning) {
  if (warning.kind === 'amount') return translate('aiDocAmountNotGiven', { text: warning.text })
  if (warning.kind === 'date') return translate('aiDocDateNotGiven', { text: warning.text })
  if (warning.kind === 'statute')
    return translate('contractStatuteNotInRules', { text: warning.text })
  return translate('contractPersonalDataRemoved', { text: warning.text })
}

type Unchecked<T> = { [K in keyof T]?: T[K] | null }

export const aiDocumentsApi = {
  types: () => request<{ data: AIDocumentTypes }>('/documents/ai/types'),
  draft: (body: AIDocumentDraftRequest) =>
    request<{ data: Unchecked<WrittenContract> }>('/documents/ai/drafts', {
      method: 'POST',
      json: body,
    }).then(({ data }) => ({
      title: data.title ?? '',
      language: data.language ?? body.language,
      intro: data.intro ?? '',
      clauses: data.clauses ?? [],
      warnings: data.warnings ?? [],
    })),
  preview: (body: AIDocumentRequest) =>
    request<{ data: { pdf: string; pages: number } }>('/documents/ai/preview', {
      method: 'POST',
      json: body,
    }),
  create: (body: AIDocumentRequest) =>
    request<{ data: Generated }>('/documents/ai/documents', { method: 'POST', json: body }),
}

export function useAIDocumentTypes() {
  return useQuery({
    queryKey: [...queryKeys.documents, 'ai-types'],
    queryFn: async () => (await aiDocumentsApi.types()).data,
    staleTime: 5 * 60_000,
  })
}
