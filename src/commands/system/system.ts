import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import type { LocalCommandCall, LocalCommandResult } from '../../types/command.js'
import { execFileNoThrow } from '../../utils/execFileNoThrow.js'
import { getGlobalClaudeFile } from '../../utils/env.js'

const PROJECT_ROOT = process.cwd()
const OPENTONY_DIR = resolve(PROJECT_ROOT, '.opentony')
const WEB_PID_PATH = resolve(OPENTONY_DIR, 'web.pid')
const PROXY_PID_PATH = resolve(OPENTONY_DIR, 'ollama-proxy.pid')
const WEB_ENTRYPOINT = resolve(PROJECT_ROOT, 'dist', 'web.js')
const PROXY_ENTRYPOINT = resolve(PROJECT_ROOT, 'scripts', 'ollama-cloud-key-proxy.ts')
const STACK_ENV_PATH = resolve(OPENTONY_DIR, 'stack.env')
const AUTOSTART_UNIT_PATH = resolve(
  process.env.HOME ?? '',
  '.config',
  'systemd',
  'user',
  'opentony-stack.service',
)

type StackState = {
  webPid: number | null
  webRunning: boolean
  proxyPid: number | null
  proxyRunning: boolean
}

type RuntimeEnvResolution = {
  upstreamBaseUrl: string
  joinedKeys: string
  webPort: string
  webHost: string
  telegramEnabled: string
}

