import { renderHook } from '@testing-library/react'

import { useListPageBounds } from './use-list-page-bounds'

test('only corrects a settled empty response for the requested page', () => {
  const change = vi.fn<(page: number) => void>()
  const meta = { page: 4, page_size: 25, total: 30, total_pages: 2 }
  const ready: Parameters<typeof useListPageBounds>[1] = {
    data: { data: [], meta },
    fetchStatus: 'idle',
    isPlaceholderData: false,
    isSuccess: true,
  }
  const { rerender } = renderHook(
    ({ page, result }: { page: number; result: typeof ready }) =>
      useListPageBounds(page, result, change),
    { initialProps: { page: 5, result: ready } },
  )
  rerender({ page: 4, result: { ...ready, isPlaceholderData: true } })
  rerender({ page: 4, result: { ...ready, fetchStatus: 'fetching' } })
  rerender({ page: 4, result: { ...ready, fetchStatus: 'paused' } })
  rerender({ page: 4, result: { ...ready, isSuccess: false } })
  rerender({ page: 4, result: { ...ready, data: { data: ['visible row'], meta } } })
  expect(change).not.toHaveBeenCalled()
  rerender({ page: 4, result: ready })
  expect(change).toHaveBeenCalledExactlyOnceWith(2)
})
