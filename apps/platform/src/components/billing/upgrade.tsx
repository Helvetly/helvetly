'use client'

import { Button } from '@helvetly/ui/components/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@helvetly/ui/components/dialog'
import { PlanBadge } from '@helvetly/ui/components/plan-badge'
import { Tooltip, TooltipContent, TooltipTrigger } from '@helvetly/ui/components/tooltip'
import { cn } from '@helvetly/ui/lib/utils'
import { Sparkles } from 'lucide-react'
import Link from 'next/link'
import type { ReactNode } from 'react'

import {
  isPaid,
  lockedFeature,
  useBilling,
  type Billing,
  type FeatureKey,
  type Plan,
} from '@/lib/billing'
import { translate } from '@/lib/i18n'

import { usePlanCheckout } from './plan-cards'
import { closeUpgrade, openUpgrade, useOpenUpgrade } from './upgrade-store'
import { UPGRADES } from './upgrades'

export const PLANS_HREF = '/settings/billing/plans'

/** The plan picker with the plan that has the feature recommended. */
export const plansHref = (plan?: Plan | null) =>
  plan ? `${PLANS_HREF}?plan=${plan.id}` : PLANS_HREF

/** The trial's plan when the workspace may start it and it includes `feature`; else null. */
export function trialPlanFor(billing: Billing | undefined, feature?: FeatureKey): Plan | null {
  if (!billing?.can_manage || isPaid(billing.plan) || !billing.trial_available) return null
  if (billing.has_customer) return null
  const plan = billing.plans.find((entry) => entry.id === billing.trial_plan)
  return plan && (!feature || plan.features.includes(feature)) ? plan : null
}

/** "Start 14-day free trial": today's trial flow (Checkout of the trial's plan), from anywhere. */
export function TrialButton({ billing, plan }: { billing: Billing; plan: Plan }) {
  const { start, busy } = usePlanCheckout()
  return (
    <Button
      size="sm"
      disabled={busy}
      onClick={() => start({ plan: plan.id, interval: billing.interval || 'year' })}
    >
      <Sparkles aria-hidden />
      {translate('startDayFreeTrial', { trial_days: billing.trial_days })}
    </Button>
  )
}

/** The honest small print under a trial button. */
export function TrialNote({ className }: { className?: string }) {
  return (
    <p className={cn('text-caption text-pretty text-muted-foreground', className)}>
      {translate('upgradeCardRequired')} {translate('upgradeStaysOnFree')}
    </p>
  )
}

/**
 * A module the plan lacks, offered where it would be: what it gives, three benefits and the way to the plan that has
 * it (the trial when the workspace may start it). Nothing while the plan includes it.
 */
export function UpgradeCard({
  feature,
  preview,
  heading: Heading = 'h2',
  className,
}: {
  feature: FeatureKey
  preview?: ReactNode
  /** The title's level in its page's outline. */
  heading?: 'h2' | 'h3' | 'h4'
  className?: string
}) {
  const billing = useBilling().data
  const locked = lockedFeature(billing, feature)
  if (!billing || !locked) return null
  const { title, pitch, benefits } = UPGRADES[feature]
  // Whoever cannot change the plan is shown what it gives, without a way they cannot take.
  const canUpgrade = billing.can_manage !== false
  const trial = trialPlanFor(billing, feature)
  return (
    <section
      data-slot="upgrade-card"
      data-feature={feature}
      aria-label={title}
      className={cn(
        'grid w-full max-w-2xl gap-4 rounded-xl border border-brand-solid/20 bg-brand-surface/40 p-4 sm:p-5',
        className,
      )}
    >
      <div className="grid gap-1.5">
        {locked.plan && (
          <PlanBadge plan={locked.plan.id}>
            <Sparkles aria-hidden />
            {translate('includedInPlan', { plan: locked.plan.name })}
          </PlanBadge>
        )}
        <Heading className="text-title-sm font-semibold text-balance">{title}</Heading>
        <p className="text-body-sm text-pretty text-muted-foreground">{pitch}</p>
      </div>
      {preview}
      <ul className="grid gap-2">
        {benefits.map(({ icon: Icon, text }) => (
          <li key={text} className="flex items-start gap-2 text-body-sm">
            <span className="grid size-5 shrink-0 place-items-center rounded-md bg-background/70 text-brand ring-1 ring-brand-solid/15">
              <Icon aria-hidden className="size-3" />
            </span>
            {text}
          </li>
        ))}
      </ul>
      {canUpgrade && (
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {trial ? (
              <TrialButton billing={billing} plan={trial} />
            ) : (
              <Button asChild size="sm">
                <Link href={plansHref(locked.plan)} onClick={closeUpgrade}>
                  {locked.plan
                    ? translate('upgradeTo', { name: locked.plan.name })
                    : translate('upgrade')}
                </Link>
              </Button>
            )}
            <Link
              href={plansHref(locked.plan)}
              onClick={closeUpgrade}
              className="text-body-sm text-muted-foreground underline underline-offset-2 hover:text-foreground"
            >
              {translate('comparePlans')}
            </Link>
          </div>
          {trial && <TrialNote />}
        </div>
      )}
    </section>
  )
}

/** A whole page or tab the plan lacks: its upgrade card where the content would be. */
export function UpgradePage({ feature, className }: { feature: FeatureKey; className?: string }) {
  return (
    <div data-slot="upgrade-page" className={cn('p-3 md:p-5', className)}>
      <UpgradeCard feature={feature} />
    </div>
  )
}

/** The upgrade card in a modal over the current screen, opened by `openUpgrade` from any gated action. */
export function UpgradeDrawer() {
  const feature = useOpenUpgrade()
  if (!feature) return null
  const { title, pitch } = UPGRADES[feature]
  return (
    <Dialog open onOpenChange={(open) => !open && closeUpgrade()}>
      <DialogContent
        data-slot="upgrade-drawer"
        className="max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100vw-2rem))] max-w-none! overflow-y-auto rounded-2xl p-6"
      >
        <DialogTitle className="sr-only">{title}</DialogTitle>
        <DialogDescription className="sr-only">{pitch}</DialogDescription>
        <UpgradeCard feature={feature} className="max-w-none border-0 bg-transparent p-0 sm:p-0" />
      </DialogContent>
    </Dialog>
  )
}

/**
 * The plan beside an option inside a form that the plan lacks ("🔒 Pro"): it says why the option is off and, as a
 * button, opens the upgrade modal.
 */
export function PlanChip({
  feature,
  plan,
  className,
}: {
  feature: FeatureKey
  plan: Plan | null
  className?: string
}) {
  const tip = translate('planChipTip', { plan: plan?.name ?? translate('upgrade') })
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          data-slot="plan-chip"
          aria-label={tip}
          className={cn(
            'group/chip inline-flex shrink-0 cursor-pointer rounded-md focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            className,
          )}
          onClick={(event) => {
            // Inside a label or a row that toggles: the chip only opens the offer.
            event.preventDefault()
            event.stopPropagation()
            openUpgrade(feature)
          }}
        >
          <PlanBadge
            plan={plan?.id}
            locked
            className="transition-colors group-hover/chip:border-(color:--plan-ink)/40 group-hover/chip:underline group-hover/chip:underline-offset-2"
          >
            {plan?.name ?? translate('upgrade')}
          </PlanBadge>
        </button>
      </TooltipTrigger>
      <TooltipContent>{tip}</TooltipContent>
    </Tooltip>
  )
}
