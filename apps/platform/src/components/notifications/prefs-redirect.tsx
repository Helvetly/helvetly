'use client'
import { useRouter } from 'next/navigation'
import { useEffect } from 'react'

import { PageLoading } from '@/components/shell/page-loading'

/** The notification preferences: their own settings tab. */
export const PREFS_HREF = '/settings/notifications'

const always = () => true

/**
 * Where the preferences used to be (`/account/notifications`, `/account#notifications`, `/notifications?prefs=1`):
 * old links from emails and bookmarks go to the settings tab. `asked` says whether this address is one of them;
 * keep it a module-level function so the effect runs once.
 */
export function useRedirectToPrefs(asked: () => boolean = always) {
  const router = useRouter()
  useEffect(() => {
    if (asked()) router.replace(PREFS_HREF)
  }, [asked, router])
}

export function PrefsRedirect() {
  useRedirectToPrefs()
  return <PageLoading />
}
