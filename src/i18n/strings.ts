import { messagesEn } from './messages/en.js'

function getPath(obj: unknown, path: string): unknown {
  const parts = path.split('.')
  let cur: unknown = obj
  for (const p of parts) {
    if (cur !== null && typeof cur === 'object' && p in (cur as object)) {
      cur = (cur as Record<string, unknown>)[p]
    } else {
      return undefined
    }
  }
  return cur
}

/**
 * Resolve a dotted path against the English catalog.
 * Tries the direct path first, then falls back to 'commands.' prefix
 * (many call sites use e.g. t('setup.x') for keys stored under commands.setup.x).
 * The optional locale parameter is accepted for backward compatibility but ignored.
 */
export function t(path: string, _locale?: string): string {
  // Try direct path
  const v = getPath(messagesEn, path)
  if (typeof v === 'string') return v

  // Try with 'commands.' prefix (most common mismatch)
  const v2 = getPath(messagesEn, `commands.${path}`)
  if (typeof v2 === 'string') return v2

  // Return the path as-is so it's visible for debugging
  return path
}

export function tf(path: string, vars: Record<string, string | number>, _locale?: string): string {
  return t(path).replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key: string) => {
    const value = vars[key]
    return value === undefined ? `{${key}}` : String(value)
  })
}

export function getBootLines(): readonly string[] {
  return messagesEn.bootLines
}
