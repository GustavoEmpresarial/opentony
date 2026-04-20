import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { discoverCommands } from '../scripts/commands_db/discovery'

type SqliteDb = {
  close: () => void
  prepare: (sql: string) => {
    get: (...params: unknown[]) => Record<string, unknown> | undefined
    all: (...params: unknown[]) => Record<string, unknown>[]
  }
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

  close(): void {
    this.inner.close()
  }

  prepare(sql: string) {
    return {
      get: (...params: unknown[]) =>
        this.inner.query(sql).get(...(params as never[])) as
          | Record<string, unknown>
          | undefined,
      all: (...params: unknown[]) =>
        this.inner.query(sql).all(...(params as never[])) as Record<
          string,
          unknown
        >[],
    }
  }
}

function openDb(path: string): SqliteDb {
  const DatabaseSync = loadNodeDatabaseSyncOnce()
  if (DatabaseSync) {
    return new DatabaseSync(path)
  }
  if (typeof Bun !== 'undefined') {
    const require = createRequire(import.meta.url)
    const { Database } = require('bun:sqlite') as typeof import('bun:sqlite')
    return new BunSqliteAdapter(new Database(path))
  }
  throw new Error('No SQLite runtime available for tests.')
}

describe('commands database integrity', () => {
  const root = process.cwd()
  const dbPath = resolve(root, 'opentony_commands.db')
  const discovery = discoverCommands(root)
  let db: SqliteDb

  beforeAll(() => {
    expect(existsSync(dbPath)).toBe(true)
    db = openDb(dbPath)
  })

  afterAll(() => {
    db?.close()
  })

  test('every command from /help exists in commands table', () => {
    const rows = db
      .prepare('SELECT name FROM commands')
      .all() as Array<{ name: string }>
    const dbNames = new Set(rows.map(row => row.name))
    const missing = Array.from(discovery.helpNames).filter(name => !dbNames.has(name))
    expect(missing).toEqual([])
  })

  test('no command is missing name or description', () => {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM commands
         WHERE name IS NULL
            OR TRIM(name) = ''
            OR description IS NULL
            OR TRIM(description) = ''`,
      )
      .get() as { count: number }
    expect(row.count).toBe(0)
  })

  test('all aliases reference valid command ids', () => {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM command_aliases a
         LEFT JOIN commands c ON c.id = a.command_id
         WHERE c.id IS NULL`,
      )
      .get() as { count: number }
    expect(row.count).toBe(0)
  })

  test('all command args reference valid command ids', () => {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM command_args a
         LEFT JOIN commands c ON c.id = a.command_id
         WHERE c.id IS NULL`,
      )
      .get() as { count: number }
    expect(row.count).toBe(0)
  })

  test('there are no duplicate command names', () => {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS count
         FROM (
           SELECT name
           FROM commands
           GROUP BY name
           HAVING COUNT(*) > 1
         )`,
      )
      .get() as { count: number }
    expect(row.count).toBe(0)
  })

  test('commands row count matches discovery count', () => {
    const row = db
      .prepare('SELECT COUNT(*) AS count FROM commands')
      .get() as { count: number }
    expect(row.count).toBe(discovery.commands.length)
  })
})
