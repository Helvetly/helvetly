import { act, renderHook } from '@testing-library/react'

import { useSelectedRows } from './use-selected-rows'

test('keeps off-page selections and uses refreshed status for visible rows', () => {
  const first = { id: 'one', status: 'draft' }
  const second = { id: 'two', status: 'draft' }
  const { result, rerender } = renderHook(useSelectedRows<typeof first>, { initialProps: [first] })
  act(() => result.current.toggleRow(first.id))
  rerender([second])
  act(() => result.current.setSelected(new Set([first.id, second.id])))
  expect(result.current.selectedRows).toEqual([first, second])
  const issued = { ...first, status: 'issued' }
  rerender([issued])
  expect(result.current.selectedRows).toEqual([issued, second])
  rerender([second])
  expect(result.current.selectedRows).toEqual([issued, second])
  act(() => result.current.toggleRow(first.id))
  expect(result.current.selectedRows).toEqual([second])
  act(() => result.current.setSelected(new Set()))
  expect(result.current.selected.size).toBe(0)
})
