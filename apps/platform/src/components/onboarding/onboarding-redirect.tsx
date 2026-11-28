'use client'

import { defaultLocale, localizedHref } from '@helvetly/i18n'
import { usePathname, useRouter } from 'next/navigation'
import { useEffect, type ReactNode } from 'react'

import { isActivating } from '@/components/billing/activating'
import { CHOOSE_PLAN_PATH } from '@/components/shell/plan-gate'
import type { Session } from '@/lib/api'
import { PLAN_PICKER_PATH, useBilling } from '@/lib/billing'
import { safeNextPath } from '@/lib/safe'

export const WELCOME_PATH = '/welcome'

/** Whether `pathname` is the welcome (the static export serves it as /welcome/). */
export const isWelcome = (pathname: string) =>
  localizedHref(pathname, defaultLocale).replace(/\/$/, '') === WELCOME_PATH

/** The welcome, coming back to `next` once it is finished; never to itself or the wait after Checkout. */
export function welcomeHref(next: string) {
  const safe = safeNextPath(next)
  const path = new URL(safe, 'http://x').pathname
  return safe === '/' || isWelcome(path) || isActivating(path)
    ? WELCOME_PATH
    : `${WELCOME_PATH}?next=${encodeURIComponent(safe)}`
}

/**
 * Sends someone who hasn't seen the welcome yet to /welcome, from whichever page they opened; the
 * page doesn't render meanwhile, so it never flashes. The welcome sends them back when it ends.
 * After the welcome, a workspace that still needs its first plan choice can open the picker and the
 * Stripe activation screen.
 */
export function OnboardingRedirect({
  session,
  children,
}: {
  session: Session
  children: ReactNode
}) {
  const pathname = usePathname()
  const router = useRouter()
  const path = (pathname ?? '').replace(/\/$/, '')
  const billing = useBilling()
  const fresh = session.onboarded === false
  // As in PlanGate, only the first answer is waited for.
  const waiting =
    fresh && billing.isPending && billing.failureCount === 0 && billing.errorUpdateCount === 0
  const locked = Boolean(billing.data?.enabled && billing.data.locked)
  const welcome = isWelcome(pathname)
  const activating = isActivating(path)
  const needsPlan =
    !fresh && session.plan_choice_required && !activating && path !== PLAN_PICKER_PATH

  // The wait after Checkout stays put (the workspace is on Free until the plan is in), then goes home and on here.
  const away = fresh && !waiting && !activating && (locked ? welcome : !welcome)

  useEffect(() => {
    if (needsPlan) router.replace(PLAN_PICKER_PATH)
    else if (away) {
      router.replace(
        locked ? CHOOSE_PLAN_PATH : welcomeHref(window.location.pathname + window.location.search),
      )
    }
  }, [away, locked, needsPlan, router])

  return needsPlan || away || waiting ? null : children
}
