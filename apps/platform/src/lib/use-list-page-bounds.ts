import type { UseQueryResult } from '@tanstack/react-query'
import { useEffect, useEffectEvent } from 'react'

import type { Page } from './clients'

type ListResult = Pick<
  UseQueryResult<Page<unknown>>,
  'data' | 'fetchStatus' | 'isPlaceholderData' | 'isSuccess'
>

/** Return an empty out-of-range page to the last page once its own request has settled. */
export function useListPageBounds(
  page: number,
  list: ListResult,
  changePage: (next: number) => void,
) {
  const change = useEffectEvent(changePage)
  const { data } = list
  const last =
    list.isSuccess &&
    list.fetchStatus === 'idle' &&
    !list.isPlaceholderData &&
    data?.meta.page === page &&
    data.data.length === 0
      ? Math.max(1, data.meta.total_pages)
      : page
  useEffect(() => {
    if (page > last) change(last)
  }, [page, last])
}
