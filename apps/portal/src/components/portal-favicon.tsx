'use client'

import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'

import { portalScopeQuery } from '@/lib/portal'

/**
 * The tab shows the supplier's logo once the page knows whose portal it is (sign-in, booking and signed-in pages
 * alike); the portal's own icon stays on the shared portal, a closed one or a workspace without a logo.
 */
export function PortalFavicon() {
  const scope = useQuery(portalScopeQuery)
  const icon = scope.data?.icon_url
  useEffect(() => {
    if (!icon) return
    // Swap the href of Next's own icon links rather than add more: browsers pick among several unpredictably.
    const icons = Array.from(document.head.querySelectorAll<HTMLLinkElement>('link[rel~="icon"]'))
    const saved = icons.map((link) => ({ link, href: link.getAttribute('href'), type: link.type }))
    const added = ['icon', 'apple-touch-icon']
      .filter((rel) => rel === 'apple-touch-icon' || icons.length === 0)
      .map((rel) => {
        const link = document.createElement('link')
        link.rel = rel
        document.head.append(link)
        return link
      })
    for (const link of [...icons, ...added]) {
      link.href = icon
      link.type = 'image/png'
    }
    return () => {
      for (const { link, href, type } of saved) {
        if (href === null) link.removeAttribute('href')
        else link.setAttribute('href', href)
        link.type = type
      }
      for (const link of added) link.remove()
    }
  }, [icon])
  return null
}
