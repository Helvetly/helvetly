'use client'

import { denyAnalyticsAdvertising } from '@helvetly/ui/lib/ads-measurement'
import { useEffect } from 'react'

/** What starts Google Analytics: the visitor's first interaction, or this long on the page. */
const INTERACTIONS = ['pointerdown', 'keydown', 'scroll', 'touchstart'] as const
export const FALLBACK_MS = 10_000

declare global {
  interface Window {
    /** gtag's command queue: each entry is the `arguments` of one gtag() call. */
    dataLayer?: IArguments[]
  }
}

// gtag reads `arguments` objects from the queue, not arrays; the parameters only type the calls.
function gtag(_command: string, _value: unknown, _options?: object) {
  window.dataLayer?.push(arguments)
}

/** The standard gtag snippet: the queue, the config, and Google's script, loaded once. */
function startGtag(gaId: string) {
  if (window.dataLayer) return
  window.dataLayer = []
  denyAnalyticsAdvertising()
  gtag('js', new Date())
  const page = new URL(window.location.href)
  for (const key of ['gclid', 'dclid', 'gbraid', 'wbraid', 'gad_source', 'gad_campaignid'])
    page.searchParams.delete(key)
  gtag('config', gaId, {
    allow_google_signals: false,
    allow_ad_personalization_signals: false,
    ...(page.href !== window.location.href && { page_location: page.href }),
  })
  const script = document.createElement('script')
  script.async = true
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(gaId)}`
  document.head.append(script)
}

const onHelvetly = () => {
  const { hostname } = window.location
  return hostname === 'helvetly.com' || hostname.endsWith('.helvetly.com')
}

// Ahrefs Web Analytics: cookieless, a few KiB and loaded at once, so it also counts visitors who leave without
// interacting. Its key is public, baked in at build time (NEXT_PUBLIC_AHREFS_ANALYTICS_KEY; empty = off).
function startAhrefs(key: string | undefined) {
  if (!key || document.querySelector('script[src="https://analytics.ahrefs.com/analytics.js"]'))
    return
  const script = document.createElement('script')
  script.async = true
  script.src = 'https://analytics.ahrefs.com/analytics.js'
  script.dataset.key = key
  document.head.append(script)
}

// Google Analytics (GA4) of www.helvetly.com, the measurement id baked in at build time (NEXT_PUBLIC_GA_ID; empty =
// off, so another installation sends nothing). Off on any other host too (local dev, previews). Google's 175 KiB
// script waits for the first interaction or FALLBACK_MS, so it never competes with the first paint; page views of
// client-side navigation come from its enhanced measurement (history changes). The same as staqly.ai's.
export function Analytics() {
  useEffect(() => {
    if (!onHelvetly()) return
    startAhrefs(process.env.NEXT_PUBLIC_AHREFS_ANALYTICS_KEY)
    const gaId = process.env.NEXT_PUBLIC_GA_ID
    if (!gaId) return

    const start = () => {
      stop()
      startGtag(gaId)
    }
    const timer = window.setTimeout(start, FALLBACK_MS)
    const stop = () => {
      window.clearTimeout(timer)
      for (const event of INTERACTIONS) window.removeEventListener(event, start)
    }
    for (const event of INTERACTIONS)
      window.addEventListener(event, start, { once: true, passive: true })
    return stop
  }, [])

  return null
}
