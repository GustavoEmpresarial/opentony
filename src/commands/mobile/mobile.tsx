import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { maskToken, readChatChannelsConfig, updateTelegramChannelConfig } from '../../services/chatChannels/config.js'
import type { LocalCommandCall, LocalCommandResult } from '../../types/command.js'

const RELAY_PID_PATH = resolve(process.cwd(), '.opentony', 'telegram-relay.pid')
const WEB_ENTRYPOINT = resolve(process.cwd(), 'dist', 'web.js')

function parseChatIds(raw: string): string[] {
  return raw
    .split(/[,\s]+/)
    .map(part => part.trim())
    .filter(Boolean)
}

function readRelayPid(): number | null {
  try {
    const text = readFileSync(RELAY_PID_PATH, 'utf8').trim()
    const pid = Number(text)
    return Number.isFinite(pid) && pid > 0 ? pid : null
  } catch {
    return null
  }
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function isRelayRunning(): boolean {
  const pid = readRelayPid()
  if (!pid) return false
  if (!isPidAlive(pid)) {
    rmSync(RELAY_PID_PATH, { force: true })
    return false
  }
  return true
}

function startRelayProcess(): string {
  if (isRelayRunning()) {
    const pid = readRelayPid()
    return `Telegram relay já está rodando (pid ${pid ?? 'unknown'}).`
  }

  if (!existsSync(WEB_ENTRYPOINT)) {
    return 'dist/web.js não encontrado. Rode `bun run build` e tente novamente.'
  }

  const telegram = readChatChannelsConfig().telegram
  if (!telegram.botToken.trim()) {
    return 'Defina o token primeiro: /mobile telegram token <TOKEN>'
  }

  mkdirSync(join(process.cwd(), '.opentony'), { recursive: true })
  const child = spawn(process.execPath, [WEB_ENTRYPOINT], {
    cwd: process.cwd(),
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      OPENTONY_TELEGRAM_ENABLED: '1',
    },
  })
  child.unref()
  writeFileSync(RELAY_PID_PATH, String(child.pid), 'utf8')

  return `Telegram relay iniciado (pid ${child.pid}).`
}

function stopRelayProcess(): string {
  const pid = readRelayPid()
  if (!pid) {
    return 'Telegram relay não está rodando.'
  }
  try {
    process.kill(pid, 'SIGTERM')
  } catch {
    rmSync(RELAY_PID_PATH, { force: true })
    return 'Telegram relay não estava ativo (PID obsoleto limpo).'
  }
  rmSync(RELAY_PID_PATH, { force: true })
  return `Telegram relay finalizado (pid ${pid}).`
}

function formatTelegramStatus(): string {
  const cfg = readChatChannelsConfig().telegram
  const enabled = cfg.enabled ? 'on' : 'off'
  const chats = cfg.allowedChatIds.length > 0 ? cfg.allowedChatIds.join(', ') : '(all chats - not recommended)'
  const relay = isRelayRunning() ? `running (pid ${readRelayPid()})` : 'stopped'
  return [
    'OpenTony chat channels',
    '',
    `Telegram relay: ${enabled} (project)`,
    `Relay process: ${relay}`,
    `Token: ${maskToken(cfg.botToken)}`,
    `Allowed chats: ${chats}`,
    '',
    'Commands:',
    '/mobile',
    '/mobile channels',
    '/mobile telegram status',
    '/mobile telegram on',
    '/mobile telegram off',
    '/mobile telegram start',
    '/mobile telegram stop',
    '/mobile telegram restart',
    '/mobile telegram token <TOKEN>',
    '/mobile telegram chats <id1,id2,...>',
    '/mobile telegram clear-token',
    '/mobile telegram clear-chats',
  ].join('\n')
}

function handleMobileArgs(args: string): string {
  const trimmed = args.trim()
  if (!trimmed) {
    return formatTelegramStatus()
  }

  const parts = trimmed.split(/\s+/)
  const head = parts[0]?.toLowerCase()
  const sub = parts[1]?.toLowerCase()

  if (head === 'channels' || (head === 'telegram' && !sub)) {
    return formatTelegramStatus()
  }

  if (head !== 'telegram') {
    return 'Subcommand not recognized. Use `/mobile channels` to see status/options.'
  }

  switch (sub) {
    case 'status': {
      return formatTelegramStatus()
    }
    case 'on': {
      updateTelegramChannelConfig(current => ({ ...current, enabled: true }))
      const cfg = readChatChannelsConfig().telegram
      if (cfg.botToken.trim()) {
        return `Telegram relay ativado para este projeto.\n${startRelayProcess()}`
      }
      return 'Telegram relay ativado para este projeto. Agora defina token: /mobile telegram token <TOKEN>'
    }
    case 'off': {
      updateTelegramChannelConfig(current => ({ ...current, enabled: false }))
      return `Telegram relay desativado para este projeto.\n${stopRelayProcess()}`
    }
    case 'start': {
      return startRelayProcess()
    }
    case 'stop': {
      return stopRelayProcess()
    }
    case 'restart': {
      const stopMsg = stopRelayProcess()
      const startMsg = startRelayProcess()
      return `${stopMsg}\n${startMsg}`
    }
    case 'token': {
      const token = parts.slice(2).join(' ').trim()
      if (!token) {
        return 'Usage: /mobile telegram token <TOKEN>'
      }
      updateTelegramChannelConfig(current => ({
        ...current,
        botToken: token,
        enabled: true,
      }))
      const startMsg = startRelayProcess()
      return `Telegram token saved to .opentony/chat-channels.json\n${startMsg}`
    }
    case 'clear-token': {
      updateTelegramChannelConfig(current => ({
        ...current,
        botToken: '',
      }))
      return 'Telegram token removed.'
    }
    case 'chats': {
      const values = parseChatIds(parts.slice(2).join(' '))
      updateTelegramChannelConfig(current => ({
        ...current,
        allowedChatIds: values,
      }))
      if (values.length === 0) {
        return 'Allowed chat list cleared. Relay now accepts any chat.'
      } else {
        return `Allowed chats updated: ${values.join(', ')}`
      }
    }
    case 'clear-chats': {
      updateTelegramChannelConfig(current => ({
        ...current,
        allowedChatIds: [],
      }))
      return 'Allowed chat list cleared.'
    }
    default: {
      return 'Telegram action not recognized. Use `/mobile channels` for help.'
    }
  }
}

export const call: LocalCommandCall = async (args): Promise<LocalCommandResult> => {
  return {
    type: 'text',
    value: handleMobileArgs(args),
  }
}
