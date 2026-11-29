'use client'

import { fragmentId } from '@helvetly/ui/lib/fragment-id'
import { useEffect } from 'react'

/** Opens the question a link points at (`/faq#trial`), which not every browser does for a closed <details>. */
export function OpenQuestion() {
  useEffect(() => {
    const open = () => {
      const target = document.getElementById(fragmentId())
      if (target instanceof HTMLDetailsElement) target.open = true
    }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [])
  return null
}
