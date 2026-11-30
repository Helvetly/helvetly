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
    const saved = new Map<HTMLLinkElement, { href: string | null; type: string }>()
    const added: HTMLLinkElement[] = []
    const add = (rel: string) => {
      const link = document.createElement('link')
      link.rel = rel
      document.head.append(link)
      added.push(link)
    }
    // Swap the href of Next's own icon links rather than add more: browsers pick among several unpredictably.
    const apply = () => {
      if (!document.head.querySelector('link[rel~="icon"]')) add('icon')
      if (!added.some((link) => link.rel === 'apple-touch-icon')) add('apple-touch-icon')
      for (const link of document.head.querySelectorAll<HTMLLinkElement>(
        'link[rel~="icon"], link[rel="apple-touch-icon"]',
      )) {
        if (!added.includes(link) && !saved.has(link))
          saved.set(link, { href: link.getAttribute('href'), type: link.type })
        if (link.getAttribute('href') === icon) continue
        link.href = icon
        link.type = 'image/png'
      }
    }
    apply()
    // A client-side navigation re-renders the page's metadata, which puts Next's icon links (and the default icon) back.
    const observer = new MutationObserver(apply)
    observer.observe(document.head, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['href'],
    })
    return () => {
      observer.disconnect()
      for (const [link, { href, type }] of saved) {
        if (href === null) link.removeAttribute('href')
        else link.setAttribute('href', href)
        link.type = type
      }
      for (const link of added) link.remove()
    }
  }, [icon])
  return null
}
