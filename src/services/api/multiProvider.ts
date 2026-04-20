/**
 * Multi-Provider support for OpenTony.
 * Allows multiple base URLs and API keys for a single provider profile.
 */

export type ProviderInstance = {
  baseUrl: string
  apiKey?: string
}

export function parseMultiProviderConfig(
  baseUrl: string,
  apiKey?: string
): ProviderInstance[] {
  // Support multiple URLs separated by semicolon or comma
  const delimiterPattern = /[,;]+/g
  const urls = baseUrl
    .split(delimiterPattern)
    .map(u => u.trim())
    .filter(Boolean)
  // Support multiple keys separated similarly; reuse last key if fewer keys than URLs
  const keys = (apiKey || '')
    .split(delimiterPattern)
    .map(k => k.trim())

  return urls.map((url, i) => ({
    baseUrl: url,
    apiKey: keys[i] !== undefined ? keys[i] : (keys[keys.length - 1] || undefined)
  }))
}

export class MultiProviderManager {
  private instances: ProviderInstance[]
  private currentIndex: number = 0

  constructor(baseUrl: string, apiKey?: string) {
    this.instances = parseMultiProviderConfig(baseUrl, apiKey)
  }

  getCurrent(): ProviderInstance {
    return this.instances[this.currentIndex] || this.instances[0]
  }

  next(): boolean {
    if (this.instances.length <= 1) return false
    this.currentIndex = (this.currentIndex + 1) % this.instances.length
    return true
  }

  get count(): number {
    return this.instances.length
  }

  reset(): void {
    this.currentIndex = 0
  }

  /**
   * Returns true if the response or error indicates a failover should occur.
   */
  shouldFailover(response?: Response | null, error?: unknown): boolean {
    if (this.instances.length <= 1) return false

    // Network error or timeout
    if (error) return true

    // Rate limit (429) or Service Unavailable (503/529)
    if (response) {
      return (
        response.status === 429 ||
        response.status === 503 ||
        response.status === 529 ||
        response.status === 401 // Sometimes a key might be invalid, try the next one
      )
    }

    return false
  }
}
