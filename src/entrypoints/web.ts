#!/usr/bin/env node

/**
 * OpenTony Web UI (+ optional Telegram relay).
 *
 * Serves the `web/` UI, spawns the bundled CLI in `--print` stream-json mode
 * in the project directory, and bridges Socket.IO + Telegram to stdin/stdout.
 *
 * Env:
 *   OPENTONY_WEB_PORT   (default 3000)
 *   OPENTONY_WEB_HOST   (default 0.0.0.0 — use LAN IP from phone)
 *   OPENTONY_WEB_CWD    working directory for the CLI (default process.cwd())
 *   TELEGRAM_BOT_TOKEN  optional; enables Telegram long-polling
 *   TELEGRAM_ALLOWED_CHAT_IDS  comma-separated numeric chat ids (recommended)
 *   OPENTONY_TELEGRAM_ENABLED=1|0  force enable/disable relay
 *
 * Model provider keys (aba Chaves): `app_kv` em
 *   `<OPENTONY_WEB_CWD>/.opentony/app-config.sqlite` (ou `OPENTONY_APP_CONFIG_SQLITE_PATH`).
 * JSON legado `.opentony/model-provider-keys.json` é migrado uma vez para o SQLite.
 *
 * Project config file (preferred for /mobile setup):
 *   <cwd>/.opentony/chat-channels.json
 */

import { execFile, spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createSocket, type Socket as DgramSocket, type RemoteInfo } from 'node:dgram'
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { homedir, hostname, networkInterfaces } from 'node:os'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { Server } from 'socket.io'
import { resolveTelegramRuntimeConfig } from '../services/chatChannels/config.js'
import {
  APP_KV_KEY_MODEL_PROVIDER_ENTRIES,
  APP_KV_KEY_PROVIDER_PROFILES_SNAPSHOT,
  APP_KV_NAMESPACE_MODEL_PROVIDER_KEYS,
  APP_KV_NAMESPACE_PROVIDER_PROFILES,
  getAppKvJson,
  getAppKvJsonAt,
  upsertAppKvJson,
  upsertAppKvJsonAt,
} from '../persistence/sqlite/appConfigSqlite.js'
import { enableConfigs, getProjectPathForConfig, type ProviderProfile } from '../utils/config.js'
import { normalizeUiLocale, refreshUiLocaleFromSettings } from '../i18n/index.js'
import { getInitialSettings, updateSettingsForSource } from '../utils/settings/settings.js'
import {
  addProviderProfile,
  deleteProviderProfile,
  getProviderProfiles,
  updateProviderProfile,
} from '../utils/providerProfiles.js'

const __dirname = dirname(fileURLToPath(import.meta.url))

const CLI_PATH = resolveCliPath()
const WEB_DIR = resolveWebDir()

const PORT = parseInt(process.env.OPENTONY_WEB_PORT || process.env.PORT || '3000', 10)
const HOST = process.env.OPENTONY_WEB_HOST || '0.0.0.0'
const DISCOVERY_ENABLED = process.env.OPENTONY_DISCOVERY_ENABLED !== '0'
const DISCOVERY_PORT = parseInt(process.env.OPENTONY_DISCOVERY_PORT || '41650', 10)
const DISCOVERY_PROTOCOL_VERSION = 1
const DISCOVERY_QUERY_TEXT = 'OPENTONY_DISCOVER_V1'
const WEB_CWD = process.env.OPENTONY_WEB_CWD
  ? resolve(process.env.OPENTONY_WEB_CWD)
  : process.cwd()
const OBSIDIAN_VAULT = resolveObsidianVault()
const DISCOVERY_INSTANCE_ID = randomUUID()
const DISCOVERY_INSTANCE_NAME =
  process.env.OPENTONY_DISCOVERY_NAME?.trim() || `OpenTony @ ${basename(WEB_CWD)}`

const TELEGRAM_CONFIG = resolveTelegramRuntimeConfig({
  cwd: WEB_CWD,
  env: process.env,
})
const TELEGRAM_BOT_TOKEN = TELEGRAM_CONFIG.botToken
const TELEGRAM_ALLOWED = TELEGRAM_CONFIG.allowedChatIds
const OBSIDIAN_WEB_SETTINGS_NAMESPACE = 'obsidian_web_ui_v1'
const OBSIDIAN_WEB_SETTINGS_KEY = 'settings'

enableConfigs()
refreshUiLocaleFromSettings()

function getWebAppConfigSqlitePath(): string {
  const fromEnv = process.env.OPENTONY_APP_CONFIG_SQLITE_PATH?.trim()
  if (fromEnv) {
    return resolve(fromEnv)
  }
  return join(getProjectPathForConfig(), '.opentony', 'app-config.sqlite')
}

/** Legacy JSON path (migrated into SQLite on first read). */
function getLegacyModelProviderKeysJsonPath(): string {
  return resolve(
    WEB_CWD,
    process.env.OPENTONY_MODEL_PROVIDER_KEYS_FILE?.trim() ||
      process.env.OLLAMA_PROXY_KEYS_FILE?.trim() ||
      '.opentony/model-provider-keys.json',
  )
}

type ModelProviderKeyEntry = {
  id: string
  providerId: string
  label: string
  apiKey: string
  baseUrl: string
  model: string
  createdAt: string
  updatedAt: string
}

function webProviderIdToProfileProvider(
  providerId: string,
): 'openai' | 'anthropic' {
  const id = providerId.trim().toLowerCase()
  return id === 'anthropic' || id.includes('anthropic') ? 'anthropic' : 'openai'
}

/**
 * Keep CLI `/provider` (global config + sqlite snapshot) aligned with the web
 * "Chaves" store.
 */
function syncModelProviderKeyEntryToProviderProfiles(
  entry: ModelProviderKeyEntry,
  options?: { makeActiveOnCreate?: boolean },
): void {
  console.log(`[opentony-web] syncModelProviderKeyEntryToProviderProfiles: syncing entry ${entry.id} (${entry.label})`)
  
  const makeActiveOnCreate = options?.makeActiveOnCreate ?? true
  const existing = getProviderProfiles().find(p => p.id === entry.id)
  const provider = webProviderIdToProfileProvider(entry.providerId)
  const apiKey =
    entry.apiKey.trim().length > 0
      ? entry.apiKey.trim()
      : existing?.apiKey

  if (existing) {
    console.log(`[opentony-web] syncModelProviderKeyEntryToProviderProfiles: updating existing profile ${entry.id}`)
    updateProviderProfile(entry.id, {
      provider,
      name: entry.label || entry.providerId,
      baseUrl: entry.baseUrl,
      model: entry.model,
      apiKey,
    })
    return
  }

  console.log(`[opentony-web] syncModelProviderKeyEntryToProviderProfiles: adding new profile ${entry.id}, makeActive: ${makeActiveOnCreate}`)
  addProviderProfile(
    {
      id: entry.id,
      provider,
      name: entry.label || entry.providerId,
      baseUrl: entry.baseUrl,
      model: entry.model,
      apiKey,
    },
    { makeActive: makeActiveOnCreate },
  )
}

function trySyncModelProviderKeyEntryToProviderProfiles(
  entry: ModelProviderKeyEntry,
  options?: { makeActiveOnCreate?: boolean },
): void {
  try {
    syncModelProviderKeyEntryToProviderProfiles(entry, options)
  } catch (err) {
    console.warn('[opentony-web] failed to sync model provider keys to CLI profiles:', err)
  }
}

function tryDeleteProviderProfileById(profileId: string): void {
  try {
    console.log(`[opentony-web] tryDeleteProviderProfileById: attempting to delete profile ${profileId}`)
    const result = deleteProviderProfile(profileId)
    console.log(`[opentony-web] tryDeleteProviderProfileById: delete result`, result)
  } catch (err) {
    console.warn('[opentony-web] failed to delete CLI provider profile:', err)
  }
}

let sessionId = ''
let messageBuffer = ''
let opentonyProcess: ChildProcessWithoutNullStreams | null = null
const expectedExitPids = new Set<number>()
const pendingSocketInputs: string[] = []
let telegramWarnedOpen = false
let pendingTelegramChatId: number | null = null
let telegramOffset = 0
let discoverySocket: DgramSocket | null = null
const execFileAsync = promisify(execFile)

type ObsidianWebSettings = {
  autoContext: boolean
  topK: number
  maxCharsPerNote: number
  allowModelNotes: boolean
}

type DiscoveryPayload = {
  type: 'opentony_discovery'
  protocolVersion: number
  instanceId: string
  instanceName: string
  hostname: string
  cwd: string
  host: string
  port: number
  webUrls: string[]
  apiBaseUrl: string
  discoveryPort: number
  transport: {
    kind: 'socket.io'
    path: '/socket.io'
  }
  events: {
    start: 'start'
    stop: 'stop'
    restart: 'restart'
    userMessage: 'message'
    serverMessage: 'message'
    exit: 'exit'
  }
  capabilities: {
    chat: true
    obsidian: boolean
    modelProviders: true
  }
}

const DEFAULT_OBSIDIAN_WEB_SETTINGS: ObsidianWebSettings = {
  autoContext: true,
  topK: 3,
  maxCharsPerNote: 1200,
  allowModelNotes: true,
}

