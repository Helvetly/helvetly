'use client'
import { Button } from '@helvetly/ui/components/button'
import { HelpTip } from '@helvetly/ui/components/form-field'
import { Meter } from '@helvetly/ui/components/meter'
import { formatDate } from '@helvetly/ui/lib/format'
import { cn } from '@helvetly/ui/lib/utils'
import { Sparkles } from 'lucide-react'

import { SettingsSection } from '@/components/settings/layout'
import { type AIPoolUsage, type Billing, formatTokens, meterState } from '@/lib/billing'
import { translate } from '@/lib/i18n'

import { openBuyAITokens } from './ai-tokens-store'
import { POOL_NAME, POOL_NOTE } from './buy-ai-tokens'

/** A pool shows on a plan with its tokens, or while packs bought earlier still hold some. */
const shown = (pool: AIPoolUsage) =>
  pool.allowance !== null && (pool.allowance > 0 || pool.from_packs + pool.pack_balance > 0)

/**
 * The month's AI tokens of Heidi and of AI automation, each with its packs and, for owners and admins on Pro and
 * Business, the way to buy more for that pool. Nothing on plans without AI tokens (their upgrade offers stay where
 * they are).
 */
export function AITokenPacks({ billing }: { billing: Billing }) {
  const pools = billing.ai_pools.filter(shown)
  if (pools.length === 0) return null
  return (
    <SettingsSection
      id="ai-tokens"
      icon={Sparkles}
      title={translate('aiTokens')}
      description={
        <span className="inline-flex items-center gap-1.5">
          {translate('aiTokensPerPool')}
          <HelpTip label={translate('aiTokens')}>{translate('aiTokenPacksHelp')}</HelpTip>
        </span>
      }
    >
      <ul className="grid gap-5">
        {pools.map((pool) => (
          <PoolUsage key={pool.pool} pool={pool} />
        ))}
      </ul>
    </SettingsSection>
  )
}

const NOTE = {
  near: { text: translate('almostUsedUp'), className: 'text-warning' },
  full: { text: translate('usedUp'), className: 'text-destructive' },
  off: { text: translate('notIncluded'), className: 'text-muted-foreground' },
}

/** "1.2M of 6M used this month" over the shared meter, where the tokens come from, and "Buy tokens". */
function PoolUsage({ pool }: { pool: AIPoolUsage }) {
  const plan = pool.allowance ?? 0
  const packs = pool.from_packs + pool.pack_balance
  const max = plan + packs
  const state = meterState({ limit: pool.pool, used: pool.used, max })
  const note = state === 'ok' ? null : NOTE[state]
  const name = POOL_NAME[pool.pool]()
  return (
    <li className="grid gap-2" data-slot="ai-pool" data-pool={pool.pool} data-state={state}>
      <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
        <div className="grid min-w-0 gap-0.5">
          <p className="text-body font-medium">{name}</p>
          <p className="text-caption text-pretty text-muted-foreground">{POOL_NOTE[pool.pool]()}</p>
        </div>
        {pool.can_buy && pool.packs.length > 0 && (
          <Button
            size="sm"
            variant="outline"
            aria-label={translate('buyTokensFor', { pool: name })}
            onClick={() => openBuyAITokens(pool.pool)}
          >
            {translate('buyTokens')}
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <p className="flex flex-wrap items-baseline gap-x-1.5 tabular-nums">
          <span className="text-title-sm font-semibold tracking-[-0.01em]">
            {formatTokens(pool.used)}
          </span>
          <span className="text-body-sm text-muted-foreground">
            {translate('ofTokensUsedThisMonth', { max: formatTokens(max) })}
          </span>
        </p>
        {note && (
          <span className={cn('text-caption font-medium', note.className)}>{note.text}</span>
        )}
      </div>
      <Meter
        label={translate('aiTokensOfUsed', {
          used: formatTokens(pool.used),
          max: formatTokens(max),
        })}
        value={pool.used}
        max={max}
      />
      <p className="text-caption text-pretty text-muted-foreground tabular-nums">
        {translate('tokensFromThePlan', { tokens: formatTokens(plan) })}
        {pool.from_packs > 0 &&
          ` · ${translate('tokensFromPacksThisMonth', { tokens: formatTokens(pool.from_packs) })}`}
        {pool.pack_balance > 0 &&
          pool.pack_expires_at &&
          ` · ${translate('tokensLeftInPacks', {
            tokens: formatTokens(pool.pack_balance),
            date: formatDate(pool.pack_expires_at),
          })}`}
      </p>
    </li>
  )
}
