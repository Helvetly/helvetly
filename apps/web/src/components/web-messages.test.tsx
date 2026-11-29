import { LanguageProvider, useLanguage } from '@helvetly/ui/components/language-provider'
import { act, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useState } from 'react'
import { hydrateRoot, type Root } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

import { catalogs } from '@/lib/catalogs'

import { useWebTranslate, WebMessages } from './web-messages'

function SearchControl() {
  const translate = useWebTranslate(useLanguage())
  const [open, setOpen] = useState(false)
  return (
    <button type="button" onClick={() => setOpen(!open)}>
      {translate(open ? 'clearTheSearch' : 'search')}
    </button>
  )
}

it('hydrates the static language and updates interactive labels when the layout changes', async () => {
  // Distinct wording makes an accidental fallback to the bundled catalog observable.
  const french = { ...catalogs.fr, clearTheSearch: 'Effacer cette recherche' }
  const page = (lang: 'fr' | 'de') => (
    <LanguageProvider language={lang}>
      <WebMessages language={lang} messages={lang === 'fr' ? french : catalogs.de}>
        <SearchControl />
      </WebMessages>
    </LanguageProvider>
  )
  const container = document.createElement('div')
  document.body.append(container)
  container.innerHTML = renderToString(page('fr'))
  const recover = vi.fn<(error: unknown) => void>()
  let root: Root | undefined
  try {
    const button = within(container).getByRole('button', { name: french.search })
    await act(() => {
      root = hydrateRoot(container, page('fr'), { onRecoverableError: recover })
    })
    await userEvent.click(button)
    expect(button).toHaveTextContent(french.clearTheSearch)
    await act(() => root?.render(page('de')))
    expect(button).toHaveTextContent(catalogs.de.clearTheSearch)
    expect(recover).not.toHaveBeenCalled()
  } finally {
    act(() => root?.unmount())
    container.remove()
  }
})