function resolveCliPath(): string {
  const candidates = [join(__dirname, 'cli.js'), join(__dirname, 'cli.mjs')]
  for (const p of candidates) {
    if (existsSync(p)) return resolve(p)
  }
  console.error(
    'OpenTony web: no CLI bundle next to web.js (tried cli.js, cli.mjs). Run `bun run build`.',
  )
  process.exit(1)
}

function resolveWebDir(): string {
  const candidates = [join(__dirname, 'web'), join(__dirname, '..', 'web')]
  for (const d of candidates) {
    const index = join(d, 'index.html')
    if (existsSync(index)) return resolve(d)
  }
  console.error(
    'OpenTony web: missing web/index.html under dist/web or ./web. Run `bun run build` (copies web/ into dist).',
  )
  process.exit(1)
}

function resolveObsidianVault(): string | null {
  const configured =
    process.env.OPENTONY_OBSIDIAN_VAULT ||
    process.env.OPENTONY_OBSIDIA_VAULT ||
    process.env.OBSIDIAN_VAULT
  const fallback = join(WEB_CWD, '.opentony', 'obsidian-vault')
  const resolved = resolve(configured || fallback)
  try {
    mkdirSync(resolved, { recursive: true })
    const indexPath = join(resolved, 'index.md')
    if (!existsSync(indexPath)) {
      writeFileSync(
        indexPath,
        [
          '# Project Index',
          '',
          'Este vault foi criado automaticamente pelo OpenTony Web.',
          '',
          '- Use esta nota como hub do projeto.',
        ].join('\n'),
        'utf8',
      )
    }
  } catch {
    console.warn(`[opentony-web] Falha ao preparar vault Obsidian: ${resolved}`)
    return null
  }
  return resolved
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.max(min, Math.min(max, Math.trunc(value)))
}

function loadObsidianWebSettings(): ObsidianWebSettings {
  const raw = getAppKvJson(OBSIDIAN_WEB_SETTINGS_NAMESPACE, OBSIDIAN_WEB_SETTINGS_KEY)
  if (!raw) return { ...DEFAULT_OBSIDIAN_WEB_SETTINGS }
  try {
    const parsed = JSON.parse(raw) as Partial<ObsidianWebSettings>
    return {
      autoContext:
        typeof parsed.autoContext === 'boolean'
          ? parsed.autoContext
          : DEFAULT_OBSIDIAN_WEB_SETTINGS.autoContext,
      topK: clampInt(parsed.topK, 1, 10, DEFAULT_OBSIDIAN_WEB_SETTINGS.topK),
      maxCharsPerNote: clampInt(
        parsed.maxCharsPerNote,
        200,
        5000,
        DEFAULT_OBSIDIAN_WEB_SETTINGS.maxCharsPerNote,
      ),
      allowModelNotes:
        typeof parsed.allowModelNotes === 'boolean'
          ? parsed.allowModelNotes
          : DEFAULT_OBSIDIAN_WEB_SETTINGS.allowModelNotes,
    }
  } catch {
    return { ...DEFAULT_OBSIDIAN_WEB_SETTINGS }
  }
}

function saveObsidianWebSettings(settings: ObsidianWebSettings): void {
  upsertAppKvJson(
    OBSIDIAN_WEB_SETTINGS_NAMESPACE,
    OBSIDIAN_WEB_SETTINGS_KEY,
    JSON.stringify(settings),
  )
}

function isPathInsideDir(root: string, candidate: string): boolean {
  const r = resolve(root) + sep
  const c = resolve(candidate)
  return c === resolve(root) || c.startsWith(r)
}

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

function serveStatic(req: IncomingMessage, res: ServerResponse): boolean {
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  let pathname = decodeURIComponent(url.pathname)
  if (pathname === '/') pathname = '/index.html'
  const rel = pathname.replace(/^\/+/, '')
  if (!rel || rel.includes('..')) {
    res.writeHead(400).end('Bad path')
    return true
  }
  const filePath = join(WEB_DIR, rel)
  if (!isPathInsideDir(WEB_DIR, filePath)) {
    res.writeHead(403).end('Forbidden')
    return true
  }
  if (!existsSync(filePath)) {
    return false
  }
  const ext = extname(filePath).toLowerCase()
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
  createReadStream(filePath).pipe(res)
  return true
}

async function readRequestJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim()
  if (!raw) return {}
  try {
    return JSON.parse(raw) as Record<string, unknown>
  } catch {
    return {}
  }
}

function setNoCacheJson(res: ServerResponse): void {
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader(
    'Cache-Control',
    'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
  )
  res.setHeader('Pragma', 'no-cache')
  res.setHeader('Expires', '0')
}

async function handleUiLocaleApi(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
): Promise<boolean> {
  if (pathname !== '/api/ui-locale') return false
  setNoCacheJson(res)

  if (req.method === 'GET') {
    const locale = normalizeUiLocale(
      process.env.OPENTONY_UI_LOCALE || getInitialSettings().uiLocale,
    )
    res.writeHead(200).end(JSON.stringify({ locale }))
    return true
  }

  if (req.method === 'POST') {
    const body = await readRequestJson(req)
    const locale = normalizeUiLocale(body.locale)
    const result = updateSettingsForSource('localSettings', {
      uiLocale: undefined,
    })
    if (result.error) {
      res.writeHead(500).end(JSON.stringify({ message: result.error.message }))
      return true
    }
    process.env.OPENTONY_UI_LOCALE = locale
    refreshUiLocaleFromSettings()
    res.writeHead(200).end(JSON.stringify({ locale }))
    return true
  }

  res.writeHead(405).end(JSON.stringify({ message: 'Method not allowed.' }))
  return true
}

function maskKey(apiKey: string): string {
  if (!apiKey) return 'sem-chave'
  if (apiKey.length <= 10) return `${apiKey.slice(0, 4)}...`
  return `${apiKey.slice(0, 6)}...${apiKey.slice(-4)}`
}

function defaultModelProviderEntryFromLegacyKey(
  apiKey: string,
  index: number,
): ModelProviderKeyEntry {
  const now = new Date().toISOString()
  return {
    id: `legacy-ollama-${index}-${randomUUID()}`,
    providerId: 'ollama',
    label: `Ollama ${index + 1}`,
    apiKey,
    baseUrl: 'https://ollama.com/v1',
    model: 'gpt-oss:120b',
    createdAt: now,
    updatedAt: now,
  }
}

function sanitizeModelProviderEntry(value: unknown): ModelProviderKeyEntry | null {
  if (!value || typeof value !== 'object') return null
  const raw = value as Record<string, unknown>
  const apiKey = typeof raw.apiKey === 'string' ? raw.apiKey.trim() : ''
  const providerId = typeof raw.providerId === 'string' ? raw.providerId.trim() : ''
  const baseUrl = typeof raw.baseUrl === 'string' ? raw.baseUrl.trim() : ''
  const model = typeof raw.model === 'string' ? raw.model.trim() : ''
  if (!providerId || !baseUrl || !model) return null
  const now = new Date().toISOString()
  return {
    id:
      typeof raw.id === 'string' && raw.id.trim()
        ? raw.id.trim()
        : `provider-${randomUUID()}`,
    providerId,
    label:
      typeof raw.label === 'string' && raw.label.trim()
        ? raw.label.trim()
        : providerId,
    apiKey,
    baseUrl,
    model,
    createdAt:
      typeof raw.createdAt === 'string' && raw.createdAt.trim()
        ? raw.createdAt.trim()
        : now,
    updatedAt:
      typeof raw.updatedAt === 'string' && raw.updatedAt.trim()
        ? raw.updatedAt.trim()
        : now,
  }
}

function parseModelProviderKeysJsonFromFile(filePath: string): ModelProviderKeyEntry[] {
  if (!existsSync(filePath)) return []
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8')) as {
      keys?: unknown
      entries?: unknown
    }
    if (Array.isArray(parsed.entries)) {
      return parsed.entries
        .map(sanitizeModelProviderEntry)
        .filter((entry): entry is ModelProviderKeyEntry => entry !== null)
    }
    if (Array.isArray(parsed.keys)) {
      return parsed.keys
        .map(item => (typeof item === 'string' ? item.trim() : ''))
        .filter(Boolean)
        .map((key, idx) => defaultModelProviderEntryFromLegacyKey(key, idx))
    }
    return []
  } catch {
    return []
  }
}

function loadEntriesFromModelProviderKeysSqlite(): ModelProviderKeyEntry[] {
  const raw = getAppKvJsonAt(
    getWebAppConfigSqlitePath(),
    APP_KV_NAMESPACE_MODEL_PROVIDER_KEYS,
    APP_KV_KEY_MODEL_PROVIDER_ENTRIES,
  )
  if (!raw?.trim()) {
    return []
  }
  try {
    const parsed = JSON.parse(raw) as { entries?: unknown }
    if (!Array.isArray(parsed.entries)) {
      return []
    }
    return parsed.entries
      .map(sanitizeModelProviderEntry)
      .filter((entry): entry is ModelProviderKeyEntry => entry !== null)
  } catch {
    return []
  }
}

function providerProfileToModelKeyEntry(profile: ProviderProfile): ModelProviderKeyEntry {
  const now = new Date().toISOString()
  return {
    id: profile.id,
    providerId: profile.provider === 'anthropic' ? 'anthropic' : 'openai-compatible',
    label: profile.name,
    apiKey: profile.apiKey?.trim() ?? '',
    baseUrl: profile.baseUrl,
    model: profile.model,
    createdAt: now,
    updatedAt: now,
  }
}

