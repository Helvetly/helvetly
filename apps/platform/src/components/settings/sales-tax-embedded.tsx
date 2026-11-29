'use client'
import { loadConnectAndInitialize } from '@stripe/connect-js'
import {
  ConnectComponentsProvider,
  ConnectTaxRegistrations,
  ConnectTaxSettings,
} from '@stripe/react-connect-js'
import { useState } from 'react'

import { translate } from '@/lib/i18n'
import { fetchSalesTaxSession } from '@/lib/sales-tax'

/** Stripe's embedded components: the head office and preset tax code, then the states the company is registered in. */
export default function EmbeddedTaxSettings({ publishableKey }: { publishableKey: string }) {
  const [connect] = useState(() =>
    loadConnectAndInitialize({
      publishableKey,
      fetchClientSecret: fetchSalesTaxSession,
      appearance: {
        variables: { fontFamily: 'Inter, system-ui, sans-serif', borderRadius: '8px' },
      },
    }),
  )
  return (
    <ConnectComponentsProvider connectInstance={connect}>
      <div className="grid gap-6">
        <section className="grid gap-2">
          <h3 className="text-body font-medium">{translate('salesTaxHeadOffice')}</h3>
          <ConnectTaxSettings />
        </section>
        <section className="grid gap-2">
          <h3 className="text-body font-medium">{translate('salesTaxRegistrations')}</h3>
          <ConnectTaxRegistrations />
        </section>
      </div>
    </ConnectComponentsProvider>
  )
}
