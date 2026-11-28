import { useSyncExternalStore } from 'react'

import type { FeatureKey } from '@/lib/billing'

// One upgrade drawer for the whole app (UpgradeDrawer in Providers): a gated action opens it in place.
let current: FeatureKey | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** Opens the upgrade drawer for a feature the plan lacks: what it gives and the way to the plan that has it. */
export function openUpgrade(feature: FeatureKey) {
  current = feature
  emit()
}

export function closeUpgrade() {
  current = null
  emit()
}

/** The feature whose upgrade drawer is open, or null. */
export const useOpenUpgrade = () =>
  useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  )