/** Unified profiles sourced from getProviderProfiles (which prioritizes SQLite). */
function listModelProviderEntriesForApi(): ModelProviderKeyEntry[] {
  return getProviderProfiles().map(providerProfileToModelKeyEntry)
}

function serializeModelProviderEntry(entry: ModelProviderKeyEntry) {
  return {
    id: entry.id,
    providerId: entry.providerId,
    label: entry.label,
    baseUrl: entry.baseUrl,
    model: entry.model,
    masked: maskKey(entry.apiKey),
    updatedAt: entry.updatedAt,
  }
}

/**
 * Migration: Move providers from the old model_provider_keys_v1 namespace
 * to the unified provider_profiles_v1 namespace.
 */
function migrateModelProviderKeysToUnifiedProfiles(): void {
  const legacyEntries = loadEntriesFromModelProviderKeysSqlite()
  if (legacyEntries.length === 0) return

  console.log(`[opentony-web] Migrando ${legacyEntries.length} provedores do namespace legado para o unificado...`)
  for (const entry of legacyEntries) {
    trySyncModelProviderKeyEntryToProviderProfiles(entry, { makeActiveOnCreate: false })
  }

  // Clear legacy namespace to prevent re-migration
  upsertAppKvJsonAt(
    getWebAppConfigSqlitePath(),
    APP_KV_NAMESPACE_MODEL_PROVIDER_KEYS,
    APP_KV_KEY_MODEL_PROVIDER_ENTRIES,
    JSON.stringify({ entries: [] }),
  )
}

/** Legacy migration from JSON to SQLite (now unified). */
function loadAndMigrateLegacyModelProviderKeys(): void {
  const legacyPath = getLegacyModelProviderKeysJsonPath()
  if (!existsSync(legacyPath)) return
  const legacy = parseModelProviderKeysJsonFromFile(legacyPath)
  if (legacy.length === 0) return

  console.log(`[opentony-web] Migrando provedores legados de ${legacyPath} para o SQLite unificado...`)
  for (const entry of legacy) {
    trySyncModelProviderKeyEntryToProviderProfiles(entry, { makeActiveOnCreate: false })
  }

  try {
    renameSync(legacyPath, `${legacyPath}.migrated-to-sqlite.bak`)
  } catch {
    // keep file if rename fails
  }
}

/** Synchronize all providers and ensure SQLite is up-to-date at startup. */
function bootstrapProviderProfiles(): void {
  console.log('[opentony-web] bootstrapProviderProfiles: starting provider synchronization')
  
  try {
    loadAndMigrateLegacyModelProviderKeys()
    migrateModelProviderKeysToUnifiedProfiles()
    console.log('[opentony-web] Provedores de modelo sincronizados com sucesso.')
  } catch (err) {
    console.warn('[opentony-web] Falha no bootstrap de provedores:', err)
  }
  
  // Log current state for debugging
  const profiles = getProviderProfiles()
  console.log(`[opentony-web] bootstrapProviderProfiles: current state - ${profiles.length} profiles loaded`)
  profiles.forEach(profile => {
    console.log(`[opentony-web] bootstrapProviderProfiles: profile - ${profile.name} (${profile.id})`)
  })
}

async function handleModelProviderKeysApi(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
): Promise<boolean> {
  const isLegacyOllamaRoute = pathname.startsWith('/api/ollama-keys')
  if (!pathname.startsWith('/api/model-provider-keys') && !isLegacyOllamaRoute) return false
  setNoCacheJson(res)

  if (
    req.method === 'GET' &&
    (pathname === '/api/model-provider-keys' || pathname === '/api/ollama-keys')
  ) {
    const entries = listModelProviderEntriesForApi()
    if (isLegacyOllamaRoute) {
      const legacy = entries
        .filter(entry => entry.providerId === 'ollama')
        .map((entry, idx) => ({ id: idx, masked: maskKey(entry.apiKey) }))
      res.writeHead(200).end(JSON.stringify({ keys: legacy }))
      return true
    }
    res.writeHead(200).end(JSON.stringify({ entries: entries.map(serializeModelProviderEntry) }))
    return true
  }

  if (
    req.method === 'POST' &&
    (pathname === '/api/model-provider-keys' || pathname === '/api/ollama-keys')
  ) {
    const body = await readRequestJson(req)
    const apiKey = typeof body.apiKey === 'string' ? body.apiKey.trim() : ''
    const providerId = isLegacyOllamaRoute
      ? 'ollama'
      : typeof body.providerId === 'string'
        ? body.providerId.trim()
        : ''
    const baseUrl = isLegacyOllamaRoute
      ? 'https://ollama.com/v1'
      : typeof body.baseUrl === 'string'
        ? body.baseUrl.trim()
        : ''
    const model = isLegacyOllamaRoute
      ? 'gpt-oss:120b'
      : typeof body.model === 'string'
        ? body.model.trim()
        : ''
    const label = isLegacyOllamaRoute
      ? 'Ollama'
      : typeof body.label === 'string'
        ? body.label.trim()
        : providerId
    if (!providerId || !baseUrl || !model) {
      res.writeHead(400).end(
        JSON.stringify({ message: 'providerId, baseUrl and model are required.' }),
      )
      return true
    }
    const entries = listModelProviderEntriesForApi()
    const duplicate = entries.find(
      entry =>
        entry.providerId === providerId &&
        entry.apiKey === apiKey &&
        entry.baseUrl === baseUrl &&
        entry.model === model,
    )
    if (duplicate) {
      res.writeHead(200).end(JSON.stringify({ message: 'Provedor ja cadastrado.' }))
      return true
    }

    const provider = webProviderIdToProfileProvider(providerId)
    const result = addProviderProfile({
      provider,
      name: label || providerId,
      baseUrl,
      model,
      apiKey: apiKey || undefined
    })

    if (!result) {
      res.writeHead(503).end(JSON.stringify({ message: 'Erro ao salvar provedor.' }))
      return true
    }

    res.writeHead(201).end(JSON.stringify({ message: 'Provedor cadastrado com sucesso.' }))
    return true
  }

  if (req.method === 'PUT' && pathname.startsWith('/api/model-provider-keys/')) {
    const rawId = pathname.slice('/api/model-provider-keys/'.length).split('?')[0]
    const id = decodeURIComponent(rawId || '').trim()
    if (!id) {
      res.writeHead(400).end(JSON.stringify({ message: 'id inválido na URL.' }))
      return true
    }
    const body = await readRequestJson(req)
    const profiles = getProviderProfiles()
    const existing = profiles.find(p => p.id === id)
    if (!existing) {
      res.writeHead(404).end(JSON.stringify({ message: 'Provedor nao encontrado.' }))
      return true
    }
    const providerId =
      typeof body.providerId === 'string' && body.providerId.trim()
        ? body.providerId.trim()
        : existing.provider
    const baseUrl =
      typeof body.baseUrl === 'string' && body.baseUrl.trim()
        ? body.baseUrl.trim()
        : existing.baseUrl
    const model =
      typeof body.model === 'string' && body.model.trim()
        ? body.model.trim()
        : existing.model
    const label =
      typeof body.label === 'string' && body.label.trim()
        ? body.label.trim()
        : existing.name
    const apiKeyFromBody = typeof body.apiKey === 'string' ? body.apiKey.trim() : ''
    const apiKey = apiKeyFromBody.length > 0 ? apiKeyFromBody : existing.apiKey

    const result = updateProviderProfile(id, {
      provider: webProviderIdToProfileProvider(String(providerId)),
      name: label,
      baseUrl,
      model,
      apiKey
    })

    if (!result) {
      res.writeHead(503).end(JSON.stringify({ message: 'Erro ao atualizar provedor.' }))
      return true
    }

    res.writeHead(200).end(JSON.stringify({ message: 'Provedor atualizado com sucesso.' }))
    return true
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/model-provider-keys/')) {
    const id = pathname.slice('/api/model-provider-keys/'.length)
    const profiles = getProviderProfiles()
    if (!profiles.some(p => p.id === id)) {
      res.writeHead(404).end(JSON.stringify({ message: 'Provedor nao encontrado.' }))
      return true
    }
    deleteProviderProfile(id)
    res.writeHead(200).end(JSON.stringify({ message: 'Provedor removido.' }))
    return true
  }

  if (req.method === 'DELETE' && pathname.startsWith('/api/ollama-keys/')) {
    const idText = pathname.slice('/api/ollama-keys/'.length)
    const id = Number(idText)
    const profiles = getProviderProfiles().filter(p => p.baseUrl.includes('ollama'))
    if (!Number.isInteger(id) || id < 0 || id >= profiles.length) {
      res.writeHead(404).end(JSON.stringify({ message: 'Chave nao encontrada.' }))
      return true
    }
    const target = profiles[id]
    if (!target) {
      res.writeHead(404).end(JSON.stringify({ message: 'Chave nao encontrada.' }))
      return true
    }
    deleteProviderProfile(target.id)
    res.writeHead(200).end(JSON.stringify({ message: 'Chave removida.' }))
    return true
  }

  res.writeHead(405).end(JSON.stringify({ message: 'Method not allowed.' }))
  return true
}


function buildUserStdinLine(text: string): string {
  return `${JSON.stringify({
    type: 'user',
    message: { role: 'user', content: text },
    parent_tool_use_id: null,
    session_id: sessionId || '',
  })}\n`
}

