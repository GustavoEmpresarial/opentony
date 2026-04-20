import { randomUUID } from 'node:crypto'
import {
  getAppKvJson,
  upsertAppKvJson,
} from '../../persistence/sqlite/appConfigSqlite.js'
import { logEvent } from '../analytics/index.js'

const AUTONOMY_NAMESPACE = 'autonomy_orchestrator_v1'

type AutonomyStage =
  | 'planning'
  | 'executing'
  | 'verifying'
  | 'correcting'
  | 'completed'
  | 'paused'
  | 'emergency_stopped'

type RunState = {
  runId: string
  objective: string
  stage: AutonomyStage
  attempts: number
  createdAt: string
  updatedAt: string
  checkpoints: Array<{
    id: string
    stage: AutonomyStage
    note: string
    at: string
  }>
}

function nowIso(): string {
  return new Date().toISOString()
}

function isAutonomyPaused(): boolean {
  return process.env.OPENTONY_AUTONOMY_PAUSE === '1'
}

function isEmergencyStopped(): boolean {
  return process.env.OPENTONY_AUTONOMY_EMERGENCY_STOP === '1'
}

function readState(runId: string): RunState | null {
  const raw = getAppKvJson(AUTONOMY_NAMESPACE, runId)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as RunState
    if (parsed && parsed.runId === runId) {
      return parsed
    }
  } catch {
    return null
  }
  return null
}

function persistState(state: RunState): void {
  upsertAppKvJson(AUTONOMY_NAMESPACE, state.runId, JSON.stringify(state))
}

export class AutonomyOrchestrator {
  begin(runId: string, objective: string): RunState {
    const existing = readState(runId)
    if (existing) {
      return existing
    }
    const stage: AutonomyStage = isEmergencyStopped()
      ? 'emergency_stopped'
      : isAutonomyPaused()
        ? 'paused'
        : 'planning'
    const state: RunState = {
      runId,
      objective,
      stage,
      attempts: 0,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      checkpoints: [],
    }
    this.addCheckpoint(state, stage, `Run created for: ${objective}`)
    persistState(state)
    return state
  }

  transition(runId: string, stage: AutonomyStage, note: string): RunState | null {
    const state = readState(runId)
    if (!state) return null
    const forcedStage: AutonomyStage = isEmergencyStopped()
      ? 'emergency_stopped'
      : isAutonomyPaused()
        ? 'paused'
        : stage
    state.stage = forcedStage
    if (forcedStage === 'executing' || forcedStage === 'correcting') {
      state.attempts += 1
    }
    this.addCheckpoint(state, forcedStage, note)
    state.updatedAt = nowIso()
    persistState(state)
    logEvent('opentony_autonomy_stage_transition', {
      run_id: runId,
      stage: forcedStage,
      attempts: state.attempts,
    })
    return state
  }

  buildInstruction(runId: string): string | null {
    const state = readState(runId)
    if (!state) return null
    if (state.stage === 'paused') {
      return 'Autonomy is paused; gather context and wait for explicit user direction before any risky action.'
    }
    if (state.stage === 'emergency_stopped') {
      return 'Emergency stop is enabled; do not execute tools that modify files or external systems.'
    }
    if (state.stage === 'planning') {
      return 'Plan briefly, then execute end-to-end, verify outputs, and self-correct if needed.'
    }
    if (state.stage === 'correcting') {
      return 'Previous attempt failed; diagnose root cause, apply a correction, verify, and continue.'
    }
    return null
  }

  private addCheckpoint(
    state: RunState,
    stage: AutonomyStage,
    note: string,
  ): void {
    state.checkpoints.push({
      id: randomUUID(),
      stage,
      note,
      at: nowIso(),
    })
    if (state.checkpoints.length > 50) {
      state.checkpoints = state.checkpoints.slice(-50)
    }
  }
}
