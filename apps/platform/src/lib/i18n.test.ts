import configuration from '@helvetly/i18n/locales.json'
import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
  localStorage.clear()
  window.history.replaceState(null, '', '/')
  vi.resetModules()
})

describe('platform languages', () => {
  it.each([
    ['en', 'pending invitation', 'pending invitations'],
    ['de', 'ausstehende Einladung', 'ausstehende Einladungen'],
    ['fr', 'invitation en attente', 'invitations en attente'],
    ['it', 'invito in sospeso', 'inviti in sospeso'],
  ] as const)('localizes invitation counts in %s', async (language, one, many) => {
    const { translateFor } = await import('./i18n')
    const t = translateFor(language)
    expect(t('pendingInvitationCount', { count: 1 })).toBe(`1 ${one}`)
    expect(t('pendingInvitationCount', { count: 2 })).toBe(`2 ${many}`)
  })

  it('uses the Czech plural forms for one, two and five invitations', async () => {
    const { translateFor } = await import('./i18n')
    const t = translateFor('cs')
    expect(t('pendingInvitationCount', { count: 1 })).toBe('1 čekající pozvánka')
    expect(t('pendingInvitationCount', { count: 2 })).toBe('2 čekající pozvánky')
    expect(t('pendingInvitationCount', { count: 5 })).toBe('5 čekajících pozvánek')
  })

  it.each([
    ['en', 'Settings', 'March 2026', 'Third reminder'],
    ['de', 'Einstellungen', 'März 2026', 'Dritte Erinnerung'],
    ['fr', 'Paramètres', 'mars 2026', 'Troisième rappel'],
    ['it', 'Impostazioni', 'marzo 2026', 'Terzo promemoria'],
    ['nl', 'Instellingen', 'maart 2026', 'Derde herinnering'],
    ['cs', 'Nastavení', 'březen 2026', 'Třetí upomínka'],
    ['sv', 'Inställningar', 'mars 2026', 'Tredje påminnelsen'],
  ])(
    'loads the %s catalog from a language link and remembers it',
    async (language, label, month, thirdReminder) => {
      vi.stubEnv('NEXT_PUBLIC_I18N_MODE', 'browser')
      window.history.replaceState(null, '', `/clients?lang=${language}`)
      vi.resetModules()

      const { translate } = await import('./i18n')
      const { locales } = await import('@helvetly/i18n')
      expect(Object.keys(locales)).toEqual(configuration.browserLocales)
      const { monthLabel } = await import('./payroll')
      expect(translate('settings')).toBe(label)
      expect(translate('reminder', { rank: 3 })).toBe(thirdReminder)
      expect(monthLabel('2026-03')).toBe(month)
      expect(localStorage.getItem('helvetly.language')).toBe(language)
    },
  )
})
