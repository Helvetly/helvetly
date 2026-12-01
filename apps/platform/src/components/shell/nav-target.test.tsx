import { act, renderHook } from '@testing-library/react'

import { useNavTarget } from './app-sidebar'

let pathname = '/settings/scheduling'
vi.mock('next/navigation', () => ({
  useRouter: () => ({ prefetch: vi.fn<(href: string) => void>() }),
  usePathname: () => pathname,
}))
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({}) }))

describe('useNavTarget', () => {
  it('lights a clicked item at once, then forgets the click once the route changes', () => {
    const { result, rerender } = renderHook(() => useNavTarget())
    act(() => result.current.linkProps('/scheduling').onClick())
    expect(result.current.current).toBe('/scheduling')

    pathname = '/scheduling'
    rerender()
    expect(result.current.current).toBe('/scheduling')

    // Back on the page the click was made on: its own path, not the old click.
    pathname = '/settings/scheduling'
    rerender()
    expect(result.current.current).toBe('/settings/scheduling')
  })
})
