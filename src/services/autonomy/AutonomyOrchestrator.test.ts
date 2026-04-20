import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { AutonomyOrchestrator } from './AutonomyOrchestrator.js'

const ORIGINAL_ENV = { ...process.env }
const tempDirs: string[] = []

afterEach(() => {
  process.env = { ...ORIGINAL_ENV }
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('AutonomyOrchestrator', () => {
  test('persists stage transitions with checkpoints', () => {
    const sqliteDir = mkdtempSync(join(tmpdir(), 'opentony-autonomy-'))
    tempDirs.push(sqliteDir)
    process.env.OPENTONY_APP_CONFIG_SQLITE_PATH = join(sqliteDir, 'app.sqlite')
    process.env.NODE_ENV = 'test'

    const orchestrator = new AutonomyOrchestrator()
    const run = orchestrator.begin('run-123', 'Fix provider failover chain')
    expect(run.stage).toBe('planning')

    const executing = orchestrator.transition(
      'run-123',
      'executing',
      'started execution',
    )
    expect(executing?.stage).toBe('executing')
    expect(executing?.attempts).toBeGreaterThan(0)

    const corrected = orchestrator.transition(
      'run-123',
      'correcting',
      'fixed fallback error',
    )
    expect(corrected?.checkpoints.length).toBeGreaterThanOrEqual(3)
  })
})
