import { beforeEach, describe, expect, it } from 'vitest'

import {
  dateLocaleFor,
  formatLocale,
  formatStorageKey,
  regionalTag,
  saveFormatLocale,
} from './format-locale'

describe('number and date format', () => {
  beforeEach(() => localStorage.clear())

  it('takes the saved workspace choice first', () => {
    localStorage.setItem(formatStorageKey, 'pl-PL')
    expect(formatLocale(localStorage, ['en-US'], 'de-CH')).toBe('pl-PL')
  })

  it('ignores saved values Intl cannot format or without a region', () => {
    for (const bad of ['<script>', 'en', 'xx-ZZ-!', '']) {
      localStorage.setItem(formatStorageKey, bad)
      expect(formatLocale(localStorage, ['en-US'], 'de-CH')).toBe('en-US')
    }
  })

  it('uses the first browser language that names a region, canonicalised', () => {
    expect(formatLocale(localStorage, ['de', 'en-us', 'fr-CH'], 'de-CH')).toBe('en-US')
  })

  it("falls back to the language's format without a region", () => {
    expect(formatLocale(localStorage, ['en', 'de'], 'de-CH')).toBe('de-CH')
    expect(formatLocale(localStorage, [], 'nl-NL')).toBe('nl-NL')
  })

  it('survives blocked storage', () => {
    const blocked = {
      getItem: () => {
        throw new Error('blocked')
      },
    }
    expect(formatLocale(blocked, ['en-GB'], 'de-CH')).toBe('en-GB')
  })

  it('saves and clears the choice, telling whether it changed', () => {
    expect(saveFormatLocale('en-US', localStorage)).toBe(true)
    expect(saveFormatLocale('en-US', localStorage)).toBe(false)
    expect(localStorage.getItem(formatStorageKey)).toBe('en-US')
    expect(saveFormatLocale(null, localStorage)).toBe(true)
    expect(localStorage.getItem(formatStorageKey)).toBeNull()
    expect(saveFormatLocale(null, localStorage)).toBe(false)
  })

  it('keeps worded dates in the interface language', () => {
    expect(dateLocaleFor('en-US', 'en-GB')).toBe('en-US')
    expect(dateLocaleFor('en-US', 'de-CH')).toBe('de-CH')
    expect(dateLocaleFor('de-CH', 'en-GB')).toBe('en-GB')
  })

  it('accepts only tags with a region', () => {
    expect(regionalTag('de-ch')).toBe('de-CH')
    expect(regionalTag('de')).toBeUndefined()
    expect(regionalTag(null)).toBeUndefined()
  })
})
