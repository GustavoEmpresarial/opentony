export type ConnectionState = 'Connected' | 'Disconnected'

export function toggleSidebarCollapsed(current: boolean): boolean {
  return !current
}

export function addOllamaKey(keys: string[], nextKey: string): string[] {
  const normalized = nextKey.trim()
  if (!normalized) return [...keys]
  if (keys.includes(normalized)) return [...keys]
  return [...keys, normalized]
}

export function removeOllamaKey(keys: string[], id: number): string[] {
  if (!Number.isInteger(id) || id < 0 || id >= keys.length) return [...keys]
  return keys.filter((_, index) => index !== id)
}

export function messageRoleLabel(role: string, type: string = 'text'): string {
  if (role === 'user') return 'USER'
  if (type === 'system') return 'SISTEMA'
  return 'ASSISTANT'
}

export function shouldShowEmptyState(messageCount: number): boolean {
  return messageCount <= 0
}

export function connectionStateFromSocket(connected: boolean): ConnectionState {
  return connected ? 'Connected' : 'Disconnected'
}
