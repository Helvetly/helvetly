import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, it, vi } from 'vitest'

import { EmptyImportActions } from './page-drop'

const offerUpgrade = vi.hoisted(() => vi.fn<() => void>())
vi.mock('@/components/billing/feature-lock', () => ({
  offerUpgrade,
  useFeatureLock: () => ({ feature: 'ai_import', plan: 'pro' }),
}))
vi.mock('@/lib/ai', () => ({ useAI: () => ({ available: true }) }))

it('opens the import on a plan without AI import, with no plan chip beside it', async () => {
  const onImport = vi.fn<() => void>()
  render(
    <EmptyImportActions importLabel="Import" hint="or drop files" onImport={onImport}>
      <button type="button">Add your first client</button>
    </EmptyImportActions>,
  )
  expect(screen.queryByText('Pro')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Import' }))
  expect(onImport).toHaveBeenCalledOnce()
  expect(offerUpgrade).not.toHaveBeenCalled()
})