function extractAssistantText(message: unknown): string {
  if (!message || typeof message !== 'object') return ''
  const m = message as { content?: unknown }
  const c = m.content
  if (typeof c === 'string') return c
  if (!Array.isArray(c)) return ''
  const parts: string[] = []
  for (const block of c) {
    if (!block || typeof block !== 'object') continue
    const b = block as { type?: string; text?: string }
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text)
  }
  return parts.join('\n')
}

function extractStreamUiState(
  streamEvent: unknown,
): { type: 'assistant_state'; state: 'typing' | 'thinking'; content?: string } | null {
  if (!streamEvent || typeof streamEvent !== 'object') return null
  const event = streamEvent as Record<string, unknown>
  const eventType = typeof event.type === 'string' ? event.type : ''

  if (eventType === 'message_start' || eventType === 'message_delta') {
    return { type: 'assistant_state', state: 'typing' }
  }

  if (eventType === 'content_block_start') {
    const block =
      event.content_block && typeof event.content_block === 'object'
        ? (event.content_block as Record<string, unknown>)
        : null
    const blockType = typeof block?.type === 'string' ? block.type : ''
    if (blockType === 'thinking' || blockType === 'redacted_thinking') {
      return { type: 'assistant_state', state: 'thinking' }
    }
    if (blockType === 'text') {
      return { type: 'assistant_state', state: 'typing' }
    }
  }

  if (eventType === 'content_block_delta') {
    const delta =
      event.delta && typeof event.delta === 'object'
        ? (event.delta as Record<string, unknown>)
        : null
    const deltaType = typeof delta?.type === 'string' ? delta.type : ''

    const thinkingText =
      typeof delta?.thinking === 'string'
        ? delta.thinking
        : typeof delta?.reasoning_content === 'string'
          ? delta.reasoning_content
          : undefined
    if (
      deltaType.includes('thinking') ||
      deltaType.includes('reasoning') ||
      thinkingText
    ) {
      return {
        type: 'assistant_state',
        state: 'thinking',
        content: thinkingText,
      }
    }

    if (
      deltaType.includes('text') ||
      typeof delta?.text === 'string' ||
      typeof event.text === 'string'
    ) {
      return { type: 'assistant_state', state: 'typing' }
    }
  }

  return null
}

function mapStdoutToUi(msg: Record<string, unknown>): Record<string, unknown> | null {
  if (typeof msg.session_id === 'string' && msg.session_id) {
    sessionId = msg.session_id
  }

  switch (msg.type) {
    case 'streamlined_text':
      if (typeof msg.text === 'string' && msg.text.length > 0) {
        return { type: 'assistant', content: msg.text }
      }
      return null
    case 'assistant': {
      const text = extractAssistantText(msg.message)
      return text.length > 0 ? { type: 'assistant', content: text } : null
    }
    case 'result': {
      if (msg.subtype === 'success') {
        return { type: 'assistant_done' }
      }
      return {
        type: 'error',
        content: `result: ${String(msg.subtype ?? '')} ${JSON.stringify(msg).slice(0, 500)}`,
      }
    }
    case 'stream_event':
      return extractStreamUiState(msg.event)
    default:
      return null
  }
}

function extractSocketUserText(raw: unknown): string | null {
  if (typeof raw === 'string') return raw.trim() || null
  if (!raw || typeof raw !== 'object') return null
  const o = raw as Record<string, unknown>
  if (typeof o.content === 'string') return o.content.trim() || null
  const msg = o.message as Record<string, unknown> | undefined
  if (msg && typeof msg.content === 'string') return msg.content.trim() || null
  return null
}

function broadcast(io: Server, payload: Record<string, unknown>) {
  io.emit('message', payload)
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s
  return `${s.slice(0, max - 20)}\n… (${s.length} chars)`
}

function collectMarkdownFiles(root: string, maxFiles = 200): string[] {
  const out: string[] = []
  const stack = [root]
  while (stack.length > 0 && out.length < maxFiles) {
    const current = stack.pop()
    if (!current) continue
    let entries: string[] = []
    try {
      entries = readdirSync(current)
    } catch {
      continue
    }
    for (const entry of entries) {
      const full = join(current, entry)
      let stat
      try {
        stat = statSync(full)
      } catch {
        continue
      }
      if (stat.isDirectory()) {
        if (entry.startsWith('.')) continue
        stack.push(full)
        continue
      }
      if (stat.isFile() && full.toLowerCase().endsWith('.md')) {
        out.push(full)
        if (out.length >= maxFiles) break
      }
    }
  }
  return out
}

function stripWikiLinkTarget(raw: string): string {
  // [[note#heading|alias]] -> note
  const noAlias = raw.split('|', 1)[0] ?? raw
  const noHeading = noAlias.split('#', 1)[0] ?? noAlias
  return noHeading.trim()
}

function normalizeWikiTarget(target: string): string {
  const trimmed = target.trim().replace(/\\/g, '/')
  if (!trimmed) return ''
  return trimmed.toLowerCase().endsWith('.md') ? trimmed : `${trimmed}.md`
}

function parseObsidianWikiLinks(content: string): string[] {
  const links: string[] = []
  const regex = /\[\[([^\]]+)\]\]/g
  let match: RegExpExecArray | null = null
  while ((match = regex.exec(content)) !== null) {
    const raw = match[1]
    if (!raw) continue
    const target = stripWikiLinkTarget(raw)
    if (!target) continue
    links.push(normalizeWikiTarget(target))
  }
  return links
}

function tokenizeForRelevance(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9\u00c0-\u024f]+/i)
    .map(token => token.trim())
    .filter(token => token.length >= 3)
}

function basenameNoExt(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  const last = normalized.split('/').pop() ?? normalized
  return last.toLowerCase().replace(/\.md$/i, '')
}

type ObsidianGraphNode = {
  id: string
  label: string
  degree: number
  incoming: number
  outgoing: number
}
type ObsidianGraphEdge = { source: string; target: string }

function resolveVaultNotePath(relPath: string): string | null {
  if (!OBSIDIAN_VAULT) return null
  const clean = relPath.trim().replace(/\\/g, '/').replace(/^\/+/, '')
  if (!clean) return null
  const withExt = clean.toLowerCase().endsWith('.md') ? clean : `${clean}.md`
  const target = resolve(OBSIDIAN_VAULT, withExt)
  if (!isPathInsideDir(OBSIDIAN_VAULT, target)) return null
  return target
}

function resolveExistingVaultNotePath(relPath: string): { abs: string; rel: string } | null {
  if (!OBSIDIAN_VAULT) return null
  const directAbs = resolveVaultNotePath(relPath)
  if (directAbs && existsSync(directAbs)) {
    return {
      abs: directAbs,
      rel: directAbs.slice(OBSIDIAN_VAULT.length + 1).replace(/\\/g, '/'),
    }
  }
  const all = collectMarkdownFiles(OBSIDIAN_VAULT, 5000).map(file =>
    file.slice(OBSIDIAN_VAULT.length + 1).replace(/\\/g, '/'),
  )
  const normalized = normalizeWikiTarget(relPath)
  const exact = all.find(item => item.toLowerCase() === normalized.toLowerCase())
  if (exact) {
    const abs = resolve(OBSIDIAN_VAULT, exact)
    return { abs, rel: exact }
  }
  const base = basenameNoExt(relPath)
  const byBase = all.find(item => basenameNoExt(item) === base)
  if (!byBase) return null
  return { abs: resolve(OBSIDIAN_VAULT, byBase), rel: byBase }
}

function buildObsidianGraph(maxFiles = 500): {
  ok: boolean
  nodes: ObsidianGraphNode[]
  edges: ObsidianGraphEdge[]
  meta?: {
    totalNotes: number
    totalLinks: number
    focus?: string
    depth?: number
    localOnly?: boolean
  }
  error?: string
} {
  if (!OBSIDIAN_VAULT) {
    return {
      ok: false,
      nodes: [],
      edges: [],
      error:
        'Obsidian integration not configured. Set OPENTONY_OBSIDIAN_VAULT to your vault path.',
    }
  }

  const files = collectMarkdownFiles(OBSIDIAN_VAULT, Math.max(1, Math.min(maxFiles, 2000)))
  const relFiles = files.map(file => file.slice(OBSIDIAN_VAULT.length + 1).replace(/\\/g, '/'))
  const fileSet = new Set(relFiles.map(f => f.toLowerCase()))
  const byBasename = new Map<string, string>()
  for (const rel of relFiles) {
    const key = basenameNoExt(rel)
    if (!byBasename.has(key)) {
      byBasename.set(key, rel)
    }
  }

  const degree = new Map<string, number>()
  const incoming = new Map<string, number>()
  const outgoing = new Map<string, number>()
  const edgeSet = new Set<string>()
  for (const rel of relFiles) {
    degree.set(rel, 0)
    incoming.set(rel, 0)
    outgoing.set(rel, 0)
  }

  for (let i = 0; i < files.length; i++) {
    const abs = files[i]
    const src = relFiles[i]
    if (!abs || !src) continue
    let content = ''
    try {
      content = readFileSync(abs, 'utf8')
    } catch {
      continue
    }
    const rawTargets = parseObsidianWikiLinks(content)
    for (const targetRaw of rawTargets) {
      let target = targetRaw.replace(/^\/+/, '')
      if (!target) continue
      if (!fileSet.has(target.toLowerCase())) {
        const fallback = byBasename.get(basenameNoExt(target))
        if (!fallback) continue
        target = fallback
      } else {
        target = relFiles.find(r => r.toLowerCase() === target.toLowerCase()) ?? target
      }
      if (target === src) continue
      const key =
        src.toLowerCase() < target.toLowerCase()
          ? `${src}::${target}`
          : `${target}::${src}`
      if (edgeSet.has(key)) continue
      edgeSet.add(key)
      degree.set(src, (degree.get(src) ?? 0) + 1)
      degree.set(target, (degree.get(target) ?? 0) + 1)
      outgoing.set(src, (outgoing.get(src) ?? 0) + 1)
      incoming.set(target, (incoming.get(target) ?? 0) + 1)
    }
  }

  const nodes = relFiles.map(rel => ({
    id: rel,
    label: rel.replace(/\.md$/i, ''),
    degree: degree.get(rel) ?? 0,
    incoming: incoming.get(rel) ?? 0,
    outgoing: outgoing.get(rel) ?? 0,
  }))
  const edges = Array.from(edgeSet).map(pair => {
    const [a, b] = pair.split('::')
    return { source: a ?? '', target: b ?? '' }
  })
  return {
    ok: true,
    nodes,
    edges,
    meta: {
      totalNotes: relFiles.length,
      totalLinks: edges.length,
    },
  }
}

