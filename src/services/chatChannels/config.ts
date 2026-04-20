import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { isEnvTruthy } from '../../utils/envUtils.js'

export type TelegramChannelConfig = {
  enabled: boolean
  botToken: string
  allowedChatIds: string[]
}

export type ChatChannelsConfig = {
  telegram: TelegramChannelConfig
}

const CHAT_CHANNELS_DIR = '.opentony'
const CHAT_CHANNELS_FILE = 'chat-channels.json'

const DEFAULT_CHAT_CHANNELS_CONFIG: ChatChannelsConfig = {
  telegram: {
    enabled: false,
    botToken: '',
    allowedChatIds: [],
  },
}

function normalizeChatIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out = new Set<string>()
  for (const item of raw) {
    if (typeof item !== 'string' && typeof item !== 'number') continue
    const value = String(item).trim()
    if (!value) continue
    out.add(value)
  }
  return [...out]
}

function sanitizeTelegram(raw: unknown): TelegramChannelConfig {
  if (!raw || typeof raw !== 'object') return DEFAULT_CHAT_CHANNELS_CONFIG.telegram
  const candidate = raw as Partial<TelegramChannelConfig>
  return {
    enabled: candidate.enabled === true,
    botToken: typeof candidate.botToken === 'string' ? candidate.botToken.trim() : '',
    allowedChatIds: normalizeChatIdList(candidate.allowedChatIds),
  }
}

function sanitizeConfig(raw: unknown): ChatChannelsConfig {
  if (!raw || typeof raw !== 'object') return DEFAULT_CHAT_CHANNELS_CONFIG
  const candidate = raw as Partial<ChatChannelsConfig>
  return {
    telegram: sanitizeTelegram(candidate.telegram),
  }
}

export function getChatChannelsConfigPath(cwd: string = process.cwd()): string {
  return join(resolve(cwd), CHAT_CHANNELS_DIR, CHAT_CHANNELS_FILE)
}

export function readChatChannelsConfig(cwd: string = process.cwd()): ChatChannelsConfig {
  const path = getChatChannelsConfigPath(cwd)
  try {
    const text = readFileSync(path, 'utf8')
    return sanitizeConfig(JSON.parse(text))
  } catch {
    return DEFAULT_CHAT_CHANNELS_CONFIG
  }
}

export function writeChatChannelsConfig(
  nextConfig: ChatChannelsConfig,
  cwd: string = process.cwd(),
): string {
  const path = getChatChannelsConfigPath(cwd)
  mkdirSync(join(resolve(cwd), CHAT_CHANNELS_DIR), { recursive: true })
  writeFileSync(path, JSON.stringify(sanitizeConfig(nextConfig), null, 2), {
    encoding: 'utf8',
    mode: 0o600,
  })
  return path
}

export function updateTelegramChannelConfig(
  updater: (current: TelegramChannelConfig) => TelegramChannelConfig,
  cwd: string = process.cwd(),
): TelegramChannelConfig {
  const current = readChatChannelsConfig(cwd)
  const nextTelegram = sanitizeTelegram(updater(current.telegram))
  writeChatChannelsConfig(
    {
      ...current,
      telegram: nextTelegram,
    },
    cwd,
  )
  return nextTelegram
}

function parseCsvIds(raw: string | undefined): string[] {
  if (!raw) return []
  return raw
    .split(',')
    .map(part => part.trim())
    .filter(Boolean)
}

export function resolveTelegramRuntimeConfig(options?: {
  cwd?: string
  env?: NodeJS.ProcessEnv
}): TelegramChannelConfig {
  const cwd = options?.cwd ?? process.cwd()
  const env = options?.env ?? process.env
  const stored = readChatChannelsConfig(cwd).telegram

  const envToken = env.TELEGRAM_BOT_TOKEN?.trim()
  const envAllowed = parseCsvIds(env.TELEGRAM_ALLOWED_CHAT_IDS)
  const envEnabled = env.OPENTONY_TELEGRAM_ENABLED

  return {
    enabled:
      envEnabled !== undefined
        ? isEnvTruthy(envEnabled)
        : stored.enabled || !!envToken,
    botToken: envToken || stored.botToken,
    allowedChatIds: envAllowed.length > 0 ? envAllowed : stored.allowedChatIds,
  }
}

export function maskToken(token: string): string {
  const trimmed = token.trim()
  if (!trimmed) return 'not set'
  if (trimmed.length <= 8) return `${trimmed.slice(0, 2)}***`
  return `${trimmed.slice(0, 4)}***${trimmed.slice(-4)}`
}
