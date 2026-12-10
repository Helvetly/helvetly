import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import { setupServer } from 'msw/node'
import { createElement, type ReactNode } from 'react'

import { handlers } from '@/mocks/handlers'

import { emailLanguage, useInvoiceEmailDraft, useQuoteEmailDraft } from './email-texts'

const server = setupServer(...handlers)
beforeAll(() => server.listen({ onUnhandledFrame: 'error' }))
afterAll(() => server.close())

const setup = () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const wrapper = ({ children }: { children: ReactNode }) =>
    createElement(QueryClientProvider, { client }, children)
  return { client, wrapper }
}

test('an email language is the given one when it is ours, else the fallback', () => {
  expect(emailLanguage('fr')).toBe('fr')
  expect(emailLanguage('pl', 'de')).toBe('de')
  expect(emailLanguage(null)).toBe('en')
})

test('invoice and quote drafts come from their documents', async () => {
  const { wrapper } = setup()
  const invoice = renderHook(() => useInvoiceEmailDraft('inv_1'), { wrapper })
  await waitFor(() => expect(invoice.result.current.data).toBeDefined())
  expect(invoice.result.current.data?.subject).toBe('Invoice 2026-001 from Muster GmbH')
  expect(invoice.result.current.data?.to).toEqual(['billing@acme.ch'])
  const quote = renderHook(() => useQuoteEmailDraft('missing'), { wrapper })
  await waitFor(() => expect(quote.result.current.isError).toBe(true))
})
