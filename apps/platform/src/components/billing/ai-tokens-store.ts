import { useSyncExternalStore } from 'react'

import type { AIPool } from '@/lib/ai'

// One AI token purchase drawer for the whole app (BuyAITokensDrawer in Providers): "Buy tokens" and "Buy more" open it in place.
let current: AIPool | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Opens the drawer to buy an AI token pack for a pool. */
export function openBuyAITokens(pool: AIPool) {
  current = pool
  emit()
}

export function closeBuyAITokens() {
  current = null
  emit()
}

/** The pool whose purchase drawer is open, or null. */
export const useOpenBuyAITokens = () =>
  useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  )
