import { SidebarProvider, useSidebar } from '@helvetly/ui/components/sidebar'
import { TooltipProvider } from '@helvetly/ui/components/tooltip'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test, vi } from 'vitest'

import type { HeidiAction } from '@/lib/heidi'

import { Message } from './message'

const push = vi.hoisted(() => vi.fn<(href: string) => void>())
const switchLanguage = vi.hoisted(() => vi.fn<(language: string) => void>())
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }), usePathname: () => '/' }))
vi.mock('@helvetly/ui/components/language-switcher', () => ({ switchLanguage }))
const setTheme = vi.hoisted(() => vi.fn<(theme: string) => void>())
vi.mock('next-themes', () => ({ useTheme: () => ({ setTheme }) }))

function SidebarState() {
  return <output aria-label="sidebar">{useSidebar().state}</output>
}

function answer(actions: HeidiAction[]) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <SidebarProvider>
        <TooltipProvider>
          <SidebarState />
          <ul>
            <Message
              message={{
                id: 'm1',
                role: 'assistant',
                text: 'Done.',
                attachments: [],
                actions,
                state: 'done',
              }}
              busy={false}
              highlighted={false}
              onRetry={() => {}}
              onSubmitForm={() => {}}
              onQuote={() => {}}
            />
          </ul>
        </TooltipProvider>
      </SidebarProvider>
    </QueryClientProvider>,
  )
}

test('the language button runs the language menu’s own switch', async () => {
  answer([{ id: 'set_language', label: 'Deutsch', value: 'de' }])
  await userEvent.click(screen.getByRole('button', { name: 'Deutsch' }))
  expect(switchLanguage).toHaveBeenCalledWith('de')
})

test('open_page goes to the page with its filters', async () => {
  answer([{ id: 'open_page', label: 'Rechnungen · Überfällig', href: '/invoices?status=overdue' }])
  await userEvent.click(screen.getByRole('button', { name: 'Rechnungen · Überfällig' }))
  expect(push).toHaveBeenCalledWith('/invoices?status=overdue')
})

test('the theme and sidebar buttons change them at once', async () => {
  answer([
    { id: 'set_theme', label: 'Dunkel', value: 'dark' },
    { id: 'toggle_sidebar', label: 'Seitenleiste ausblenden' },
  ])
  await userEvent.click(screen.getByRole('button', { name: 'Dunkel' }))
  expect(setTheme).toHaveBeenCalledWith('dark')
  expect(screen.getByRole('status', { name: 'sidebar' })).toHaveTextContent('expanded')
  await userEvent.click(screen.getByRole('button', { name: 'Seitenleiste ausblenden' }))
  expect(screen.getByRole('status', { name: 'sidebar' })).toHaveTextContent('collapsed')
})
