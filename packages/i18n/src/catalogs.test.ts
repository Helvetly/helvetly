import { IntlMessageFormat } from 'intl-messageformat'
import { describe, expect, it } from 'vitest'

import platformCS from '../../../apps/platform/src/messages/cs.json'
import platformDE from '../../../apps/platform/src/messages/de.json'
import platform from '../../../apps/platform/src/messages/en.json'
import platformFR from '../../../apps/platform/src/messages/fr.json'
import platformIT from '../../../apps/platform/src/messages/it.json'
import platformNL from '../../../apps/platform/src/messages/nl.json'
import platformSV from '../../../apps/platform/src/messages/sv.json'
import portalCS from '../../../apps/portal/src/messages/cs.json'
import portalDE from '../../../apps/portal/src/messages/de.json'
import portal from '../../../apps/portal/src/messages/en.json'
import portalFR from '../../../apps/portal/src/messages/fr.json'
import portalIT from '../../../apps/portal/src/messages/it.json'
import portalNL from '../../../apps/portal/src/messages/nl.json'
import portalSV from '../../../apps/portal/src/messages/sv.json'
import web from '../../../apps/web/src/messages/en.json'
import ui from '../../ui/src/messages/en.json'
import { createTranslator } from './index'

function argumentsIn(
  elements: ReturnType<IntlMessageFormat['getAst']>,
  extraPluralBranches: readonly string[],
): string[] {
  return elements.flatMap((element) => {
    if (element.type === 0 || element.type === 7) return []
    if ('options' in element)
      return [
        element.value,
        ...Object.entries(element.options).flatMap(([branch, option]) => {
          if (element.type === 6 && extraPluralBranches.includes(branch)) {
            const other = element.options.other
            if (!other) throw new Error('ICU plural requires an other branch')
            expect(argumentsIn(option.value, extraPluralBranches).toSorted()).toEqual(
              argumentsIn(other.value, extraPluralBranches).toSorted(),
            )
            return []
          }
          return argumentsIn(option.value, extraPluralBranches)
        }),
      ]
    if ('children' in element)
      return [element.value, ...argumentsIn(element.children, extraPluralBranches)]
    return [element.value]
  })
}

const parameters = (message: string, extraPluralBranches: readonly string[] = []) =>
  argumentsIn(
    new IntlMessageFormat(message, 'en', undefined, { ignoreTag: true }).getAst(),
    extraPluralBranches,
  ).toSorted()

describe('English catalogs', () => {
  for (const [app, catalog] of Object.entries({ platform, portal, web, ui })) {
    it(`${app}: every message is valid ICU and accepts its placeholders`, () => {
      const translate = createTranslator<Record<string, string>>(catalog, 'en')
      for (const [key, message] of Object.entries(catalog)) {
        const values = Object.fromEntries(
          [...message.matchAll(/\{([A-Za-z][A-Za-z0-9_]*)[,}]/g)].map((match) => [match[1], 2]),
        )
        expect(() => translate(key, values)).not.toThrow()
      }
    })
  }
})

describe.each([
  [
    'platform',
    platform,
    {
      cs: platformCS,
      de: platformDE,
      fr: platformFR,
      it: platformIT,
      nl: platformNL,
      sv: platformSV,
    },
  ],
  [
    'portal',
    portal,
    { cs: portalCS, de: portalDE, fr: portalFR, it: portalIT, nl: portalNL, sv: portalSV },
  ],
] as const)('%s translations', (_app, english, catalogs) => {
  for (const [language, catalog] of Object.entries(catalogs)) {
    it(`${language}: covers every message with the same ICU arguments`, () => {
      const translated = new Map<string, string>(Object.entries(catalog))
      expect([...translated.keys()].toSorted()).toEqual(Object.keys(english).toSorted())
      const translate = createTranslator<Record<string, string>>(english, language, catalog)

      for (const [key, source] of Object.entries(english)) {
        const message = translated.get(key) ?? ''
        expect({ key, empty: message.trim() === '' }).toEqual({ key, empty: source.trim() === '' })
        expect({
          key,
          values: parameters(message, language === 'cs' ? ['few', 'many'] : []),
        }).toEqual({ key, values: parameters(source) })
        expect({ key, start: message.match(/^\s*/)?.[0], end: message.match(/\s*$/)?.[0] }).toEqual(
          {
            key,
            start: source.match(/^\s*/)?.[0],
            end: source.match(/\s*$/)?.[0],
          },
        )

        for (const count of [0, 1, 2, 5, 1.5]) {
          const values = Object.fromEntries(parameters(source).map((name) => [name, count]))
          expect(() =>
            translate(key, { ...values, scope: 'workspace', monthly: 'true' }),
          ).not.toThrow()
          expect(() =>
            translate(key, { ...values, scope: 'member', monthly: 'false' }),
          ).not.toThrow()
        }
      }
    })
  }
})
