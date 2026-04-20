import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { discoverCommands } from './commands_db/discovery'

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
        (inner.run as (statement: string, ...bindings: unknown[]) => unknown)(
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
    return new BunSqliteAdapter(new Database(path))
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

function openDb(path: string): SqliteDb {
  const db = tryOpenBunSqlite(path) ?? tryOpenNodeSqlite(path)
  if (!db) {
    throw new Error('Unable to open SQLite database (bun:sqlite or node:sqlite required).')
  }
  return db
}

const INIT_SQL = `
DROP TABLE IF EXISTS command_aliases;
DROP TABLE IF EXISTS command_args;
DROP TABLE IF EXISTS commands;

CREATE TABLE commands (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL UNIQUE,
  description TEXT,
  help_text   TEXT,
  args        TEXT,
  source_file TEXT,
  source_line INTEGER,
  category    TEXT,
  is_hidden   INTEGER DEFAULT 0,
  is_deprecated INTEGER DEFAULT 0,
  is_experimental INTEGER DEFAULT 0,
  created_at  TEXT DEFAULT (datetime('now'))
);

CREATE TABLE command_args (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  command_id  INTEGER NOT NULL REFERENCES commands(id),
  arg_name    TEXT NOT NULL,
  arg_type    TEXT,
  required    INTEGER DEFAULT 0,
  default_val TEXT,
  description TEXT
);

CREATE TABLE command_aliases (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  command_id  INTEGER NOT NULL REFERENCES commands(id),
  alias       TEXT NOT NULL UNIQUE
);
`

function main(): void {
  const root = process.cwd()
  const dbPath = resolve(root, 'opentony_commands.db')
  const discovery = discoverCommands(root)
  const db = openDb(dbPath)

  try {
    db.exec(INIT_SQL)
    db.exec('PRAGMA foreign_keys = ON;')

    const insertCommand = db.prepare(
      `INSERT INTO commands (
          name,
          description,
          help_text,
          args,
          source_file,
          source_line,
          category,
          is_hidden,
          is_deprecated,
          is_experimental
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    const insertAlias = db.prepare(
      `INSERT INTO command_aliases (command_id, alias) VALUES (?, ?)`,
    )
    const insertArg = db.prepare(
      `INSERT INTO command_args (
          command_id,
          arg_name,
          arg_type,
          required,
          default_val,
          description
       ) VALUES (?, ?, ?, ?, ?, ?)`,
    )

    for (const command of discovery.commands) {
      insertCommand.run(
        command.name,
        command.description,
        command.help_text,
        command.args,
        command.source_file,
        command.source_line,
        command.category,
        command.is_hidden,
        command.is_deprecated,
        command.is_experimental,
      )
      const row = db
        .prepare('SELECT id FROM commands WHERE name = ?')
        .get(command.name) as { id: number } | undefined
      if (!row) {
        throw new Error(`Failed to fetch command id for ${command.name}`)
      }
      const commandId = row.id
      for (const alias of command.aliases) {
        insertAlias.run(commandId, alias)
      }
      for (const arg of command.structuredArgs) {
        insertArg.run(
          commandId,
          arg.arg_name,
          arg.arg_type,
          arg.required,
          arg.default_val,
          arg.description,
        )
      }
    }

    const byCategory = new Map<string, number>()
    for (const command of discovery.commands) {
      const key = command.category ?? 'uncategorized'
      byCategory.set(key, (byCategory.get(key) ?? 0) + 1)
    }
    const sortedCategories = Array.from(byCategory.entries()).sort((a, b) =>
      a[0].localeCompare(b[0]),
    )
    console.log(
      JSON.stringify(
        {
          dbPath,
          totalCommands: discovery.commands.length,
          categories: sortedCategories.map(([category, count]) => ({
            category,
            count,
          })),
          missingFromRegistry: discovery.missingFromRegistry,
          missingFromHelp: discovery.missingFromHelp,
        },
        null,
        2,
      ),
    )
  } finally {
    db.close()
  }
}

main()
