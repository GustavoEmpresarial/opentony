import { existsSync, mkdirSync, rmSync, writeFileSync } from 'fs'
import { join } from 'path'
import { getGlobalClaudeFile } from './env.js'
import { getClaudeConfigHomeDir } from './envUtils.js'
import {
  DEFAULT_GLOBAL_CONFIG,
  _resetGlobalConfigForTesting,
} from './config.js'

export function clearStorage(): void {
  process.env.NODE_ENV = 'test'
  process.env.OPENTONY_CONFIG_DIR = '/tmp/test-opentony-config'
  process.env.CLAUDE_CONFIG_DIR = '/tmp/test-opentony-config'
  process.env.OPENTONY_APP_CONFIG_SQLITE_PATH = join(
    '/tmp/test-opentony-sqlite',
    'app-config.sqlite',
  )

  // Clear test-specific storage
  const testDirs = [
    '/tmp/test-opentony-config',
    '/tmp/test-opentony-sqlite',
    '/tmp/test-opentony-global',
  ]
  
  testDirs.forEach(dir => {
    if (existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true })
    }
    mkdirSync(dir, { recursive: true })
  })

  // Clear config cache
  try {
    _resetGlobalConfigForTesting({
      ...DEFAULT_GLOBAL_CONFIG,
      autoUpdates: false,
      providerProfiles: [],
      activeProviderProfileId: undefined,
      openaiAdditionalModelOptionsCache: [],
      openaiAdditionalModelOptionsCacheByProfile: {},
      mcpServers: {},
    })
    getGlobalClaudeFile.cache?.clear?.()
    getClaudeConfigHomeDir.cache?.clear?.()
    console.log('[opentony-test] Storage and cache cleared')
  } catch (err) {
    console.warn('[opentony-test] Failed to clear cache:', err)
  }
}

export function createTestConfigFile(configPath: string, config: any): void {
  const configDir = join(configPath, '..')
  if (!existsSync(configDir)) {
    mkdirSync(configDir, { recursive: true })
  }
  writeFileSync(configPath, JSON.stringify(config, null, 2))
}

export function createTestSQLiteFile(dbPath: string, content?: any): void {
  const dbDir = join(dbPath, '..')
  if (!existsSync(dbDir)) {
    mkdirSync(dbDir, { recursive: true })
  }
  
  if (content) {
    writeFileSync(dbPath, JSON.stringify(content, null, 2))
  } else {
    // Create empty SQLite file (would normally be done by SQLite library)
    writeFileSync(dbPath, '')
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}
