import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { describe, expect, it, vi } from 'vitest'

import { ClientEngagements } from './client-engagements'

const list = vi.hoisted(() => vi.fn<(query: unknown) => Promise<unknown>>())
const form = vi.hoisted(() => vi.fn<(props: unknown) => void>())
const can = vi.hoisted(() => vi.fn<(need: string) => boolean>(() => true))
vi.mock('@/lib/permissions', () => ({ useCan: can }))
vi.mock('@/lib/engagements', () => ({
  ALL_STATUSES: 'scheduled,active,ended,cancelled,done',
  clientEngagementOrder: () => 0,
  listEngagements: list,
  periodLabel: () => 'Nov 2026',
}))
vi.mock('@/components/engagements/engagement-bits', () => ({
  EngagementStatusBadge: ({ status }: { status: string }) => <b>{status}</b>,
  ProgressBar: () => <i>bar</i>,
}))
vi.mock('@/components/engagements/engagement-detail', () => ({ EngagementDetail: () => null }))
vi.mock('@/components/engagements/engagement-form', () => ({
  EngagementForm: (p: { open: boolean; clientId?: string }) => {
    form(p)
    return null
  },
}))

describe('ClientEngagements', () => {
  it('lists the client engagements and prefills the client on New engagement', async () => {
    list.mockResolvedValue({
      data: [
        {
          id: 'eng_1',
          number: 4,
          status: 'scheduled',
          title: 'German lessons',
          unit: 'hour',
          current_period: null,
          next_period: { id: 'epr_1', starts_on: '2026-12-02' },
        },
      ],
      meta: {},
    })
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ClientEngagements clientId="cli_1" />
      </QueryClientProvider>,
    )
    expect(await screen.findByText('German lessons')).toBeTruthy()
    // A scheduled engagement shows its number, status, upcoming period and bar.
    expect(screen.getByText('#4')).toBeTruthy()
    expect(screen.getByText('scheduled')).toBeTruthy()
    expect(screen.getByText('bar')).toBeTruthy()
    expect(screen.getByText(/Starts Nov 2026/)).toBeTruthy()
    expect(list).toHaveBeenCalledWith(
      expect.objectContaining({
        client_id: 'cli_1',
        status: 'scheduled,active,ended,cancelled,done',
      }),
    )
    await userEvent.click(screen.getByRole('button', { name: /new engagement/i }))
    expect(form).toHaveBeenLastCalledWith(
      expect.objectContaining({ open: true, clientId: 'cli_1' }),
    )
  })

  it('offers New engagement only to members who can edit engagements', async () => {
    list.mockResolvedValue({ data: [], meta: {} })
    can.mockImplementation((need) => need !== 'write:engagements')
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ClientEngagements clientId="cli_1" />
      </QueryClientProvider>,
    )
    expect(await screen.findByText(/no running engagements/i)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /new engagement/i })).toBeNull()
    expect(can).toHaveBeenCalledWith('write:engagements')
  })
})
