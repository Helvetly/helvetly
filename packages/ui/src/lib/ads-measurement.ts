const endpoint = 'https://api.helvetly.com/api/v1/public/ads/measurement'
const apiOrigin = new URL(endpoint).origin
export const adsAllowed = () => document.cookie.split('; ').includes('helvetly_ads=yes')

export function adClick(search: string) {
  const input = new URLSearchParams(search)
  const click = new URLSearchParams()
  for (const key of ['gclid', 'gbraid', 'wbraid']) {
    const value = input.get(key)
    if (value && /^[\w.~-]{1,512}$/.test(value)) click.set(key, value)
  }
  return click.toString()
}

export const paidAdsAllowed = () =>
  adsAllowed() && /(?:^|; )helvetly_paid_ads=[a-f0-9-]{36}(?:;|$)/.test(document.cookie)

export function adsSignupId() {
  return document.cookie.match(/(?:^|; )__Host-helvetly_signup=([A-Z2-7]{26})(?:;|$)/)?.[1]
}

/** The Google script runs on a separate origin with no access to either parent page. */
export function measureAds(
  event: { type: 'signup' | 'subscription'; id: string } | { type: 'landing'; click: string },
) {
  const allowed = () => (event.type === 'subscription' ? paidAdsAllowed() : adsAllowed())
  if (!allowed()) return
  const conversion = event.type !== 'landing'
  if (conversion && !/^[A-Z2-7]{26}$/.test(event.id)) return
  const frameId = conversion ? 'helvetly-ads-' + event.type + '-' + event.id : ''
  if (frameId && document.getElementById(frameId)) return
  const frame = document.createElement('iframe')
  if (frameId) frame.id = frameId
  frame.hidden = true
  frame.title = 'Google Ads'
  frame.referrerPolicy = 'no-referrer'
  frame.addEventListener(
    'load',
    () => {
      if (allowed())
        frame.contentWindow?.postMessage(conversion ? event : { type: 'landing' }, apiOrigin)
    },
    { once: true },
  )
  frame.src = endpoint + (event.type === 'landing' ? '?' + event.click : '')
  document.body.append(frame)
  // Removing a conversion frame on dispatch or a React unmount aborts the tag's outstanding requests.
  // A reload may retry the same transaction ID while its server-issued marker is valid.
  if (!conversion) return () => frame.remove()
  const onFocus = () => {
    if (allowed()) return
    frame.remove()
    window.removeEventListener('focus', onFocus)
    window.removeEventListener('ads-choice', onFocus)
  }
  window.addEventListener('focus', onFocus)
  window.addEventListener('ads-choice', onFocus)
}

// GA4 on ordinary pages cannot grant advertising consent. Only the isolated measurement frame may do so.
export function denyAnalyticsAdvertising() {
  const target = window as Window & { dataLayer?: IArguments[] }
  target.dataLayer ??= []
  function queue(_command: string, _operation: string, _value: unknown) {
    target.dataLayer?.push(arguments)
  }
  queue('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
  })
  queue('set', 'ads_data_redaction', true)
}