function suggestObsidianContext(
  userText: string,
  options?: { topK?: number; maxCharsPerNote?: number; maxFiles?: number },
): {
  ok: boolean
  items: Array<{ path: string; score: number; excerpt: string }>
  error?: string
} {
  if (!OBSIDIAN_VAULT) {
    return {
      ok: false,
      items: [],
      error:
        'Obsidian integration not configured. Set OPENTONY_OBSIDIAN_VAULT to your vault path.',
    }
  }
  const query = userText.trim()
  if (!query) return { ok: true, items: [] }
  const graph = buildObsidianGraph(options?.maxFiles ?? 1200)
  if (!graph.ok) {
    return { ok: false, items: [], error: graph.error }
  }
  const keywords = tokenizeForRelevance(query)
  if (keywords.length === 0) return { ok: true, items: [] }

  const byPath = new Map(
    graph.nodes.map(node => [
      node.id,
      { degree: node.degree, incoming: node.incoming, outgoing: node.outgoing },
    ]),
  )

  const files = collectMarkdownFiles(OBSIDIAN_VAULT, options?.maxFiles ?? 1200)
  const scored: Array<{ path: string; score: number; excerpt: string }> = []
  for (const abs of files) {
    const rel = abs.slice(OBSIDIAN_VAULT.length + 1).replace(/\\/g, '/')
    let content = ''
    try {
      content = readFileSync(abs, 'utf8')
    } catch {
      continue
    }
    const contentLower = content.toLowerCase()
    const tokenHits = keywords.reduce(
      (acc, token) => (contentLower.includes(token) ? acc + 1 : acc),
      0,
    )
    if (tokenHits === 0) continue
    const topology = byPath.get(rel) ?? { degree: 0, incoming: 0, outgoing: 0 }
    const score =
      tokenHits * 4 + topology.incoming * 0.35 + topology.degree * 0.15 + topology.outgoing * 0.05
    const maxChars = options?.maxCharsPerNote ?? 1200
    scored.push({
      path: rel,
      score,
      excerpt: truncate(content, maxChars),
    })
  }
  scored.sort((a, b) => b.score - a.score)
  return { ok: true, items: scored.slice(0, options?.topK ?? 3) }
}

function buildAutoContextBlock(
  userText: string,
  settings: ObsidianWebSettings,
): { enrichedText: string; usedPaths: string[] } {
  const languageProtocol = [
    '',
    '### Response language',
    'Always respond in English, in a direct and clear manner.',
  ].join('\n')
  const modelNoteProtocol = settings.allowModelNotes
    ? [
        '',
        '### Obsidian note protocol',
        'If useful for organizing work, you can create notes by emitting this EXACT block:',
        '```obsidian_note',
        'path: optional/note.md',
        '# Title',
        'content...',
        '```',
        'If you omit `path`, the system saves to `auto/` automatically.',
      ].join('\n')
    : ''
  if (!settings.autoContext) {
    return {
      enrichedText: `${userText}${languageProtocol}${modelNoteProtocol ? `\n${modelNoteProtocol}` : ''}`,
      usedPaths: [],
    }
  }
  const suggestions = suggestObsidianContext(userText, {
    topK: settings.topK,
    maxCharsPerNote: settings.maxCharsPerNote,
  })
  if (!suggestions.ok || suggestions.items.length === 0) {
    return {
      enrichedText: `${userText}${languageProtocol}${modelNoteProtocol ? `\n${modelNoteProtocol}` : ''}`,
      usedPaths: [],
    }
  }
  const memoryHeader = [
    '### Obsidian memory context (auto)',
    'Use as factual context to answer better.',
    ...suggestions.items.map(
      item =>
        `\n[${item.path}] (score ${item.score.toFixed(2)})\n${item.excerpt}`,
    ),
    '\n---\n',
  ].join('\n')
  return {
    enrichedText: `${memoryHeader}\n${userText}${languageProtocol}${modelNoteProtocol ? `\n${modelNoteProtocol}` : ''}`,
    usedPaths: suggestions.items.map(item => item.path),
  }
}

type ParsedModelNote = { path?: string; content: string }

function parseModelGeneratedNotes(text: string): { cleanedText: string; notes: ParsedModelNote[] } {
  const notes: ParsedModelNote[] = []
  let cleanedText = text
  const fencedRe = /```obsidian_note\s*\n([\s\S]*?)```/gi
  cleanedText = cleanedText.replace(fencedRe, (_whole, body: string) => {
    const trimmed = body.trim()
    if (!trimmed) return ''
    const lines = trimmed.split('\n')
    const firstLine = lines[0]?.trim() ?? ''
    let path: string | undefined
    let contentLines = lines
    const matchPath = firstLine.match(/^path\s*:\s*(.+)$/i)
    if (matchPath) {
      path = matchPath[1]?.trim()
      contentLines = lines.slice(1)
    }
    const content = contentLines.join('\n').trim()
    if (content) notes.push({ path, content })
    return ''
  })
  const tagRe = /<obsidian_note(?:\s+path="([^"]*)")?\s*>([\s\S]*?)<\/obsidian_note>/gi
  cleanedText = cleanedText.replace(tagRe, (_whole, pathRaw: string | undefined, body: string) => {
    const content = body.trim()
    if (content) notes.push({ path: pathRaw?.trim(), content })
    return ''
  })
  return { cleanedText: cleanedText.trim(), notes }
}

function tryHandleObsidianCommand(
  socket: { emit: (event: 'message', payload: Record<string, unknown>) => void },
  text: string,
): boolean {
  const trimmed = text.trim()
  if (!trimmed.toLowerCase().startsWith('/obsidian')) return false

  if (!OBSIDIAN_VAULT) {
    socket.emit('message', {
      type: 'error',
      content:
        'Obsidian integration not configured. Set OPENTONY_OBSIDIAN_VAULT to your vault path.',
    })
    return true
  }

  const rest = trimmed.slice('/obsidian'.length).trim()
  if (!rest || rest === 'help') {
    socket.emit('message', {
      type: 'assistant',
      content:
        [
          '### Obsidian connected',
          `Vault: \`${OBSIDIAN_VAULT}\``,
          '',
          'Commands:',
          '- `/obsidian list [limit]`',
          '- `/obsidian open <path.md>`',
          '- `/obsidian search <term>`',
          '',
          'Example: `/obsidian open Projects/roadmap.md`',
        ].join('\n'),
    })
    return true
  }

  const [actionRaw, ...args] = rest.split(/\s+/)
  const action = actionRaw.toLowerCase()

  if (action === 'list') {
    const requested = parseInt(args[0] || '20', 10)
    const limit = Number.isFinite(requested)
      ? Math.max(1, Math.min(100, requested))
      : 20
    const files = collectMarkdownFiles(OBSIDIAN_VAULT, 500)
    const rel = files.map(file => file.slice(OBSIDIAN_VAULT.length + 1))
    const shown = rel.slice(0, limit)
    socket.emit('message', {
      type: 'assistant',
      content:
        shown.length === 0
          ? 'No Markdown notes found in vault.'
          : [
              `### Obsidian Notes (${Math.min(limit, shown.length)}/${rel.length})`,
              ...shown.map(file => `- \`${file}\``),
            ].join('\n'),
    })
    return true
  }

  if (action === 'open') {
    const rel = args.join(' ').trim()
    if (!rel) {
      socket.emit('message', {
        type: 'error',
        content: 'Use: `/obsidian open <path.md>`',
      })
      return true
    }
    const target = resolve(OBSIDIAN_VAULT, rel)
    if (!isPathInsideDir(OBSIDIAN_VAULT, target) || !existsSync(target)) {
      socket.emit('message', {
        type: 'error',
        content: `Note not found: \`${rel}\``,
      })
      return true
    }
    const content = readFileSync(target, 'utf8')
    const preview = truncate(content, 10_000)
    socket.emit('message', {
      type: 'assistant',
      content: [`### ${rel}`, '', '```md', preview, '```'].join('\n'),
    })
    return true
  }

  if (action === 'search') {
    const query = args.join(' ').trim().toLowerCase()
    if (!query) {
      socket.emit('message', {
        type: 'error',
        content: 'Use: `/obsidian search <term>`',
      })
      return true
    }
    const files = collectMarkdownFiles(OBSIDIAN_VAULT, 500)
    const hits: string[] = []
    for (const file of files) {
      if (hits.length >= 20) break
      let content = ''
      try {
        content = readFileSync(file, 'utf8').toLowerCase()
      } catch {
        continue
      }
      if (content.includes(query)) {
        hits.push(file.slice(OBSIDIAN_VAULT.length + 1))
      }
    }
    socket.emit('message', {
      type: 'assistant',
      content:
        hits.length === 0
          ? `No notes found for: \`${query}\``
          : [`### Obsidian Search: "${query}"`, ...hits.map(file => `- \`${file}\``)].join(
              '\n',
            ),
    })
    return true
  }

  socket.emit('message', {
    type: 'error',
    content: 'Comando Obsidian inválido. Use `/obsidian help`.',
  })
  return true
}

