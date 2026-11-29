'use client'
import { useLanguage } from '@helvetly/ui/components/language-provider'
import { createContext, type ReactNode, use } from 'react'

import { useWebTranslate } from '@/components/web-messages'
import { type Currency, useCurrency } from '@/lib/currency'
import { type Offer, useOffer } from '@/lib/offer'

const OfferContext = createContext<Offer | null>(null)

/** Asks the API for the offer once for everything inside that shows prices. */
export function OfferProvider({ children }: { children: ReactNode }) {
  const offer = useOffer() // memoised: changes only with the status
  return <OfferContext value={offer}>{children}</OfferContext>
}

const CurrencyContext = createContext<Currency>('chf')

/** Detect the visitor's currency once for the cards and both layouts of the comparison table. */
export function PricingProvider({ children }: { children: ReactNode }) {
  const currency = useCurrency()
  return (
    <CurrencyContext value={currency}>
      <OfferProvider>{children}</OfferProvider>
    </CurrencyContext>
  )
}

export function usePricingCurrency(): Currency {
  return use(CurrencyContext)
}

export function useOfferStatus(): Offer {
  const offer = use(OfferContext)
  if (!offer) throw new Error('useOfferStatus needs an OfferProvider around it')
  return offer
}

/** A price from plans.ts, shown while the API has not refused it, as on the pricing page. */
export function OfferPrice({ children }: { children: ReactNode }) {
  const translate = useWebTranslate(useLanguage())
  return useOfferStatus().status === 'unavailable' ? translate('priceUnavailable') : children
}
