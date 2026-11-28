'use client'
import { Button } from '@helvetly/ui/components/button'
import { Loader } from '@helvetly/ui/components/loader'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft } from 'lucide-react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'

import { PlanScreen, useCheckoutCanceled } from '@/components/shell/plan-gate'
import { api, errorMessage, type Session } from '@/lib/api'
import {
  isPaid,
  people,
  PLAN_PICKER_PATH,
  trialDaysLeft,
  useBilling,
  usePublicOffer,
  type Billing,
} from '@/lib/billing'
import { translate } from '@/lib/i18n'
import { queryKeys, useSession } from '@/lib/queries'

import { PlanCards } from './plan-cards'
import { toastError } from './upgrade-prompt'

/**
 * The full-screen plan picker for the first plan choice and changes from Plan & billing.
 */
export function ChangePlan() {
  const router = useRouter()
  const queryClient = useQueryClient()
  const firstChoice = useSession().data?.plan_choice_required === true
  const chooseFree = useMutation({
    mutationFn: api.chooseFreePlan,
    onSuccess: () => {
      queryClient.setQueryData<Session>(
        queryKeys.session,
        (session) => session && { ...session, plan_choice_required: false },
      )
      router.replace('/')
    },
    onError: toastError,
  })
  useCheckoutCanceled(PLAN_PICKER_PATH)
  const billing = useBilling()
  const offer = usePublicOffer()
  const data = billing.data
  const error = billing.error ?? offer.error
  return (
    <PlanScreen
      action={
        !firstChoice && (
          <Button asChild variant="ghost" size="sm" className="gap-1.5 text-muted-foreground">
            <Link href="/settings/billing">
              <ArrowLeft className="size-3.5" aria-hidden />
              {translate('backToBilling')}
            </Link>
          </Button>
        )
      }
    >
      <div className="grid max-w-2xl justify-items-center gap-4 text-center">
        <h1 className="text-display font-semibold tracking-[-0.035em] text-balance">
          {data && isPaid(data.plan) ? translate('changeYourPlan') : translate('chooseAPlan')}
        </h1>
        <p className="max-w-xl text-title-sm text-pretty text-muted-foreground">
          {translate('eachPlanIncludesSomePeople')}
          {data && data.seats > 0
            ? translate('inThisWorkspaceNow', { value1: people(data.seats) })
            : ''}
          {translate('addPeopleOrMoveUpWhenYouGrowThe')}
        </p>
        {!firstChoice && data && <CurrentPlanPill billing={data} />}
      </div>
      <div className="mt-12 w-full max-w-[1080px]">
        {error ? (
          <p role="alert" className="text-center text-sm text-muted-foreground">
            {translate('plansCouldnTBeLoaded')}
            {errorMessage(error)}
          </p>
        ) : !data || !offer.data ? (
          <Loader label={translate('loadingPlans')} className="min-h-96" />
        ) : (
          <PlanCards
            billing={data}
            offer={offer.data}
            freeChoice={
              firstChoice
                ? {
                    onChoose: data.can_manage ? () => chooseFree.mutate() : undefined,
                    pending: chooseFree.isPending,
                  }
                : undefined
            }
          />
        )}
      </div>
    </PlanScreen>
  )
}

/** Where the workspace stands, in the hero's words: the plan, its status and the trial's days left. */
function CurrentPlanPill({ billing }: { billing: Billing }) {
  // Free is not among the plans sold.
  const name =
    billing.plan === 'free'
      ? translate('planFree')
      : billing.plans.find((entry) => entry.id === billing.plan)?.name
  if (!name) return null
  const trial = billing.status === 'trialing' && billing.trial_end
  const left = trial ? trialDaysLeft(billing.trial_end ?? '') : 0
  return (
    <p
      data-slot="current-plan-pill"
      className="inline-flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-full bg-card px-3.5 py-1.5 text-body-sm shadow-elevation-1"
    >
      <span className="size-2 rounded-full bg-brand-solid" aria-hidden />
      <span>
        {translate('youReOn')}
        <span className="font-medium">{name}</span>
      </span>
      {trial && (
        <>
          <span aria-hidden className="text-muted-foreground">
            ·
          </span>
          <span className="text-muted-foreground tabular-nums">
            {left === 0
              ? translate('trialEndsToday')
              : translate('leftInTheTrial', { left: left, value2: left === 1 ? 'day' : 'days' })}
          </span>
        </>
      )}
    </p>
  )
}
