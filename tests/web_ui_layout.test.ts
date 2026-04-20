import { describe, expect, it } from 'vitest'
import {
  addOllamaKey,
  connectionStateFromSocket,
  messageRoleLabel,
  removeOllamaKey,
  shouldShowEmptyState,
  toggleSidebarCollapsed,
} from '../src/web/uiState.js'

describe('web ui layout state', () => {
  it('toggles sidebar collapse state', () => {
    expect(toggleSidebarCollapsed(false)).toBe(true)
    expect(toggleSidebarCollapsed(true)).toBe(false)
  })

  it('adds and removes ollama keys', () => {
    const base = ['k1']
    const added = addOllamaKey(base, 'k2')
    expect(added).toEqual(['k1', 'k2'])
    const duplicate = addOllamaKey(added, 'k2')
    expect(duplicate).toEqual(['k1', 'k2'])
    const removed = removeOllamaKey(duplicate, 0)
    expect(removed).toEqual(['k2'])
  })

  it('renders message roles for sistema, user and assistant', () => {
    expect(messageRoleLabel('user')).toBe('USER')
    expect(messageRoleLabel('bot', 'system')).toBe('SISTEMA')
    expect(messageRoleLabel('bot', 'text')).toBe('ASSISTANT')
  })

  it('computes empty state visibility', () => {
    expect(shouldShowEmptyState(0)).toBe(true)
    expect(shouldShowEmptyState(2)).toBe(false)
  })

  it('maps connection indicator states', () => {
    expect(connectionStateFromSocket(true)).toBe('Connected')
    expect(connectionStateFromSocket(false)).toBe('Disconnected')
  })
})
