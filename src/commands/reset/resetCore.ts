import { existsSync, mkdirSync, rmSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

import {
  APP_KV_KEY_MODEL_PROVIDER_ENTRIES,
  APP_KV_KEY_PROVIDER_PROFILES_SNAPSHOT,
  APP_KV_NAMESPACE_MODEL_PROVIDER_KEYS,
  APP_KV_NAMESPACE_PROVIDER_PROFILES,
  deleteAppKv,
  getAppConfigSqlitePath,
} from '../../persistence/sqlite/appConfigSqlite.js'
import { getAutoMemPath } from '../../memdir/paths.js'
import { clearCodexCredentials } from '../../utils/codexCredentials.js'
import { DEFAULT_GLOBAL_CONFIG, saveGlobalConfig } from '../../utils/config.js'
import { getGlobalClaudeFile } from '../../utils/env.js'
import { getClaudeConfigHomeDir } from '../../utils/envUtils.js'
import { clearGithubModelsToken } from '../../utils/githubModelsCredentials.js'
import { deleteProfileFile } from '../../utils/providerProfile.js'
import { clearProviderProfileEnvFromProcessEnv } from '../../utils/providerProfiles.js'

export type ResetStepStatus = 'success' | 'skipped' | 'error'

export type ResetStepResult = {
  step: string
  status: ResetStepStatus
  message: string
}

export type ResetExecutionResult = {
  results: ResetStepResult[]
  errors: string[]
}

export type ResetPaths = {
  cwd: string
  configHomeDir: string
}

function resetCopy() {
  return {
    stepProviders: 'Provider credentials and profiles',
    stepMcp: 'MCP server registrations',
    stepMemory: 'Memory files',
    stepSettings: 'Settings and user preferences',
    stepCache: 'Session and cache data',
    stepIde: 'IDE integration configs',
    resetArtifacts: (count: number) => `reset ${count} provider artifacts`,
    nothingToReset: 'nothing to reset',
    resetMcpArtifacts: (count: number) => `reset ${count} MCP artifacts`,
    deletedArtifacts: (_count: number, _kind: string, fallback: string) =>
      `deleted ${fallback}`,
    resetSettings: (count: number) => `reset settings (${count} changes)`,
    warningText: [
      'This operation permanently destroys:',
      '- provider credentials and provider profiles',
      '- model preferences',
      '- MCP server configurations',
      '- memory files',
      '- hooks and agent configurations',
      '- session history and cache data',
      '- IDE integration configs',
      '- user-defined settings',
    ].join('\n'),
  }
}

export function resolvePaths(overrides?: Partial<ResetPaths>): ResetPaths {
  return {
    cwd: overrides?.cwd ?? process.cwd(),
    configHomeDir: overrides?.configHomeDir ?? getClaudeConfigHomeDir(),
  }
}

function safeDeletePath(path: string): boolean {
  if (!existsSync(path)) return false
  rmSync(path, { recursive: true, force: true })
  return true
}

function safeDeleteFile(path: string): boolean {
  if (!existsSync(path)) return false
  unlinkSync(path)
  return true
}

function withStep(
  step: string,
  fn: () => { status: ResetStepStatus; message: string },
): ResetStepResult {
  try {
    const result = fn()
    return { step, ...result }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.error('[reset] step failed:', error)
    return { step, status: 'error', message }
  }
}

function resetProviderState(paths: ResetPaths): ResetStepResult {
  const copy = resetCopy()
  return withStep(copy.stepProviders, () => {
    let affected = 0

    saveGlobalConfig(current => ({
      ...current,
      providerProfiles: [],
      activeProviderProfileId: undefined,
      openaiAdditionalModelOptionsCache: [],
      openaiAdditionalModelOptionsCacheByProfile: {},
    }))
    affected += 1

    clearProviderProfileEnvFromProcessEnv()

    try {
      deleteProfileFile()
      affected += 1
    } catch {
      // best effort
    }

    const candidates = [
      join(paths.cwd, '.opentony-profile.json'),
      join(paths.configHomeDir, '.opentony-profile.json'),
      join(paths.cwd, '.opentony', 'model-provider-keys.json'),
    ]
    for (const target of candidates) {
      if (safeDeleteFile(target)) affected += 1
    }

    try {
      deleteAppKv(
        APP_KV_NAMESPACE_PROVIDER_PROFILES,
        APP_KV_KEY_PROVIDER_PROFILES_SNAPSHOT,
      )
      affected += 1
    } catch {
      // best effort
    }

    try {
      deleteAppKv(
        APP_KV_NAMESPACE_MODEL_PROVIDER_KEYS,
        APP_KV_KEY_MODEL_PROVIDER_ENTRIES,
      )
      affected += 1
    } catch {
      // best effort
    }

    if (clearCodexCredentials().success) affected += 1
    if (clearGithubModelsToken().success) affected += 1

    return {
      status: 'success',
      message: affected > 0 ? copy.resetArtifacts(affected) : copy.nothingToReset,
    }
  })
}

function resetMcpState(paths: ResetPaths): ResetStepResult {
  const copy = resetCopy()
  return withStep(copy.stepMcp, () => {
    let deleted = 0
    saveGlobalConfig(current => ({
      ...current,
      mcpServers: {},
    }))
    deleted += 1

    const candidates = [
      join(paths.cwd, '.mcp.json'),
      join(paths.cwd, '.claude', '.mcp.json'),
      join(paths.configHomeDir, '.mcp.json'),
      join(paths.configHomeDir, 'mcp.json'),
    ]
    for (const file of candidates) {
      if (safeDeleteFile(file)) deleted += 1
    }

    return {
      status: 'success',
      message: deleted > 0 ? copy.resetMcpArtifacts(deleted) : copy.nothingToReset,
    }
  })
}

function resetMemoryState(paths: ResetPaths): ResetStepResult {
  const copy = resetCopy()
  return withStep(copy.stepMemory, () => {
    let deleted = 0
    const candidates = [
      getAutoMemPath(),
      join(paths.cwd, 'CLAUDE.md'),
      join(paths.cwd, 'CLAUDE.local.md'),
      join(paths.configHomeDir, 'CLAUDE.md'),
      join(paths.configHomeDir, 'memory'),
      join(paths.configHomeDir, 'projects'),
    ]
    for (const target of candidates) {
      if (safeDeletePath(target)) deleted += 1
    }
    return {
      status: deleted > 0 ? 'success' : 'skipped',
      message:
        deleted > 0
          ? copy.deletedArtifacts(
              deleted,
              'artefatos de memória',
              'memory artifacts',
            )
          : copy.nothingToReset,
    }
  })
}

function resetSettingsState(paths: ResetPaths): ResetStepResult {
  const copy = resetCopy()
  return withStep(copy.stepSettings, () => {
    let deleted = 0

    const candidates = [
      getGlobalClaudeFile(),
      join(paths.configHomeDir, '.config.json'),
      join(paths.configHomeDir, 'settings.json'),
      join(paths.configHomeDir, 'cowork_settings.json'),
      join(paths.cwd, '.opentony', 'settings.json'),
      join(paths.cwd, '.opentony', 'settings.local.json'),
      join(paths.cwd, '.claude', 'settings.json'),
      join(paths.cwd, '.claude', 'settings.local.json'),
      join(paths.cwd, '.opentony', 'setup-wizard.json'),
      join(paths.configHomeDir, '.opentony', 'setup-wizard.json'),
      join(paths.configHomeDir, '.claude', 'setup-wizard.json'),
    ]
    for (const target of candidates) {
      if (safeDeleteFile(target)) deleted += 1
    }

    // Keep the in-memory process aligned with an unconfigured install after the
    // file above is removed, so the queued /setup starts from a clean slate.
    saveGlobalConfig(current => ({
      ...DEFAULT_GLOBAL_CONFIG,
      installMethod: current.installMethod,
      numStartups: current.numStartups,
      hasCompletedOnboarding: false,
      providerProfiles: [],
      activeProviderProfileId: undefined,
      mcpServers: {},
      env: {},
      theme: DEFAULT_GLOBAL_CONFIG.theme,
    }))
    deleted += 1

    if (safeDeleteFile(getGlobalClaudeFile())) deleted += 1

    return {
      status: 'success',
      message: copy.resetSettings(deleted),
    }
  })
}

function resetSessionAndCacheState(paths: ResetPaths): ResetStepResult {
  const copy = resetCopy()
  return withStep(copy.stepCache, () => {
    let deleted = 0

    const sqlitePath = getAppConfigSqlitePath()
    const candidates = [
      join(paths.configHomeDir, 'sessions'),
      join(paths.configHomeDir, 'cache'),
      join(paths.configHomeDir, 'telemetry'),
      join(paths.configHomeDir, 'history'),
      join(paths.configHomeDir, 'ide'),
      join(paths.configHomeDir, '.opentony'),
      join(paths.configHomeDir, '.claude'),
      join(paths.cwd, '.opentony'),
      join(paths.cwd, '.claude'),
      join(paths.cwd, '.opentony', 'cache'),
      join(paths.cwd, '.opentony', 'history'),
      sqlitePath,
      `${sqlitePath}-wal`,
      `${sqlitePath}-shm`,
    ]
    for (const target of candidates) {
      if (safeDeletePath(target)) deleted += 1
    }

    return {
      status: deleted > 0 ? 'success' : 'skipped',
      message:
        deleted > 0
          ? copy.deletedArtifacts(
              deleted,
              'artefatos de cache/sessão',
              'cache/session artifacts',
            )
          : copy.nothingToReset,
    }
  })
}

function resetIdeIntegrations(paths: ResetPaths): ResetStepResult {
  const copy = resetCopy()
  return withStep(copy.stepIde, () => {
    let deleted = 0
    const candidates = [
      join(paths.configHomeDir, 'ide'),
      join(paths.cwd, '.vscode', 'settings.json'),
      join(paths.cwd, '.idea'),
    ]
    for (const target of candidates) {
      if (safeDeletePath(target)) deleted += 1
    }
    return {
      status: deleted > 0 ? 'success' : 'skipped',
      message:
        deleted > 0
          ? copy.deletedArtifacts(deleted, 'artefatos de IDE', 'IDE artifacts')
          : copy.nothingToReset,
    }
  })
}

export function getResetWarningText(): string {
  return resetCopy().warningText
}

export function isResetConfirmationAccepted(input: string): boolean {
  const normalized = input.trim().toLowerCase()
  return normalized === 'yes'
}

export async function executeFullReset(
  overrides?: Partial<ResetPaths>,
): Promise<ResetExecutionResult> {
  const paths = resolvePaths(overrides)
  mkdirSync(paths.configHomeDir, { recursive: true })
  const ordered = [
    resetProviderState(paths),
    resetMcpState(paths),
    resetMemoryState(paths),
    resetSettingsState(paths),
    resetSessionAndCacheState(paths),
    resetIdeIntegrations(paths),
  ]
  const errors = ordered
    .filter(result => result.status === 'error')
    .map(result => `${result.step}: ${result.message}`)
  return { results: ordered, errors }
}

export async function executeResetIfConfirmed(
  confirmationInput: string,
  overrides?: Partial<ResetPaths>,
): Promise<{ aborted: boolean; result: ResetExecutionResult | null }> {
  if (!isResetConfirmationAccepted(confirmationInput)) {
    return { aborted: true, result: null }
  }
  return { aborted: false, result: await executeFullReset(overrides) }
}
