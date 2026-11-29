'use client'
import { type FocusEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react'

/** Run a showcase only while visible and while the visitor isn't using its controls. */
export function useShowcasePlayback(threshold: number) {
  const ref = useRef<HTMLDivElement>(null)
  const [visible, setVisible] = useState(false)
  const [hovered, setHovered] = useState(false)
  const [focused, setFocused] = useState(false)

  useEffect(() => {
    const el = ref.current
    if (!el || typeof IntersectionObserver === 'undefined') return
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
    const observer = new IntersectionObserver(([entry]) => setVisible(!!entry?.isIntersecting), {
      threshold,
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [threshold])

  return {
    playing: visible && !hovered && !focused,
    controls: {
      ref,
      onPointerEnter: () => setHovered(true),
      onPointerLeave: () => setHovered(false),
      onFocus: () => setFocused(true),
      onBlur: (event: FocusEvent<HTMLDivElement>) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false)
      },
    },
  }
}

/** Both showcases select a tab when it receives focus. */
export function moveShowcaseFocus(event: KeyboardEvent<HTMLDivElement>) {
  const list = event.currentTarget
  const vertical = list.getAttribute('aria-orientation') === 'vertical'
  const tabs = Array.from(list.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
  const index = tabs.findIndex((tab) => tab === event.target)
  if (index === -1) return
  let next: number
  switch (event.key) {
    case 'Home':
      next = 0
      break
    case 'End':
      next = tabs.length - 1
      break
    case vertical ? 'ArrowDown' : 'ArrowRight':
      next = (index + 1) % tabs.length
      break
    case vertical ? 'ArrowUp' : 'ArrowLeft':
      next = (index + tabs.length - 1) % tabs.length
      break
    default:
      return
  }
  event.preventDefault()
  tabs[next]?.focus()
}
