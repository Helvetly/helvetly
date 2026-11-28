import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  CHF_COUNTRIES,
  CHF_ZONES,
  currencyOf,
  EUR_COUNTRIES,
  EUR_ZONES,
  traceCountry,
  useCurrency,
} from './currency'

describe('currency', () => {
  const go = readFileSync(join(__dirname, '../../../api/internal/billing/currency.go'), 'utf8')
  const keys = (pattern: RegExp, cur: string) =>
    [...go.matchAll(pattern)]
      .filter((m) => m[2] === cur)
      .map((m) => m[1])
      .toSorted()

  it('lists the same countries and time zones as the API', () => {
    const zone = /"([A-Za-z_]+\/[A-Za-z_]+)": (\w+)/g
    const country = /"([A-Z]{2})": (\w+)/g
    expect(keys(zone, 'Currency')).toEqual(CHF_ZONES.toSorted())
    expect(keys(zone, 'EUR')).toEqual(EUR_ZONES.toSorted())
    expect(keys(country, 'Currency')).toEqual(CHF_COUNTRIES.toSorted())
    expect(keys(country, 'EUR')).toEqual(EUR_COUNTRIES.toSorted())
  })

  it.each([
    ['CH', '', 'chf'],
    ['LI', 'America/New_York', 'chf'],
    ['DE', 'Europe/Zurich', 'eur'],
    ['GB', 'Europe/Berlin', 'usd'],
    ['US', '', 'usd'],
    ['', 'Europe/Zurich', 'chf'],
    ['', 'Europe/Vaduz', 'chf'],
    ['', 'Europe/Berlin', 'eur'],
    ['', 'Atlantic/Canary', 'eur'],
    ['', 'America/Marigot', 'eur'],
    ['', 'Europe/London', 'usd'],
    ['', 'UTC', 'usd'],
  ])('country %j, zone %j pays in %s', (country, zone, currency) => {
    expect(currencyOf(country, zone)).toBe(currency)
  })

  it('reads the country from Cloudflare’s trace', () => {
    expect(traceCountry('fl=1\nh=helvetly.com\nloc=DE\ntls=TLSv1.3\n')).toBe('DE')
    expect(traceCountry('loc=XX\n')).toBe('')
    expect(traceCountry('loc=T1\n')).toBe('')
    expect(traceCountry('<html>404</html>')).toBe('')
    expect(traceCountry('')).toBe('')
  })
})

describe('visitor currency', () => {
  afterEach(() => {
    sessionStorage.clear()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('keeps the confirmed currency across pricing pages in this tab', async () => {
    const options = Intl.DateTimeFormat().resolvedOptions()
    vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      ...options,
      timeZone: 'America/Los_Angeles',
    })
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response('loc=FR'))
      .mockResolvedValue(new Response(null, { status: 503 }))
    vi.stubGlobal('fetch', fetch)

    const home = renderHook(useCurrency)
    await waitFor(() => expect(home.result.current).toBe('eur'))
    home.unmount()

    const pricing = renderHook(useCurrency)
    expect(pricing.result.current).toBe('eur')
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(sessionStorage.getItem('helvetly.pricing.currency')).toBe('eur')
  })

  it('retries on a later page if the country was unknown', async () => {
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response('loc=XX'))
      .mockResolvedValueOnce(new Response('loc=CH'))
    vi.stubGlobal('fetch', fetch)
    const home = renderHook(useCurrency)
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))
    home.unmount()
    renderHook(useCurrency)
    await waitFor(() => expect(sessionStorage.getItem('helvetly.pricing.currency')).toBe('chf'))
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('shows the confirmed currency when session storage is blocked', async () => {
    const blocked = vi.fn<() => never>(() => {
      throw new Error('SecurityError')
    })
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('loc=FR')))
    const page = renderHook(useCurrency)
    await waitFor(() => expect(page.result.current).toBe('eur'))
  })
})
