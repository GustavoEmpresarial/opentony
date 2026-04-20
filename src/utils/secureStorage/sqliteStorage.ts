import { join } from 'path'
import { homedir } from 'os'
import { existsSync, readFileSync, writeFileSync, mkdirSync, rmSync } from 'fs'

// Lightweight JSON-backed storage fallback (no native sqlite in this environment)
const JSON_FILENAME = 'secure-storage.json'
const OPENTONY_DIR = join(homedir(), '.opentony')
const JSON_PATH = join(OPENTONY_DIR, JSON_FILENAME)

let initialized = false

function ensureInit() {
  if (initialized) return
  if (!existsSync(OPENTONY_DIR)) {
    mkdirSync(OPENTONY_DIR, { recursive: true })
  }
  if (!existsSync(JSON_PATH)) {
    writeFileSync(JSON_PATH, JSON.stringify({}), 'utf8')
  }
  initialized = true
}

type SecureStorageDataLike = any
type LocalSecureStorage = {
  name: string
  read(): SecureStorageDataLike | null
  readAsync(): Promise<SecureStorageDataLike | null>
  update(data: SecureStorageDataLike): { success: boolean; warning?: string }
  delete(): boolean
}

function readInternal(): SecureStorageDataLike | null {
  try {
    ensureInit()
    const content = readFileSync(JSON_PATH, 'utf8')
    if (!content) return null
    const parsed = JSON.parse(content) as SecureStorageDataLike
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || Object.keys(parsed).length === 0) return null
    return parsed
  } catch {
    return null
  }
}

export const sqliteStorage: LocalSecureStorage = {
  name: 'sqlite-secure-storage',
  read(): SecureStorageDataLike | null {
    return readInternal()
  },
  readAsync(): Promise<SecureStorageDataLike | null> {
    return Promise.resolve(readInternal())
  },
  update(data: SecureStorageDataLike): { success: boolean; warning?: string } {
    ensureInit()
    const existing = readInternal() ?? {}
    const merged = { ...existing, ...data }
    const payload = JSON.stringify(merged)
    writeFileSync(JSON_PATH, payload, 'utf8')
    return { success: true }
  },
  delete(): boolean {
    ensureInit()
    try {
      writeFileSync(JSON_PATH, JSON.stringify({}), 'utf8')
      return true
    } catch {
      return false
    }
  }
}
