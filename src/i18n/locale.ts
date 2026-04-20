/**
 * UI locale — hardcoded to English. The locale infrastructure is kept as
 * no-ops so callers don't need to be updated.
 */

export type UiLocale = 'en'

export function normalizeUiLocale(_value: unknown): UiLocale {
  return 'en'
}

export function setUiLocale(_locale: unknown): UiLocale {
  return 'en'
}

export function getUiLocale(): UiLocale {
  return 'en'
}

export function refreshUiLocaleFromSettings(): void {
  // no-op — always English
}
