'use client'
import { Badge, type Tone } from '@helvetly/ui/components/badge'
import { Button } from '@helvetly/ui/components/button'
import { Callout } from '@helvetly/ui/components/callout'
import { ConfirmDialog } from '@helvetly/ui/components/confirm-dialog'
import { Loader } from '@helvetly/ui/components/loader'
import { ExternalLink, ReceiptText, Unlink } from 'lucide-react'
import { lazy, Suspense, useState } from 'react'
import { toast } from 'sonner'

import { toastError } from '@/components/billing/upgrade-prompt'
import { translate } from '@/lib/i18n'
import { useSession } from '@/lib/queries'
import {
  useConnectStripe,
  useDisconnectStripe,
  useSalesTaxStatus,
  type SalesTaxConnection,
} from '@/lib/sales-tax'

import { HelpTip } from './help-tip'
import { SettingsSection } from './layout'
import { isManager } from './settings-tabs'

// Stripe's script loads only for a connected workspace whose server has a publishable key.
const EmbeddedTaxSettings = lazy(() => import('./sales-tax-embedded'))

const STATES: Record<SalesTaxConnection, { tone: Tone; label: string }> = {
  not_connected: { tone: 'neutral', label: translate('salesTaxNotConnected') },
  onboarding: { tone: 'amber', label: translate('salesTaxOnboarding') },
  connected: { tone: 'green', label: translate('salesTaxConnected') },
}

/** Settings → Company for a US seller: the Stripe account whose Stripe Tax computes the invoices' sales tax. */
export function SalesTaxSection() {
  const canEdit = isManager(useSession().data?.role) // connecting is owners' and admins'
  return (
    <SettingsSection
      id="sales-tax"
      data-section="sales-tax"
      icon={ReceiptText}
      title={
        <span className="inline-flex items-center gap-1.5">
          {translate('salesTax')}
          <HelpTip label={translate('salesTaxHelpLabel')}>{translate('salesTaxHelp')}</HelpTip>
        </span>
      }
      description={translate('salesTaxDescription')}
    >
      <SalesTaxCard canEdit={canEdit} />
    </SettingsSection>
  )
}

export function SalesTaxCard({ canEdit }: { canEdit: boolean }) {
  const status = useSalesTaxStatus()
  const connect = useConnectStripe()
  const disconnect = useDisconnectStripe()
  const [confirming, setConfirming] = useState(false)

  if (status.isPending) return <Loader className="min-h-24" />
  if (status.error || !status.data)
    return (
      <Callout tone="danger" title={translate('salesTaxCouldNotLoad')}>
        {status.error?.message}
      </Callout>
    )
  const data = status.data
  if (!data.available)
    return <p className="text-body-sm text-muted-foreground">{translate('salesTaxUnavailable')}</p>

  const state = STATES[data.status]
  const openStripe = () =>
    connect.mutate(undefined, {
      onSuccess: (url) => window.location.assign(url),
      onError: toastError,
    })

  return (
    <div className="grid max-w-[var(--settings-form,44rem)] gap-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="text-body font-medium">Stripe</span>
        <Badge tone={state.tone}>{state.label}</Badge>
        {data.account_id && (
          <span className="font-code text-body-sm text-muted-foreground">{data.account_id}</span>
        )}
        {canEdit && data.status !== 'not_connected' && (
          <span className="ml-auto flex gap-2">
            {data.status === 'onboarding' && (
              <Button size="sm" disabled={connect.isPending} onClick={openStripe}>
                <ExternalLink />
                {translate('salesTaxContinueOnboarding')}
              </Button>
            )}
            <Button size="sm" variant="destructive-ghost" onClick={() => setConfirming(true)}>
              <Unlink />
              {translate('salesTaxDisconnect')}
            </Button>
          </span>
        )}
      </div>

      {data.status === 'not_connected' && (
        <div className="grid justify-items-start gap-3">
          <p className="text-body-sm text-muted-foreground">{translate('salesTaxConnectText')}</p>
          <Button size="sm" disabled={!canEdit || connect.isPending} onClick={openStripe}>
            <ExternalLink />
            {translate('salesTaxConnect')}
          </Button>
        </div>
      )}
      {data.status === 'onboarding' && (
        <p className="text-body-sm text-muted-foreground">{translate('salesTaxOnboardingText')}</p>
      )}
      {data.status === 'connected' && !data.tax_active && (
        <Callout tone="warning" title={translate('salesTaxHeadOfficeTitle')}>
          {translate('salesTaxHeadOfficeText')}
        </Callout>
      )}
      {data.status === 'connected' &&
        (data.publishable_key && canEdit ? (
          <Suspense fallback={<Loader className="min-h-24" />}>
            <EmbeddedTaxSettings publishableKey={data.publishable_key} />
          </Suspense>
        ) : (
          <a
            href="https://dashboard.stripe.com/settings/tax"
            target="_blank"
            rel="noreferrer"
            className="inline-flex w-fit items-center gap-1.5 text-body-sm underline underline-offset-4"
          >
            {translate('salesTaxManageInStripe')}
            <ExternalLink className="size-3.5" />
          </a>
        ))}

      {confirming && (
        <ConfirmDialog
          tone="destructive"
          title={translate('salesTaxDisconnectTitle')}
          body={translate('salesTaxDisconnectBody')}
          confirmLabel={translate('salesTaxDisconnect')}
          onDecide={(approved) => {
            setConfirming(false)
            if (approved)
              disconnect.mutate(undefined, {
                onSuccess: () => toast.success(translate('salesTaxDisconnected')),
                onError: toastError,
              })
          }}
        />
      )}
    </div>
  )
}
