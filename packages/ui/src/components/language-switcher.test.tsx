import { locales } from '@helvetly/i18n'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useRef, useState } from 'react'

import { DropdownMenu, DropdownMenuContent } from './dropdown-menu'
import { Flag } from './flag'
import { languageFlags } from './language-select'
import {
  LanguageDialog,
  LanguageDialogButton,
  LanguageMenuItem,
  LanguageSwitcher,
} from './language-switcher'

test('shows language flags independently of Swiss regional formatting', async () => {
  const user = userEvent.setup()
  render(<LanguageSwitcher />)

  await user.click(screen.getByRole('button', { name: 'Change language' }))

  for (const [name, color] of [
    ['Deutsch', 'fill-flag-german-gold'],
    ['English', 'fill-flag-uk-blue'],
    ['Français', 'fill-flag-french-blue'],
    ['Italiano', 'fill-flag-italian-green'],
  ]) {
    const flag = screen.getByRole('menuitem', { name }).querySelector('svg')
    expect(flag).toHaveAttribute('aria-hidden', 'true')
    expect(flag?.querySelector(`.${color}`)).not.toBeNull()
    expect(flag?.querySelector('.fill-flag-swiss-red')).toBeNull()
  }
})

test('opens the alternate page on the current host and keeps the query and anchor', async () => {
  const user = userEvent.setup()
  const assign = vi.fn<Location['assign']>()
  const alternate = document.createElement('link')
  alternate.rel = 'alternate'
  alternate.hreflang = 'it'
  alternate.href = 'https://www.helvetly.com/it/guide/software-gestionale-per-piccole-imprese'
  document.head.append(alternate)
  vi.stubGlobal('location', {
    ...window.location,
    pathname: '/de/ratgeber/backoffice-software-fuer-kleinunternehmen',
    search: '?ref=mail',
    hash: '#intro',
    assign,
  })
  try {
    render(<LanguageSwitcher />)
    await user.click(screen.getByRole('button', { name: 'Change language' }))
    await user.click(screen.getByRole('menuitem', { name: 'Italiano' }))
    expect(assign).toHaveBeenCalledWith(
      '/it/guide/software-gestionale-per-piccole-imprese?ref=mail#intro',
    )
  } finally {
    alternate.remove()
    vi.unstubAllGlobals()
  }
})

test('keeps the Swiss country flag for the origin badge', () => {
  const { container } = render(<Flag region="CH" />)

  expect(container.querySelector('svg')).toHaveAttribute('viewBox', '0 0 32 32')
  expect(container.querySelector('.fill-flag-swiss-red')).not.toBeNull()
  expect(container.querySelector('path')).toHaveClass('fill-white')
})

test.each(Object.keys(locales))('language %s has a flag', (code) => {
  const { container } = render(<Flag region={languageFlags[code] ?? ''} />)

  expect(container.querySelector('svg')).not.toBeNull()
})

test('omits unsupported country flags', () => {
  const { container } = render(<Flag region="unknown" />)

  expect(container).toBeEmptyDOMElement()
})

test('the footer language button opens a dialog with every language, the current one marked', async () => {
  const user = userEvent.setup()
  render(<LanguageDialogButton />)

  await user.click(screen.getByRole('button', { name: /^Change language.*English/ }))

  const dialog = screen.getByRole('dialog', { name: 'Change language' })
  for (const name of ['Deutsch', 'English', 'Français', 'Italiano'])
    expect(within(dialog).getByRole('button', { name })).toBeInTheDocument()
  expect(within(dialog).getByRole('button', { name: 'English' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
})

/** An account menu with the language row, the dialog outside it, as in the portal. */
function Menu() {
  const [open, setOpen] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <>
      <DropdownMenu defaultOpen>
        <DropdownMenuContent>
          <LanguageMenuItem onSelect={() => setOpen(true)} />
        </DropdownMenuContent>
      </DropdownMenu>
      <button type="button" ref={trigger}>
        Account
      </button>
      <LanguageDialog open={open} onOpenChange={setOpen} returnFocus={trigger} />
    </>
  )
}

test('the account-menu language row shows the current language and opens the language dialog', async () => {
  const user = userEvent.setup()
  render(<Menu />)

  const row = screen.getByRole('menuitem', { name: /^Language/ })
  expect(row).toHaveTextContent('English')
  await user.click(row)
  const dialog = await screen.findByRole('dialog', { name: 'Change language' })
  expect(within(dialog).getByRole('button', { name: 'English' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  expect(screen.queryByRole('menu')).toBeNull()
  await user.keyboard('{Escape}')
  expect(screen.getByRole('button', { name: 'Account' })).toHaveFocus()
})

test('the dialog saves the choice first and switches even when saving fails', async () => {
  const user = userEvent.setup()
  const assign = vi.fn<Location['assign']>()
  vi.stubGlobal('location', { ...window.location, assign })
  try {
    for (const outcome of ['saved', 'failed']) {
      const onChoose = vi.fn<(language: string) => Promise<unknown>>(() =>
        outcome === 'saved' ? Promise.resolve() : Promise.reject(new Error('offline')),
      )
      const trigger = { current: null }
      const { unmount } = render(
        <LanguageDialog open onOpenChange={() => {}} returnFocus={trigger} onChoose={onChoose} />,
      )
      await user.click(screen.getByRole('button', { name: 'Italiano' }))
      expect(onChoose).toHaveBeenCalledWith('it')
      await vi.waitFor(() => expect(assign).toHaveBeenCalledTimes(outcome === 'saved' ? 1 : 2))
      unmount()
    }
  } finally {
    vi.unstubAllGlobals()
  }
})
