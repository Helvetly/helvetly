'use client'
import { Button } from '@helvetly/ui/components/button'
import { Loader } from '@helvetly/ui/components/loader'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@helvetly/ui/components/sheet'
import { cn } from '@helvetly/ui/lib/utils'
import { useState } from 'react'

import { toastError } from '@/components/billing/upgrade-prompt'
import type { AIPool } from '@/lib/ai'
import { errorMessage } from '@/lib/api'
import {
  formatPrice,
  formatTokens,
  taxNote,
  useBilling,
  useBuyAITokens,
  type AIPackOffer,
} from '@/lib/billing'
import { translate } from '@/lib/i18n'

import { closeBuyAITokens, useOpenBuyAITokens } from './ai-tokens-store'

export const POOL_NAME: Record<AIPool, () => string> = {
  heidi: () => translate('aiPoolHeidi'),
  automation: () => translate('aiPoolAutomation'),
}

export const POOL_NOTE: Record<AIPool, () => string> = {
  heidi: () => translate('aiPoolHeidiNote'),
  automation: () => translate('aiPoolAutomationNote'),
}

/** The one purchase drawer of the app, open while a pool is chosen (openBuyAITokens). */
export function BuyAITokensDrawer() {
  const pool = useOpenBuyAITokens()
  // The billing query runs only while the drawer is open: Providers also wrap the sign-in pages.
  return pool ? <BuyAITokens pool={pool} onClose={closeBuyAITokens} /> : null
}

/** Pick one pack of the pool (the middle one first) and pay for it in Stripe's Checkout. */
export function BuyAITokens({ pool, onClose }: { pool: AIPool; onClose: () => void }) {
  const billing = useBilling()
  const buy = useBuyAITokens()
  const info = billing.data?.ai_pools.find((entry) => entry.pool === pool)
  const packs = info?.packs ?? []
  const [chosen, setChosen] = useState<string | null>(null)
  const selected = chosen ?? packs[1]?.id ?? packs[0]?.id ?? null
  const pay = () => {
    if (!selected) return
    buy.mutate(
      { pool, pack: selected },
      { onSuccess: ({ url }) => window.location.assign(url), onError: toastError },
    )
  }
  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full overflow-y-auto sm:max-w-md">
        <SheetHeader>
          <SheetTitle>{translate('buyAITokensFor', { pool: POOL_NAME[pool]() })}</SheetTitle>
          <SheetDescription>{POOL_NOTE[pool]()}</SheetDescription>
        </SheetHeader>
        <div className="grid gap-4 px-4">
          {billing.error ? (
            <p role="alert" className="text-body-sm text-muted-foreground">
              {errorMessage(billing.error)}
            </p>
          ) : !billing.data ? (
            <Loader label={translate('loadingBilling')} className="min-h-48" />
          ) : packs.length === 0 || !info?.can_buy ? (
            <p className="text-body-sm text-pretty text-muted-foreground">
              {translate('noAIPacksOnSale')}
            </p>
          ) : (
            <>
              <fieldset className="grid gap-2">
                <legend className="mb-2 text-body-sm font-medium">
                  {translate('chooseAPack')}
                </legend>
                {packs.map((pack) => (
                  <PackOption
                    key={pack.id}
                    pack={pack}
                    checked={pack.id === selected}
                    onChange={() => setChosen(pack.id)}
                  />
                ))}
              </fieldset>
              <p className="text-caption text-pretty text-muted-foreground">
                {translate('aiPackValidity')} {taxNote(packs[0]?.currency ?? 'chf')}
              </p>
            </>
          )}
        </div>
        <SheetFooter>
          <Button disabled={!selected || !info?.can_buy || buy.isPending} onClick={pay}>
            {translate('continueToPayment')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

/** One pack as a choice: its tokens, its price and the price per million tokens. */
function PackOption({
  pack,
  checked,
  onChange,
}: {
  pack: AIPackOffer
  checked: boolean
  onChange: () => void
}) {
  const perMillion = Math.round((pack.amount * 1_000_000) / pack.tokens)
  return (
    <label
      className={cn(
        'flex cursor-pointer items-center gap-3 rounded-lg border p-3 transition-colors hover:bg-muted/40',
        'has-focus-visible:ring-2 has-focus-visible:ring-ring/50',
        checked && 'border-brand-solid/40 bg-brand-surface/40',
      )}
    >
      <input
        type="radio"
        name="ai-pack"
        value={pack.id}
        checked={checked}
        onChange={onChange}
        className="size-4 shrink-0 accent-brand-solid"
      />
      <span className="grid min-w-0 flex-1">
        <span className="text-body font-medium">
          {translate('aiPackTokens', { tokens: formatTokens(pack.tokens) })}
        </span>
        <span className="text-caption text-muted-foreground tabular-nums">
          {translate('aiPackPerMillion', {
            price: formatPrice({ amount: perMillion, currency: pack.currency }),
          })}
        </span>
      </span>
      <span className="text-body font-semibold tabular-nums">
        {formatPrice({ amount: pack.amount, currency: pack.currency })}
      </span>
    </label>
  )
}
