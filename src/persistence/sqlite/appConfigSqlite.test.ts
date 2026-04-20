import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const prevPath = process.env.OPENTONY_APP_CONFIG_SQLITE_PATH
const prevDisable = process.env.OPENTONY_DISABLE_APP_SQLITE

let tmpDir: string | null = null

afterEach(() => {
  if (tmpDir) {
    rmSync(tmpDir, { recursive: true, force: true })
    tmpDir = null
  }
  if (prevPath === undefined) {
    delete process.env.OPENTONY_APP_CONFIG_SQLITE_PATH
  } else {
    process.env.OPENTONY_APP_CONFIG_SQLITE_PATH = prevPath
  }
  if (prevDisable === undefined) {
    delete process.env.OPENTONY_DISABLE_APP_SQLITE
  } else {
    process.env.OPENTONY_DISABLE_APP_SQLITE = prevDisable
  }
})

test('upsertAppKvJson stores and reads JSON', async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'opentony-appkv-'))
  const dbPath = join(tmpDir, 'test.sqlite')
  process.env.OPENTONY_APP_CONFIG_SQLITE_PATH = dbPath
  delete process.env.OPENTONY_DISABLE_APP_SQLITE

  const mod = await import(`./appConfigSqlite.js?ts=${Date.now()}`)
  mod.upsertAppKvJson('test_ns', 'k1', '{"a":1}')
  expect(mod.getAppKvJson('test_ns', 'k1')).toBe('{"a":1}')

  mod.upsertAppKvJson('test_ns', 'k1', '{"a":2}')
  expect(mod.getAppKvJson('test_ns', 'k1')).toBe('{"a":2}')

  mod.deleteAppKv('test_ns', 'k1')
  expect(mod.getAppKvJson('test_ns', 'k1')).toBeNull()
  expect(existsSync(dbPath)).toBe(true)
})

test('getAppKvJsonAt / upsertAppKvJsonAt use explicit db path (no cwd mirror)', async () => {
  tmpDir = mkdtempSync(join(tmpdir(), 'opentony-appkv-at-'))
  const dbPath = join(tmpDir, 'explicit.sqlite')
  delete process.env.OPENTONY_DISABLE_APP_SQLITE

  const mod = await import(`./appConfigSqlite.js?ts=${Date.now()}`)
  expect(mod.upsertAppKvJsonAt(dbPath, 'at_ns', 'k1', '{"n":1}')).toBe(true)
  expect(mod.getAppKvJsonAt(dbPath, 'at_ns', 'k1')).toBe('{"n":1}')
  expect(mod.upsertAppKvJsonAt(dbPath, 'at_ns', 'k1', '{"n":2}')).toBe(true)
  expect(mod.getAppKvJsonAt(dbPath, 'at_ns', 'k1')).toBe('{"n":2}')
})
