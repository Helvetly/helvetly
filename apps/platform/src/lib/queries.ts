'use client'

import { locale, saveFormatLocale } from '@helvetly/i18n'
import { useQuery, useQueryClient, type QueryKey } from '@tanstack/react-query'
import { useCallback } from 'react'

import { api, setCsrfToken } from '@/lib/api'
import { setWorkspaceTimezone } from '@/lib/timezone'

export const queryKeys = {
  authConfig: ['auth-config'],
  contractSignature: ['contract-signature'],
  schedulingHolidays: ['scheduling', 'holidays'],
  session: ['session'],
  passkeys: ['passkeys'],
  dashboard: ['dashboard'],
  clients: ['clients'],
  documents: ['documents'],
  engagements: ['engagements'],
  // Prefix of lib/members.ts's keys, so Heidi's writes refetch the team.
  members: ['members'],
} as const

export const authConfigQuery = {
  queryKey: queryKeys.authConfig,
  queryFn: () => api.authConfig(),
  staleTime: Infinity,
}

export function useAuthConfig() {
  return useQuery(authConfigQuery)
}

/**
 * Every read of the session goes through here: it also keeps the CSRF token, the workspace's time zone and its
 * number and date format, which formatters read once at load: a changed format reloads the page, as a language does.
 * The UI's language is saved for the person, so Helvetly's emails to them (notifications) are written in it.
 */
async function fetchSession() {
  const session = await api.session()
  setCsrfToken(session.csrf_token)
  setWorkspaceTimezone(session.workspace.timezone)
  // Optional: an older API (or a partial test fixture) has no language to keep in sync.
  if (session.user?.language !== undefined && session.user.language !== locale) {
    session.user.language = locale
    api.setLanguage(locale).catch(() => {}) // best effort: the next session read tries again
  }
  if (saveFormatLocale(session.workspace.number_format ?? null)) window.location.reload()
  return session
}

export function useSession() {
  return useQuery({ queryKey: queryKeys.session, queryFn: fetchSession })
}

/** The session once something else has loaded it; never fetches it (pages before sign-in have none). */
export function useLoadedSession() {
  // The same queryFn as useSession: the two share one query, and its options are whichever observer rendered last.
  return useQuery({ queryKey: queryKeys.session, queryFn: fetchSession, enabled: false }).data
}

export function usePasskeys() {
  return useQuery({
    queryKey: queryKeys.passkeys,
    queryFn: async () => (await api.passkeys()).data,
  })
}

export function useDashboard(currency?: string) {
  return useQuery({
    queryKey: [...queryKeys.dashboard, currency ?? 'default'],
    queryFn: () => api.getKeyFigures(currency),
  })
}

/** Loads a record while the pointer rests on its row, so its drawer opens with the details. */
export function usePrefetch<T>(
  query: (id: string) => { queryKey: QueryKey; queryFn: () => Promise<T> },
) {
  const queryClient = useQueryClient()
  return useCallback(
    (id: string) => void queryClient.prefetchQuery(query(id)),
    [queryClient, query],
  )
}
