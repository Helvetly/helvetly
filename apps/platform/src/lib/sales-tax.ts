'use client'

// US sales tax through Stripe Tax (US sellers only): the workspace's connected Stripe account and a draft's estimate.

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'

import { request, type ApiError } from '@/lib/api'

export type SalesTaxConnection = 'not_connected' | 'onboarding' | 'connected'

export type SalesTaxStatus = {
  /** A US seller on a server with Stripe. */
  available: boolean
  status: SalesTaxConnection
  account_id: string | null
  /** Stripe Tax can calculate: the head office is set. */
  tax_active: boolean
  tax_missing: string[]
  /** Loads Stripe's embedded tax settings; null: the company uses its Stripe Dashboard. */
  publishable_key: string | null
}

export type SalesTaxJurisdiction = {
  name: string
  level: string
  state: string
  rate: string
  taxable: string
  amount: string
}

/** The sales tax a document was issued with, or a draft's estimate. */
export type SalesTax = {
  amount: string
  lines: string[]
  jurisdictions: SalesTaxJurisdiction[]
  /** Stripe's taxability reason when no tax applies, such as not_collecting. */
  reason?: string
}

const PATH = '/workspace/sales-tax'
export const salesTaxKey = ['workspace', 'sales-tax'] as const

export function useSalesTaxStatus(enabled = true) {
  return useQuery({
    queryKey: salesTaxKey,
    queryFn: async () => (await request<{ data: SalesTaxStatus }>(PATH)).data,
    enabled,
  })
}

/** Makes the account once, then opens Stripe's onboarding, which returns to Settings → Company. */
export function useConnectStripe() {
  return useMutation<string, ApiError, void>({
    mutationFn: async () =>
      (await request<{ data: { url: string } }>(`${PATH}/connect`, { method: 'POST' })).data.url,
  })
}

export function useDisconnectStripe() {
  const queryClient = useQueryClient()
  return useMutation<void, ApiError, void>({
    mutationFn: () => request<void>(PATH, { method: 'DELETE' }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: salesTaxKey }),
  })
}

/** The client secret of Stripe's embedded tax settings and registrations. */
export async function fetchSalesTaxSession(): Promise<string> {
  return (await request<{ data: { client_secret: string } }>(`${PATH}/session`, { method: 'POST' }))
    .data.client_secret
}

/** What Stripe Tax would charge on a saved draft now; the issue calculates again. */
export function useSalesTaxEstimate(
  invoiceId: string | undefined,
  revision: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: ['invoices', invoiceId, 'sales-tax', revision],
    queryFn: async () =>
      (await request<{ data: SalesTax }>(`/invoices/${invoiceId}/sales-tax`, { method: 'POST' }))
        .data,
    enabled: enabled && !!invoiceId,
    retry: false,
  })
}

const LEVEL_SUFFIX: Record<string, string> = { state: ' State', county: ' County', city: ' City' }

/** "California State 6.00%", as the PDF prints it (invoicepdf.SalesTaxLabel). */
export function jurisdictionLabel(
  j: Pick<SalesTaxJurisdiction, 'name' | 'level' | 'rate'>,
): string {
  const suffix = LEVEL_SUFFIX[j.level] ?? ''
  const name = suffix && !j.name.endsWith(suffix) ? j.name + suffix : j.name
  const rate = Number(j.rate)
  return `${name} ${Number.isFinite(rate) ? rate.toFixed(2) : j.rate}%`
}