function listObsidianNotes(limit = 200): { ok: boolean; items: string[]; error?: string } {
  if (!OBSIDIAN_VAULT) {
    return {
      ok: false,
      items: [],
      error:
        'Obsidian integration not configured. Set OPENTONY_OBSIDIAN_VAULT to your vault path.',
    }
  }
  const files = collectMarkdownFiles(OBSIDIAN_VAULT, Math.max(1, Math.min(1000, limit)))
  return {
    ok: true,
    items: files.map(file => file.slice(OBSIDIAN_VAULT.length + 1)).sort((a, b) => a.localeCompare(b)),
  }
}

function readObsidianNote(
  relPath: string,
  maxChars = 15_000,
): { ok: boolean; path?: string; content?: string; error?: string } {
  if (!OBSIDIAN_VAULT) {
    return {
      ok: false,
      error:
        'Integração Obsidian não configurada. Defina OPENTONY_OBSIDIAN_VAULT com o caminho do seu vault.',
    }
  }
  const resolved = resolveExistingVaultNotePath(relPath)
  if (!resolved) return { ok: false, error: `Note not found: ${relPath}` }
  try {
    const content = readFileSync(resolved.abs, 'utf8')
    return { ok: true, path: resolved.rel, content: truncate(content, maxChars) }
  } catch (error) {
    return {
      ok: false,
      error: `Failed to read note: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

function suggestNotePathFromContent(content: string): string {
  const headingMatch = content.match(/^#\s+(.+)$/m)
  const baseRaw = (headingMatch?.[1] || 'nota').trim().toLowerCase()
  const slug = baseRaw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || 'nota'
  const now = new Date()
  const yyyy = now.getFullYear()
  const mm = String(now.getMonth() + 1).padStart(2, '0')
  const dd = String(now.getDate()).padStart(2, '0')
  const hh = String(now.getHours()).padStart(2, '0')
  const min = String(now.getMinutes()).padStart(2, '0')
  const ss = String(now.getSeconds()).padStart(2, '0')
  return `auto/${yyyy}-${mm}-${dd}/${slug}-${hh}${min}${ss}.md`
}

function saveObsidianNote(input: {
  relPath?: string
  content: string
}): { ok: boolean; path?: string; error?: string } {
  if (!OBSIDIAN_VAULT) {
    return {
      ok: false,
      error:
        'Obsidian integration not configured. Set OPENTONY_OBSIDIAN_VAULT to your vault path.',
    }
  }
  const path = input.relPath && input.relPath.trim() ? input.relPath : suggestNotePathFromContent(input.content)
  const target = resolveVaultNotePath(path)
  if (!target) return { ok: false, error: 'Invalid path for note.' }
  try {
    mkdirSync(dirname(target), { recursive: true })
    writeFileSync(target, input.content, 'utf8')
    return {
      ok: true,
      path: target.slice(OBSIDIAN_VAULT.length + 1).replace(/\\/g, '/'),
    }
  } catch (error) {
    return {
      ok: false,
      error: `Failed to save note: ${error instanceof Error ? error.message : String(error)}`,
    }
  }
}

function buildLocalObsidianGraph(input: {
  maxFiles: number
  focus: string
  depth: number
  localOnly: boolean
}): ReturnType<typeof buildObsidianGraph> {
  const full = buildObsidianGraph(input.maxFiles)
  if (!full.ok || !full.meta) return full
  if (!input.localOnly) {
    full.meta.focus = input.focus
    full.meta.depth = input.depth
    full.meta.localOnly = false
    return full
  }
  const focus = resolveExistingVaultNotePath(input.focus)?.rel ?? input.focus
  const focusNode = full.nodes.find(node => node.id === focus)
  if (!focusNode) {
    return {
      ok: false,
      nodes: [],
      edges: [],
      error: `Focus note not found for Local Graph: ${input.focus}`,
    }
  }
  const neighbors = new Map<string, Set<string>>()
  for (const node of full.nodes) neighbors.set(node.id, new Set())
  for (const edge of full.edges) {
    neighbors.get(edge.source)?.add(edge.target)
    neighbors.get(edge.target)?.add(edge.source)
  }
  const visited = new Set<string>([focusNode.id])
  let frontier = new Set<string>([focusNode.id])
  const maxDepth = Math.max(1, Math.min(5, input.depth))
  for (let step = 0; step < maxDepth; step++) {
    const next = new Set<string>()
    for (const node of frontier) {
      for (const neigh of neighbors.get(node) ?? []) {
        if (!visited.has(neigh)) {
          visited.add(neigh)
          next.add(neigh)
        }
      }
    }
    frontier = next
    if (frontier.size === 0) break
  }
  const nodes = full.nodes.filter(node => visited.has(node.id))
  const nodeSet = new Set(nodes.map(node => node.id))
  const edges = full.edges.filter(
    edge => nodeSet.has(edge.source) && nodeSet.has(edge.target),
  )
  return {
    ok: true,
    nodes,
    edges,
    meta: {
      ...full.meta,
      focus: focusNode.id,
      depth: maxDepth,
      localOnly: true,
    },
  }
}

async function telegramApiViaCurl<T>(method: string, body?: Record<string, unknown>): Promise<T> {
  const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`
  let maxTimeSeconds = 20
  if (method === 'getUpdates') {
    const requested = typeof body?.timeout === 'number' ? body.timeout : 50
    maxTimeSeconds = Math.max(70, Math.ceil(requested) + 15)
  }
  const args = ['--silent', '--show-error', '--max-time', String(maxTimeSeconds)]
  if (body) {
    args.push(
      '--request',
      'POST',
      '--header',
      'Content-Type: application/json',
      '--data',
      JSON.stringify(body),
    )
  }
  args.push(url)
  const { stdout } = await execFileAsync('curl', args, { maxBuffer: 2 * 1024 * 1024 })
  return JSON.parse(stdout) as T
}

async function telegramApi<T>(method: string, body?: Record<string, unknown>): Promise<T> {
  const url = `https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/${method}`
  try {
    const res = await fetch(url, {
      method: body ? 'POST' : 'GET',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    })
    return (await res.json()) as T
  } catch {
    return telegramApiViaCurl<T>(method, body)
  }
}

async function sendTelegramMessage(chatId: number, text: string) {
  if (!TELEGRAM_BOT_TOKEN) return
  await telegramApi('sendMessage', {
    chat_id: chatId,
    text: truncate(text, 4090),
    parse_mode: undefined,
  })
}

function isTelegramChatAllowed(chatId: number): boolean {
  if (TELEGRAM_ALLOWED.length === 0) {
    if (!telegramWarnedOpen) {
      console.warn(
        '[opentony-web] TELEGRAM_ALLOWED_CHAT_IDS is unset — any user who messages your bot can run prompts in this project. Set TELEGRAM_ALLOWED_CHAT_IDS to your numeric chat id.',
      )
      telegramWarnedOpen = true
    }
    return true
  }
  return TELEGRAM_ALLOWED.includes(String(chatId))
}

async function handleTelegramMessage(chatId: number, text: string, io: Server) {
  const trimmed = text.trim()
  if (!trimmed) return

  if (trimmed === '/start') {
    await sendTelegramMessage(
      chatId,
      `OpenTony web relay\n\nSeu chat id: \`${chatId}\`\n\nAdicione no servidor:\nTELEGRAM_ALLOWED_CHAT_IDS=${chatId}\n\nEnvie um prompt de código na sequência — roda em:\n${WEB_CWD}`,
    )
    return
  }

  if (!isTelegramChatAllowed(chatId)) {
    await sendTelegramMessage(
      chatId,
      'Chat não autorizado. Defina TELEGRAM_ALLOWED_CHAT_IDS no ambiente do servidor com o seu chat id.',
    )
    return
  }

  if (!opentonyProcess?.stdin) {
    startOpenTony(io)
    await new Promise(r => setTimeout(r, 900))
  }
  if (!opentonyProcess?.stdin) {
    await sendTelegramMessage(
      chatId,
      'Não foi possível iniciar o OpenTony CLI. Rode `bun run build` e verifique os logs do servidor.',
    )
    return
  }

  pendingTelegramChatId = chatId
  await sendTelegramMessage(chatId, 'Recebido — executando no projeto…')
  opentonyProcess.stdin.write(buildUserStdinLine(trimmed))
  broadcast(io, { type: 'system', content: `[Telegram ${chatId}] ${trimmed}` })
}

async function telegramPollLoop(io: Server) {
  if (!TELEGRAM_BOT_TOKEN) return
  console.log('[opentony-web] Telegram bot ativo (long polling).')
  for (;;) {
    try {
      const data = await telegramApi<{
        ok?: boolean
        result?: Array<{
          update_id: number
          message?: { chat: { id: number }; text?: string }
        }>
      }>('getUpdates', {
        offset: telegramOffset,
        timeout: 50,
        allowed_updates: ['message'],
      })
      if (!data.ok || !data.result) {
        await new Promise(r => setTimeout(r, 2000))
        continue
      }
      for (const u of data.result) {
        telegramOffset = u.update_id + 1
        const m = u.message
        if (m?.text !== undefined && m.chat?.id !== undefined) {
          await handleTelegramMessage(m.chat.id, m.text, io)
        }
      }
    } catch (e) {
      console.error('[opentony-web] Telegram poll error:', e)
      await new Promise(r => setTimeout(r, 4000))
    }
  }
}

function listLanUrls(): string[] {
  return listLanAddresses().map(address => `http://${address}:${PORT}`)
}

function listLanAddresses(): string[] {
  const nets = networkInterfaces()
  const seen = new Set<string>()
  const out: string[] = []
  for (const list of Object.values(nets)) {
    if (!list) continue
    for (const iface of list) {
      if (iface.family !== 'IPv4' || iface.internal) continue
      if (seen.has(iface.address)) continue
      seen.add(iface.address)
      out.push(iface.address)
    }
  }
  return out
}

function buildDiscoveryPayload(): DiscoveryPayload {
  const webUrls = listLanUrls()
  return {
    type: 'opentony_discovery',
    protocolVersion: DISCOVERY_PROTOCOL_VERSION,
    instanceId: DISCOVERY_INSTANCE_ID,
    instanceName: DISCOVERY_INSTANCE_NAME,
    hostname: hostname(),
    cwd: WEB_CWD,
    host: HOST,
    port: PORT,
    webUrls,
    apiBaseUrl: webUrls[0] || `http://${HOST === '0.0.0.0' ? '127.0.0.1' : HOST}:${PORT}`,
    discoveryPort: DISCOVERY_PORT,
    transport: {
      kind: 'socket.io',
      path: '/socket.io',
    },
    events: {
      start: 'start',
      stop: 'stop',
      restart: 'restart',
      userMessage: 'message',
      serverMessage: 'message',
      exit: 'exit',
    },
    capabilities: {
      chat: true,
      obsidian: OBSIDIAN_VAULT !== null,
      modelProviders: true,
    },
  }
}

function isDiscoveryProbe(raw: string): boolean {
  const trimmed = raw.trim()
  if (!trimmed) return false
  if (trimmed === DISCOVERY_QUERY_TEXT) return true
  try {
    const parsed = JSON.parse(trimmed) as { type?: unknown; protocolVersion?: unknown }
    return (
      parsed.type === 'opentony_discover' &&
      (parsed.protocolVersion === undefined ||
        parsed.protocolVersion === DISCOVERY_PROTOCOL_VERSION)
    )
  } catch {
    return false
  }
}

function sendDiscoveryResponse(socket: DgramSocket, rinfo: RemoteInfo): void {
  const payload = Buffer.from(JSON.stringify(buildDiscoveryPayload()), 'utf8')
  socket.send(payload, rinfo.port, rinfo.address, error => {
    if (error) {
      console.warn('[opentony-web] Falha ao responder discovery UDP:', error.message)
    }
  })
}

function startLanDiscovery(): void {
  if (!DISCOVERY_ENABLED || discoverySocket) return
  const socket = createSocket('udp4')
  discoverySocket = socket

  socket.on('error', error => {
    console.warn('[opentony-web] Discovery UDP error:', error.message)
  })

  socket.on('message', (msg, rinfo) => {
    const raw = msg.toString('utf8')
    if (!isDiscoveryProbe(raw)) return
    sendDiscoveryResponse(socket, rinfo)
  })

  socket.bind(DISCOVERY_PORT, '0.0.0.0', () => {
    try {
      socket.setBroadcast(true)
    } catch (error) {
      console.warn(
        '[opentony-web] Não foi possível habilitar UDP broadcast:',
        error instanceof Error ? error.message : String(error),
      )
    }
    console.log(
      `[opentony-web] Discovery UDP ativo em 0.0.0.0:${DISCOVERY_PORT} (${DISCOVERY_QUERY_TEXT})`,
    )
  })
}

function stopLanDiscovery(): void {
  if (!discoverySocket) return
  const socket = discoverySocket
  discoverySocket = null
  socket.close()
}

function handleDiscoveryApi(
  req: IncomingMessage,
  res: ServerResponse,
  pathname: string,
): boolean {
  if (req.method !== 'GET' || pathname !== '/api/discovery') return false
  setNoCacheJson(res)
  res.writeHead(200)
  res.end(JSON.stringify(buildDiscoveryPayload()))
  return true
}

function flushPendingSocketInputs() {
  if (!opentonyProcess?.stdin) return
  while (pendingSocketInputs.length > 0) {
    const text = pendingSocketInputs.shift()
    if (!text) continue
    opentonyProcess.stdin.write(buildUserStdinLine(text))
  }
}

function startOpenTony(io: Server) {
  if (opentonyProcess) {
    if (opentonyProcess.pid) {
      expectedExitPids.add(opentonyProcess.pid)
    }
    opentonyProcess.kill('SIGTERM')
    opentonyProcess = null
  }
  sessionId = ''
  messageBuffer = ''

  const env = {
    ...process.env,
    CLAUDE_CONFIG_DIR: process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.opentony'),
  }

  const child = spawn(process.execPath, [CLI_PATH, '--print', '--verbose', '--input-format=stream-json', '--output-format=stream-json', '--include-partial-messages', '--permission-mode', 'acceptEdits'], {
    cwd: WEB_CWD,
    env,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  opentonyProcess = child

  child.stdout.setEncoding('utf8')
  child.stderr.setEncoding('utf8')

  child.stdout.on('data', (chunk: string) => {
    messageBuffer += chunk
    const lines = messageBuffer.split('\n')
    messageBuffer = lines.pop() || ''

    for (const line of lines) {
      const trimmed = line.trim()
      if (!trimmed) continue
      let msg: Record<string, unknown>
      try {
        msg = JSON.parse(trimmed) as Record<string, unknown>
      } catch {
        console.error('[opentony-web] non-JSON stdout line:', trimmed.slice(0, 200))
        continue
      }

      const ui = mapStdoutToUi(msg)
      if (ui) {
        if (ui.type === 'assistant' && typeof ui.content === 'string') {
          const parsed = parseModelGeneratedNotes(ui.content)
          if (parsed.notes.length > 0) {
            const savedPaths: string[] = []
            for (const note of parsed.notes) {
              const saved = saveObsidianNote({
                relPath: note.path,
                content: note.content,
              })
              if (saved.ok && saved.path) {
                savedPaths.push(saved.path)
              }
            }
            if (savedPaths.length > 0) {
              socketBroadcastObsidianRefresh(io)
              broadcast(io, {
                type: 'system',
                content: `Notas criadas automaticamente pelo modelo: ${savedPaths
                  .map(path => `\`${path}\``)
                  .join(', ')}`,
              })
            }
          }
          if (parsed.cleanedText) {
            broadcast(io, { ...ui, content: parsed.cleanedText })
          }
        } else {
          broadcast(io, ui)
        }
      }

      if (msg.type === 'result' && pendingTelegramChatId !== null) {
        const chat = pendingTelegramChatId
        pendingTelegramChatId = null
        const body =
          msg.subtype === 'success' && typeof msg.result === 'string'
            ? msg.result
            : `Fim do turno: ${String(msg.subtype ?? '')}`
        void sendTelegramMessage(chat, body)
      }
    }
  })

  child.stderr.on('data', (chunk: string) => {
    const t = chunk.trim()
    if (!t) return
    if (/^\(node:\d+\)|^DeprecationWarning|^ExperimentalWarning/i.test(t)) return
    console.error('[opentony-web] CLI stderr:', t)
    broadcast(io, { type: 'error', content: t })
  })

  child.on('exit', code => {
    const pid = child.pid
    const expected = pid !== undefined && expectedExitPids.has(pid)
    if (pid !== undefined) {
      expectedExitPids.delete(pid)
    }

    // When a previous process is intentionally terminated during restart/tab
    // reconnect, ignore its exit event and preserve the active process handle.
    if (expected) {
      console.log(`[opentony-web] CLI exited (expected) code ${code}`)
      if (opentonyProcess === child) {
        opentonyProcess = null
      }
      return
    }

    console.log(`[opentony-web] CLI exited code ${code}`)
    broadcast(io, {
      type: 'error',
      content: `CLI encerrou (código ${code}). Use reiniciar na UI.`,
    })
    io.emit('exit', code)
    if (opentonyProcess === child) {
      opentonyProcess = null
    }
  })

  child.on('error', err => {
    console.error('[opentony-web] spawn error:', err)
    broadcast(io, { type: 'error', content: String(err.message) })
  })

  setTimeout(() => {
    broadcast(io, { type: 'status', content: 'ready' })
    flushPendingSocketInputs()
  }, 400)
}

function socketBroadcastObsidianRefresh(io: Server): void {
  const list = listObsidianNotes(500)
  if (list.ok) {
    io.emit('message', { type: 'obsidian_list', ...list })
  }
  const graph = buildObsidianGraph(1200)
  if (graph.ok) {
    io.emit('message', { type: 'obsidian_graph', ...graph })
  }
}

const httpServer = createServer(async (req, res) => {
  const url = new URL(req.url || '/', 'http://127.0.0.1')
  if (await handleUiLocaleApi(req, res, url.pathname)) return
  if (await handleModelProviderKeysApi(req, res, url.pathname)) return
  if (handleDiscoveryApi(req, res, url.pathname)) return
  if (req.method === 'GET' && serveStatic(req, res)) return
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
  res.end('Not found')
})

const io = new Server(httpServer, {
  cors: { origin: '*', methods: ['GET', 'POST'] },
})

io.on('connection', socket => {
  console.log('[opentony-web] browser connected')
  let obsidianSettings = loadObsidianWebSettings()

  socket.on('start', () => {
    startOpenTony(io)
    socket.emit('message', { type: 'obsidian_settings', settings: obsidianSettings })
  })

  socket.on('restart', () => {
    startOpenTony(io)
  })

  socket.on('stop', () => {
    if (!opentonyProcess) {
      socket.emit('message', {
        type: 'system',
        content: 'Nenhuma geração em andamento para interromper.',
      })
      return
    }
    broadcast(io, { type: 'assistant_done' })
    broadcast(io, {
      type: 'system',
      content: 'Geração interrompida. Sessão reiniciada.',
    })
    startOpenTony(io)
  })

  socket.on('obsidian:settings:get', () => {
    socket.emit('message', { type: 'obsidian_settings', settings: obsidianSettings })
  })

  socket.on('obsidian:settings:set', raw => {
    const next = raw && typeof raw === 'object' ? (raw as Partial<ObsidianWebSettings>) : {}
    obsidianSettings = {
      autoContext:
        typeof next.autoContext === 'boolean'
          ? next.autoContext
          : obsidianSettings.autoContext,
      topK: clampInt(next.topK, 1, 10, obsidianSettings.topK),
      maxCharsPerNote: clampInt(
        next.maxCharsPerNote,
        200,
        5000,
        obsidianSettings.maxCharsPerNote,
      ),
      allowModelNotes:
        typeof next.allowModelNotes === 'boolean'
          ? next.allowModelNotes
          : obsidianSettings.allowModelNotes,
    }
    saveObsidianWebSettings(obsidianSettings)
    socket.emit('message', { type: 'obsidian_settings', settings: obsidianSettings })
  })

  socket.on('obsidian:suggest-context', raw => {
    const input =
      raw && typeof raw === 'object' && typeof (raw as { text?: unknown }).text === 'string'
        ? (raw as { text: string }).text
        : ''
    const topK =
      raw && typeof raw === 'object' && typeof (raw as { topK?: unknown }).topK === 'number'
        ? Math.trunc((raw as { topK: number }).topK)
        : obsidianSettings.topK
    const maxChars =
      raw &&
      typeof raw === 'object' &&
      typeof (raw as { maxCharsPerNote?: unknown }).maxCharsPerNote === 'number'
        ? Math.trunc((raw as { maxCharsPerNote: number }).maxCharsPerNote)
        : obsidianSettings.maxCharsPerNote
    const payload = suggestObsidianContext(input, {
      topK: clampInt(topK, 1, 10, obsidianSettings.topK),
      maxCharsPerNote: clampInt(maxChars, 200, 5000, obsidianSettings.maxCharsPerNote),
    })
    socket.emit('message', { type: 'obsidian_context_suggestions', ...payload })
  })

  socket.on('obsidian:list', (rawLimit: unknown) => {
    const parsed =
      typeof rawLimit === 'number' && Number.isFinite(rawLimit)
        ? Math.trunc(rawLimit)
        : 200
    const payload = listObsidianNotes(parsed)
    socket.emit('message', { type: 'obsidian_list', ...payload })
  })

  socket.on('obsidian:open', (rawPath: unknown) => {
    const relPath =
      typeof rawPath === 'string'
        ? rawPath.trim()
        : rawPath && typeof rawPath === 'object' && typeof (rawPath as { path?: unknown }).path === 'string'
          ? ((rawPath as { path: string }).path || '').trim()
          : ''
    const maxChars =
      rawPath && typeof rawPath === 'object' && typeof (rawPath as { maxChars?: unknown }).maxChars === 'number'
        ? Math.max(1000, Math.min(500_000, Math.trunc((rawPath as { maxChars: number }).maxChars)))
        : 15_000
    if (!relPath) {
      socket.emit('message', {
        type: 'obsidian_open',
        ok: false,
        error: 'Caminho da nota não informado.',
      })
      return
    }
    const payload = readObsidianNote(relPath, maxChars)
    socket.emit('message', { type: 'obsidian_open', ...payload })
  })

  socket.on('obsidian:graph', (rawLimit: unknown) => {
    const parsedLimit =
      typeof rawLimit === 'number' && Number.isFinite(rawLimit)
        ? Math.trunc(rawLimit)
        : rawLimit &&
            typeof rawLimit === 'object' &&
            typeof (rawLimit as { limit?: unknown }).limit === 'number'
          ? Math.trunc((rawLimit as { limit: number }).limit)
          : 500
    const localOnly =
      rawLimit &&
      typeof rawLimit === 'object' &&
      Boolean((rawLimit as { localOnly?: unknown }).localOnly)
    const focus =
      rawLimit &&
      typeof rawLimit === 'object' &&
      typeof (rawLimit as { focus?: unknown }).focus === 'string'
        ? ((rawLimit as { focus: string }).focus || '').trim()
        : ''
    const depth =
      rawLimit &&
      typeof rawLimit === 'object' &&
      typeof (rawLimit as { depth?: unknown }).depth === 'number'
        ? Math.trunc((rawLimit as { depth: number }).depth)
        : 1
    const payload =
      localOnly && focus
        ? buildLocalObsidianGraph({
            maxFiles: parsedLimit,
            focus,
            depth,
            localOnly: true,
          })
        : buildObsidianGraph(parsedLimit)
    socket.emit('message', { type: 'obsidian_graph', ...payload })
  })

  socket.on('obsidian:save', (raw: unknown) => {
    const relPath =
      raw && typeof raw === 'object' && typeof (raw as { path?: unknown }).path === 'string'
        ? ((raw as { path: string }).path || '').trim()
        : ''
    const content =
      raw && typeof raw === 'object' && typeof (raw as { content?: unknown }).content === 'string'
        ? (raw as { content: string }).content
        : ''
    const payload = saveObsidianNote({ relPath: relPath || undefined, content })
    socket.emit('message', { type: 'obsidian_saved', ...payload })
    if (payload.ok) {
      socketBroadcastObsidianRefresh(io)
    }
  })

  socket.on('message', raw => {
    const text = extractSocketUserText(raw)
    if (!text) return
    if (tryHandleObsidianCommand(socket, text)) {
      return
    }
    const { enrichedText, usedPaths } = buildAutoContextBlock(text, obsidianSettings)
    if (usedPaths.length > 0 && process.env.OPENTONY_WEB_VERBOSE_CONTEXT === '1') {
      socket.emit('message', {
        type: 'system',
        content: `Obsidian auto-contexto anexado: ${usedPaths.map(path => `\`${path}\``).join(', ')}`,
      })
    }
    if (!opentonyProcess?.stdin) {
      pendingSocketInputs.push(enrichedText)
      broadcast(io, {
        type: 'system',
        content: 'Iniciando sessão local para processar sua mensagem…',
      })
      startOpenTony(io)
      return
    }
    opentonyProcess.stdin.write(buildUserStdinLine(enrichedText))
  })

  socket.on('disconnect', () => {
    console.log('[opentony-web] browser disconnected')
  })
})

httpServer.listen(PORT, HOST, () => {
  const local = HOST === '0.0.0.0' ? 'localhost' : HOST
  console.log(`OpenTony Web UI → http://${local}:${PORT}`)
  console.log(`CLI cwd: ${WEB_CWD}`)
  bootstrapProviderProfiles()
  console.log(`Discovery API → http://${local}:${PORT}/api/discovery`)
  const lan = listLanUrls()
  if (lan.length) {
    console.log('Na rede local (celular / outro PC):')
    for (const u of lan) console.log(`  ${u}`)
  }
  startLanDiscovery()
  if (TELEGRAM_CONFIG.enabled && TELEGRAM_BOT_TOKEN) {
    void telegramPollLoop(io)
  } else if (TELEGRAM_CONFIG.enabled && !TELEGRAM_BOT_TOKEN) {
    console.warn(
      '[opentony-web] Telegram está habilitado mas sem token. Configure via /mobile telegram token <TOKEN> ou TELEGRAM_BOT_TOKEN no ambiente.',
    )
  }
})

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))

function shutdown(signal: string) {
  console.log(`\n[opentony-web] ${signal}, encerrando…`)
  if (opentonyProcess) opentonyProcess.kill('SIGTERM')
  stopLanDiscovery()
  io.close(() => {
    httpServer.close(() => process.exit(0))
  })
}
