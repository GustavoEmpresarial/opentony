import { chmodSync, existsSync, mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { getProjectPathForConfig } from '../../utils/config.js'

type SqliteDb = {
  exec: (sql: string) => void
  prepare: (sql: string) => {
    run: (...params: unknown[]) => unknown
    get: (...params: unknown[]) => Record<string, unknown> | undefined
  }
  close: () => void
}

type DatabaseSyncCtor = new (path: string) => SqliteDb

let nodeDatabaseSyncClass: DatabaseSyncCtor | null | undefined

function loadNodeDatabaseSyncOnce(): DatabaseSyncCtor | null {
  if (nodeDatabaseSyncClass !== undefined) {
    return nodeDatabaseSyncClass
  }
  try {
    const require = createRequire(import.meta.url)
    const mod = require('node:sqlite') as { DatabaseSync: DatabaseSyncCtor }
    nodeDatabaseSyncClass = mod.DatabaseSync
    return nodeDatabaseSyncClass
  } catch {
    nodeDatabaseSyncClass = null
    return null
  }
}

class BunSqliteAdapter implements SqliteDb {
  constructor(private readonly inner: import('bun:sqlite').Database) {}

  exec(sql: string): void {
    this.inner.exec(sql)
  }

  prepare(sql: string) {
    const inner = this.inner
    return {
      run: (...params: unknown[]) =>
        (inner.run as (s: string, ...b: unknown[]) => unknown)(
          sql,
          ...params,
        ),
      get: (...params: unknown[]) =>
        inner.query(sql).get(...(params as never[])) as
          | Record<string, unknown>
          | undefined,
    }
  }

  close(): void {
    this.inner.close()
  }
}

function tryOpenBunSqlite(path: string): SqliteDb | null {
  if (typeof Bun === 'undefined') {
    return null
  }
  try {
    const require = createRequire(import.meta.url)
    const { Database } = require('bun:sqlite') as typeof import('bun:sqlite')
    const inner = new Database(path)
    return new BunSqliteAdapter(inner)
  } catch {
    return null
  }
}

function tryOpenNodeSqlite(path: string): SqliteDb | null {
  const DatabaseSync = loadNodeDatabaseSyncOnce()
  if (!DatabaseSync) {
    return null
  }
  try {
    return new DatabaseSync(path)
  } catch {
    return null
  }
}

const INIT_SQL = `
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS app_kv (
  namespace TEXT NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (namespace, key)
);
`

export function isAppConfigSqliteMirrorEnabled(): boolean {
  if (process.env.OPENTONY_DISABLE_APP_SQLITE === '1') {
    return false
  }
  if (process.env.OPENTONY_APP_CONFIG_SQLITE_PATH) {
    return true
  }
  return process.env.NODE_ENV !== 'test'
}

export function getAppConfigSqlitePath(): string {
  if (process.env.OPENTONY_APP_CONFIG_SQLITE_PATH) {
    return process.env.OPENTONY_APP_CONFIG_SQLITE_PATH
  }
  return join(getProjectPathForConfig(), '.opentony', 'app-config.sqlite')
}

/**
 * Open a specific app-config.sqlite (e.g. under `OPENTONY_WEB_CWD`). Ignores
 * `NODE_ENV=test` so project-local KV still works; honors `OPENTONY_DISABLE_APP_SQLITE=1`.
 */
export function openAppKvDatabaseAt(sqliteFilePath: string): SqliteDb | null {
  if (process.env.OPENTONY_DISABLE_APP_SQLITE === '1') {
    return null
  }
  mkdirSync(dirname(sqliteFilePath), { recursive: true })
  const db = tryOpenBunSqlite(sqliteFilePath) ?? tryOpenNodeSqlite(sqliteFilePath)
  if (!db) {
    return null
  }
  db.exec(INIT_SQL)
  try {
    if (existsSync(sqliteFilePath)) {
      chmodSync(sqliteFilePath, 0o600)
    }
  } catch {
    // ignore chmod failures (e.g. read-only FS)
  }
  return db
}

function openDb(): SqliteDb | null {
  if (!isAppConfigSqliteMirrorEnabled()) {
    return null
  }
  return openAppKvDatabaseAt(getAppConfigSqlitePath())
}

/**
 * Generic key/value store in `<cwd>/.opentony/app-config.sqlite` (or
 * OPENTONY_APP_CONFIG_SQLITE_PATH). Mirrors legacy `.opentony-profile.json`
 * and Provider Manager profiles (`provider_profiles_v1`).
 */
export function upsertAppKvJson(
  namespace: string,
  key: string,
  valueJson: string,
): void {
  const db = openDb()
  if (!db) {
    return
  }
  try {
    const now = Math.floor(Date.now() / 1000)
    db.prepare(
      `INSERT INTO app_kv (namespace, key, value, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(namespace, key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`,
    ).run(namespace, key, valueJson, now)
  } finally {
    db.close()
  }
}

export function getAppKvJson(namespace: string, key: string): string | null {
  const db = openDb()
  if (!db) {
    return null
  }
  try {
    const row = db
      .prepare(`SELECT value FROM app_kv WHERE namespace = ? AND key = ?`)
      .get(namespace, key) as { value: string } | undefined
    return row?.value ?? null
  } finally {
    db.close()
  }
}

export function getAppKvJsonAt(
  sqliteFilePath: string,
  namespace: string,
  key: string,
): string | null {
  const db = openAppKvDatabaseAt(sqliteFilePath)
  if (!db) {
    return null
  }
  try {
    const row = db
      .prepare(`SELECT value FROM app_kv WHERE namespace = ? AND key = ?`)
      .get(namespace, key) as { value: string } | undefined
    return row?.value ?? null
  } finally {
    db.close()
  }
}

export function upsertAppKvJsonAt(
  sqliteFilePath: string,
  namespace: string,
  key: string,
  valueJson: string,
): boolean {
  const db = openAppKvDatabaseAt(sqliteFilePath)
  if (!db) {
    return false
  }
  try {
    const now = Math.floor(Date.now() / 1000)
    db.prepare(
      `INSERT INTO app_kv (namespace, key, value, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(namespace, key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`,
    ).run(namespace, key, valueJson, now)
    return true
  } catch {
    return false
  } finally {
    db.close()
  }
}

export function deleteAppKv(namespace: string, key: string): void {
  const db = openDb()
  if (!db) {
    return
  }
  try {
    db.prepare(`DELETE FROM app_kv WHERE namespace = ? AND key = ?`).run(
      namespace,
      key,
    )
  } finally {
    db.close()
  }
}

export const APP_KV_NAMESPACE_PROVIDER_PROFILE = 'provider_profile'

/** Saved provider list + active id from Provider Manager (`providerProfiles.ts`). */
export const APP_KV_NAMESPACE_PROVIDER_PROFILES = 'provider_profiles_v1'
export const APP_KV_KEY_PROVIDER_PROFILES_SNAPSHOT = 'snapshot'

/** OpenTony Web UI — model provider rows (same shape as legacy `model-provider-keys.json`). */
export const APP_KV_NAMESPACE_MODEL_PROVIDER_KEYS = 'model_provider_keys_v1'
export const APP_KV_KEY_MODEL_PROVIDER_ENTRIES = 'entries'

export function persistProviderProfilesSnapshotToSqlite(payload: {
  activeProviderProfileId?: string | null
  providerProfiles: unknown
}): void {
  try {
    upsertAppKvJson(
      APP_KV_NAMESPACE_PROVIDER_PROFILES,
      APP_KV_KEY_PROVIDER_PROFILES_SNAPSHOT,
      JSON.stringify(payload),
    )
  } catch {
    // secondary store — ignore
  }
}
