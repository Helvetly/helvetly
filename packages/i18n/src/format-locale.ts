export const formatStorageKey = 'helvetly.format'

/** The tag as Intl knows it ("en-us" is "en-US"), only when it names a region Intl can format for; else undefined. */
export function regionalTag(tag: string | null | undefined): string | undefined {
  if (!tag) return undefined
  try {
    const [supported] = Intl.NumberFormat.supportedLocalesOf(tag)
    return supported && new Intl.Locale(supported).region ? supported : undefined
  } catch {
    return undefined
  }
}

/**
 * How numbers and dates are written (separators, currency position, date order), independent of the interface
 * language: the saved workspace choice, else the browser's first language that names a region, else `fallback`.
 */
export function formatLocale(
  storage: Pick<Storage, 'getItem'>,
  languages: readonly string[],
  fallback: string,
): string {
  try {
    const saved = regionalTag(storage.getItem(formatStorageKey))
    if (saved) return saved
  } catch {
    // Storage may be disabled by the browser.
  }
  for (const tag of languages) {
    const regional = regionalTag(tag)
    if (regional) return regional
  }
  return fallback
}

export function currentFormatLocale(fallback: string): string {
  // Accessing localStorage itself can throw in restricted browsing contexts.
  return formatLocale(
    { getItem: (key) => window.localStorage.getItem(key) },
    navigator.languages,
    fallback,
  )
}

/** Saves the workspace's choice (null: the browser's); true when it changed, so the page reloads to apply it. */
export function saveFormatLocale(
  tag: string | null,
  storage: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> = window.localStorage,
): boolean {
  try {
    if (storage.getItem(formatStorageKey) === tag) return false
    if (tag) storage.setItem(formatStorageKey, tag)
    else storage.removeItem(formatStorageKey)
    return true
  } catch {
    // Without storage the browser's region stays; reloading would not change it.
    return false
  }
}

/** Dates with words (months, weekdays) in the format's tag when it shares the interface language, else in the language's own. */
export function dateLocaleFor(format: string, language: string): string {
  try {
    return new Intl.Locale(format).language === new Intl.Locale(language).language
      ? format
      : language
  } catch {
    return language
  }
}