function readPid(filePath: string): number | null {
  try {
    const value = Number(readFileSync(filePath, 'utf8').trim())
    return Number.isFinite(value) && value > 0 ? value : null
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

function clearStalePid(filePath: string): void {
  rmSync(filePath, { force: true })
}

function readStackState(): StackState {
  const webPid = readPid(WEB_PID_PATH)
  const proxyPid = readPid(PROXY_PID_PATH)
  const webRunning = webPid ? isPidAlive(webPid) : false
  const proxyRunning = proxyPid ? isPidAlive(proxyPid) : false
  if (webPid && !webRunning) clearStalePid(WEB_PID_PATH)
  if (proxyPid && !proxyRunning) clearStalePid(PROXY_PID_PATH)
  return {
    webPid: webRunning ? webPid : null,
    webRunning,
    proxyPid: proxyRunning ? proxyPid : null,
    proxyRunning,
  }
}

function stopPid(pid: number | null, filePath: string): string {
  if (!pid) return 'stopped'
  try {
    process.kill(pid, 'SIGTERM')
    clearStalePid(filePath)
    return `stopped (pid ${pid})`
  } catch {
    clearStalePid(filePath)
    return 'already stopped'
  }
}

function startWeb(): string {
  const state = readStackState()
  if (state.webRunning) return `already running (pid ${state.webPid})`
  if (!existsSync(WEB_ENTRYPOINT)) {
    return 'failed: dist/web.js not found. Run /system update first.'
  }
  mkdirSync(OPENTONY_DIR, { recursive: true })
  const child = spawn(process.execPath, [WEB_ENTRYPOINT], {
    cwd: PROJECT_ROOT,
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      OPENTONY_TELEGRAM_ENABLED: process.env.OPENTONY_TELEGRAM_ENABLED ?? '1',
    },
  })
  child.unref()
  writeFileSync(WEB_PID_PATH, String(child.pid), 'utf8')
  return `started (pid ${child.pid})`
}

function startProxy(): string {
  const state = readStackState()
  if (state.proxyRunning) return `already running (pid ${state.proxyPid})`
  if (!existsSync(PROXY_ENTRYPOINT)) {
    return 'failed: scripts/ollama-cloud-key-proxy.ts not found.'
  }
  const runtime = ensureProxyRoutingAndResolveRuntimeEnv()
  if (!runtime.upstreamBaseUrl) {
    return 'failed: missing OLLAMA_CLOUD_UPSTREAM_BASE_URL.'
  }
  mkdirSync(OPENTONY_DIR, { recursive: true })
  const child = spawn('npx', ['tsx', PROXY_ENTRYPOINT], {
    cwd: PROJECT_ROOT,
    detached: true,
    stdio: 'ignore',
    env: {
      ...process.env,
      OLLAMA_CLOUD_UPSTREAM_BASE_URL: runtime.upstreamBaseUrl,
      OLLAMA_CLOUD_KEYS: runtime.joinedKeys,
      OPENTONY_WEB_PORT: runtime.webPort,
      OPENTONY_WEB_HOST: runtime.webHost,
      OPENTONY_TELEGRAM_ENABLED: runtime.telegramEnabled,
    },
  })
  child.unref()
  writeFileSync(PROXY_PID_PATH, String(child.pid), 'utf8')
  return `started (pid ${child.pid})`
}

function stopWeb(): string {
  const state = readStackState()
  return stopPid(state.webPid, WEB_PID_PATH)
}

function stopProxy(): string {
  const state = readStackState()
  return stopPid(state.proxyPid, PROXY_PID_PATH)
}

async function runStep(
  title: string,
  file: string,
  args: string[],
): Promise<string> {
  const result = await execFileNoThrow(file, args, {
    timeout: 10 * 60 * 1000,
    preserveOutputOnError: true,
  })
  if (result.code === 0) return `- ${title}: ok`
  const details = (result.stderr || result.stdout || result.error || 'failed')
    .trim()
    .slice(0, 220)
  return `- ${title}: fail (${details})`
}

async function updateProject(): Promise<string> {
  const lines = ['Update sequence:']
  lines.push(await runStep('git pull --ff-only', 'bash', ['-lc', 'git pull --ff-only']))
  lines.push(await runStep('bun install', 'bash', ['-lc', 'bun install']))
  lines.push(await runStep('bun run build', 'bash', ['-lc', 'bun run build']))
  return lines.join('\n')
}

function systemdUnitContent(): string {
  const startScript = [
    'mkdir -p ".opentony"',
    'if [ -f ".opentony/web.pid" ]; then kill "$(cat .opentony/web.pid)" 2>/dev/null || true; fi',
    'if [ -f ".opentony/ollama-proxy.pid" ]; then kill "$(cat .opentony/ollama-proxy.pid)" 2>/dev/null || true; fi',
    `nohup "${process.execPath}" "${WEB_ENTRYPOINT}" >/dev/null 2>&1 & echo $! > ".opentony/web.pid"`,
    `if [ -n "$OLLAMA_CLOUD_UPSTREAM_BASE_URL" ]; then nohup npx tsx "${PROXY_ENTRYPOINT}" >/dev/null 2>&1 & echo $! > ".opentony/ollama-proxy.pid"; fi`,
  ].join('; ')
  const stopScript = [
    'if [ -f ".opentony/web.pid" ]; then kill "$(cat .opentony/web.pid)" 2>/dev/null || true; rm -f ".opentony/web.pid"; fi',
    'if [ -f ".opentony/ollama-proxy.pid" ]; then kill "$(cat .opentony/ollama-proxy.pid)" 2>/dev/null || true; rm -f ".opentony/ollama-proxy.pid"; fi',
  ].join('; ')
  return [
    '[Unit]',
    'Description=OpenTony Stack (web + proxy)',
    'After=network-online.target',
    '',
    '[Service]',
    'Type=oneshot',
    'RemainAfterExit=yes',
    `WorkingDirectory=${PROJECT_ROOT}`,
    `EnvironmentFile=-${STACK_ENV_PATH}`,
    `ExecStart=/usr/bin/env bash -lc '${startScript}'`,
    `ExecStop=/usr/bin/env bash -lc '${stopScript}'`,
    '',
    '[Install]',
    'WantedBy=default.target',
    '',
  ].join('\n')
}

function writeStackEnvFile(): void {
  const runtime = ensureProxyRoutingAndResolveRuntimeEnv()
  const entries = [
    ['OLLAMA_CLOUD_UPSTREAM_BASE_URL', runtime.upstreamBaseUrl],
    ['OLLAMA_CLOUD_KEYS', runtime.joinedKeys],
    ['OLLAMA_PROXY_HOST', process.env.OLLAMA_PROXY_HOST ?? '127.0.0.1'],
    ['OLLAMA_PROXY_PORT', process.env.OLLAMA_PROXY_PORT ?? '4010'],
    ['OPENTONY_WEB_PORT', runtime.webPort],
    ['OPENTONY_WEB_HOST', runtime.webHost],
    ['OPENTONY_TELEGRAM_ENABLED', runtime.telegramEnabled],
  ]
  const body =
    entries
      .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
      .join('\n') + '\n'
  mkdirSync(OPENTONY_DIR, { recursive: true })
  writeFileSync(STACK_ENV_PATH, body, 'utf8')
}

function safeReadJson(path: string): Record<string, unknown> | null {
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
  } catch {
    return null
  }
}

