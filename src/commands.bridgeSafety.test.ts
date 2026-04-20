import { describe, expect, it } from 'bun:test'
import { isBridgeSafeCommand } from './commands.js'
import clear from './commands/clear/index.js'
import reset from './commands/reset/index.js'

describe('isBridgeSafeCommand', () => {
  it('allows standard bridge-safe local commands', () => {
    expect(isBridgeSafeCommand(clear)).toBe(true)
  })

  it('allows reset only with force flag', () => {
    expect(isBridgeSafeCommand(reset)).toBe(false)
    expect(isBridgeSafeCommand(reset, '--force')).toBe(true)
    expect(isBridgeSafeCommand(reset, '-f')).toBe(true)
  })
})