function safeWriteJson(path: string, value: unknown): void {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8')
}

function ensureProxyRoutingAndResolveRuntimeEnv(): RuntimeEnvResolution {
  const globalConfigPath = getGlobalClaudeFile()
  const cfg = safeReadJson(globalConfigPath)
  const profiles = Array.isArray(cfg?.providerProfiles)
    ? (cfg?.providerProfiles as Array<Record<string, unknown>>)
    : []
  const activeId =
    typeof cfg?.activeProviderProfileId === 'string'
      ? (cfg?.activeProviderProfileId as string)
      : ''
  const activeProfile =
    profiles.find(item => item && item.id === activeId) ??
    profiles.find(item => item && typeof item.baseUrl === 'string')
  const currentBase =
    activeProfile && typeof activeProfile.baseUrl === 'string'
      ? activeProfile.baseUrl.trim()
      : ''
  const proxyBase = `http://${process.env.OLLAMA_PROXY_HOST || '127.0.0.1'}:${process.env.OLLAMA_PROXY_PORT || '4010'}`
  const likelyOllamaUpstream =
    currentBase.includes('ollama.com') || currentBase.includes('ollama')
  const shouldRouteThroughProxy =
    !!activeProfile && currentBase.length > 0 && !currentBase.startsWith('http://127.0.0.1') && likelyOllamaUpstream

  let discoveredUpstream = process.env.OLLAMA_CLOUD_UPSTREAM_BASE_URL?.trim() || ''
  if (!discoveredUpstream && shouldRouteThroughProxy) {
    discoveredUpstream = currentBase
  }
  if (!discoveredUpstream && currentBase.startsWith('http')) {
    discoveredUpstream = currentBase
  }

  const keysFromFile = parseOllamaKeys()
  const keysFromEnv = (process.env.OLLAMA_CLOUD_KEYS ?? '')
    .split(/[,\n]/u)
    .map(item => item.trim())
    .filter(Boolean)

  if (
    activeProfile &&
    typeof activeProfile.apiKey === 'string' &&
    activeProfile.apiKey.trim().length > 0 &&
    !keysFromFile.includes(activeProfile.apiKey.trim())
  ) {
    keysFromFile.push(activeProfile.apiKey.trim())
    saveOllamaKeys(keysFromFile)
  }

  if (shouldRouteThroughProxy && activeProfile) {
    activeProfile.baseUrl = proxyBase
    safeWriteJson(globalConfigPath, cfg)
  }

  const combinedKeys = Array.from(new Set([...keysFromEnv, ...keysFromFile]))
  return {
    upstreamBaseUrl: discoveredUpstream,
    joinedKeys: combinedKeys.join(','),
    webPort: process.env.OPENTONY_WEB_PORT ?? '3000',
    webHost: process.env.OPENTONY_WEB_HOST ?? '0.0.0.0',
    telegramEnabled: process.env.OPENTONY_TELEGRAM_ENABLED ?? '1',
  }
}

function parseOllamaKeys(): string[] {
  const path = resolve(OPENTONY_DIR, 'ollama-cloud-keys.json')
  const parsed = safeReadJson(path)
  if (!Array.isArray(parsed?.keys)) return []
  return (parsed?.keys as unknown[])
    .map(item => (typeof item === 'string' ? item.trim() : ''))
    .filter(Boolean)
}

function saveOllamaKeys(keys: string[]): void {
  const path = resolve(OPENTONY_DIR, 'ollama-cloud-keys.json')
  mkdirSync(OPENTONY_DIR, { recursive: true })
  safeWriteJson(path, { keys: Array.from(new Set(keys)) })
}

async function installAutostart(): Promise<string> {
  if (!process.env.HOME) {
    return 'Autostart unavailable: HOME is not set.'
  }
  writeStackEnvFile()
  mkdirSync(dirnameSafe(AUTOSTART_UNIT_PATH), { recursive: true })
  writeFileSync(AUTOSTART_UNIT_PATH, systemdUnitContent(), 'utf8')
  const reload = await execFileNoThrow('systemctl', ['--user', 'daemon-reload'])
  const enable = await execFileNoThrow('systemctl', [
    '--user',
    'enable',
    '--now',
    'opentony-stack.service',
  ])
  if (reload.code !== 0 || enable.code !== 0) {
    return [
      'Autostart install failed.',
      reload.stderr || reload.error || '',
      enable.stderr || enable.error || '',
    ]
      .filter(Boolean)
      .join('\n')
  }
  return `Autostart enabled via systemd user service.\nUnit: ${AUTOSTART_UNIT_PATH}`
    + `\nEnv: ${STACK_ENV_PATH}`
}

async function disableAutostart(): Promise<string> {
  const disable = await execFileNoThrow('systemctl', [
    '--user',
    'disable',
    '--now',
    'opentony-stack.service',
  ])
  if (existsSync(AUTOSTART_UNIT_PATH)) rmSync(AUTOSTART_UNIT_PATH, { force: true })
  await execFileNoThrow('systemctl', ['--user', 'daemon-reload'])
  if (disable.code !== 0) {
    return `Autostart disable reported errors: ${disable.stderr || disable.error || 'unknown'}`
  }
  return 'Autostart disabled.'
}

async function autostartStatus(): Promise<string> {
  const enabled = await execFileNoThrow('systemctl', [
    '--user',
    'is-enabled',
    'opentony-stack.service',
  ])
  const active = await execFileNoThrow('systemctl', [
    '--user',
    'is-active',
    'opentony-stack.service',
  ])
  return [
    `Autostart unit file: ${existsSync(AUTOSTART_UNIT_PATH) ? 'present' : 'missing'}`,
    `Enabled: ${enabled.stdout.trim() || enabled.stderr.trim() || 'unknown'}`,
    `Active: ${active.stdout.trim() || active.stderr.trim() || 'unknown'}`,
  ].join('\n')
}

function dirnameSafe(filePath: string): string {
  const idx = filePath.lastIndexOf('/')
  return idx > 0 ? filePath.slice(0, idx) : filePath
}

async function executeSystemCommand(args: string): Promise<string> {
  const [actionRaw, subRaw] = args.trim().split(/\s+/, 2)
  const action = (actionRaw || 'status').toLowerCase()
  const sub = (subRaw || '').toLowerCase()

  if (action === 'status') {
    const state = readStackState()
    const runtime = ensureProxyRoutingAndResolveRuntimeEnv()
    return [
      `web: ${state.webRunning ? `running (pid ${state.webPid})` : 'stopped'}`,
      `proxy: ${state.proxyRunning ? `running (pid ${state.proxyPid})` : 'stopped'}`,
      `upstream: ${runtime.upstreamBaseUrl || '(missing)'}`,
      `keys: ${runtime.joinedKeys ? runtime.joinedKeys.split(',').length : 0}`,
      `autostart unit: ${existsSync(AUTOSTART_UNIT_PATH) ? 'installed' : 'not installed'}`,
    ].join('\n')
  }

  if (action === 'start') {
    return [`web: ${startWeb()}`, `proxy: ${startProxy()}`].join('\n')
  }

  if (action === 'stop') {
    return [`proxy: ${stopProxy()}`, `web: ${stopWeb()}`].join('\n')
  }

  if (action === 'restart') {
    const stopped = [`proxy: ${stopProxy()}`, `web: ${stopWeb()}`]
    const started = [`web: ${startWeb()}`, `proxy: ${startProxy()}`]
    return ['Restart sequence:', ...stopped, ...started].join('\n')
  }

  if (action === 'update') {
    return updateProject()
  }

  if (action === 'refresh') {
    const updateText = await updateProject()
    const restartText = ['proxy: ' + stopProxy(), 'web: ' + stopWeb(), 'web: ' + startWeb(), 'proxy: ' + startProxy()].join('\n')
    return `${updateText}\n\nRestart sequence:\n${restartText}`
  }

  if (action === 'autostart') {
    if (sub === 'on') return installAutostart()
    if (sub === 'off') return disableAutostart()
    return autostartStatus()
  }

  return [
    'Usage: /system <action>',
    '',
    'Actions:',
    '- /system status',
    '- /system start',
    '- /system stop',
    '- /system restart',
    '- /system update',
    '- /system refresh',
    '- /system autostart on',
    '- /system autostart off',
    '- /system autostart status',
    '',
    'Alias: /restart-all (same as /system status unless you pass args)',
  ].join('\n')
}

export const call: LocalCommandCall = async (
  args,
): Promise<LocalCommandResult> => {
  return {
    type: 'text',
    value: await executeSystemCommand(args),
  }
}
