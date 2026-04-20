/**
 * OpenTony startup screen — block text logo (ANSI Shadow) with a white / grey
 * eDEX-style palette. Called once at CLI startup before the Ink UI renders.
 */

import * as os from 'node:os'

import { isLocalProviderUrl, resolveProviderRequest } from '../services/api/providerConfig.js'
import { isEnvTruthy } from '../utils/envUtils.js'
import { getLocalOpenAICompatibleProviderLabel } from '../utils/providerDiscovery.js'
import { getActiveProviderProfile } from '../utils/providerProfiles.js'
import { getSettings_DEPRECATED } from '../utils/settings/settings.js'
import { parseUserSpecifiedModel } from '../utils/model/model.js'
import { t } from '../i18n/index.js'

declare const MACRO: { VERSION: string; DISPLAY_VERSION?: string }

const ESC = '\x1b['
const RESET = `${ESC}0m`
const DIM = `${ESC}2m`

type RGB = [number, number, number]
const rgb = (r: number, g: number, b: number) => `${ESC}38;2;${r};${g};${b}m`

function lerp(a: RGB, b: RGB, t: number): RGB {
  return [
    Math.round(a[0] + (b[0] - a[0]) * t),
    Math.round(a[1] + (b[1] - a[1]) * t),
    Math.round(a[2] + (b[2] - a[2]) * t),
  ]
}

function gradAt(stops: RGB[], t: number): RGB {
  const c = Math.max(0, Math.min(1, t))
  const s = c * (stops.length - 1)
  const i = Math.floor(s)
  if (i >= stops.length - 1) return stops[stops.length - 1]
  return lerp(stops[i], stops[i + 1], s - i)
}

function paintLine(text: string, stops: RGB[], lineT: number): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const t = text.length > 1 ? lineT * 0.5 + (i / (text.length - 1)) * 0.5 : lineT
    const [r, g, b] = gradAt(stops, t)
    out += `${rgb(r, g, b)}${text[i]}`
  }
  return out + RESET
}

// ─── Colors (white / grey, eDEX-like) ─────────────────────────────────────────

/** Logo: bright white → steel grey (vertical) */
const LOGO_GRAD: RGB[] = [
  [255, 255, 255],
  [245, 247, 252],
  [218, 222, 232],
  [188, 194, 208],
  [155, 162, 178],
  [118, 126, 142],
]

const ACCENT: RGB = [255, 255, 255]
const ACCENT_SOFT: RGB = [210, 216, 228]
const CREAM: RGB = [248, 250, 252]
const DIMCOL: RGB = [148, 156, 172]
const BORDER: RGB = [82, 88, 102]

const LOGO_WIDTH = 62

// ─── Filled block text: “Open” + “Tony” (ANSI Shadow–style) ───────────────────

const LOGO_OPEN_LINES = [
  ` ██████╗ ██████╗ ███████╗███╗   ██╗`,
  `██╔═══██╗██╔══██╗██╔════╝████╗  ██║`,
  `██║   ██║██████╔╝█████╗  ██╔██╗ ██║`,
  `██║   ██║██╔═══╝ ██╔══╝  ██║╚██╗██║`,
  `╚██████╔╝██║     ███████╗██║ ╚████║`,
  ` ╚═════╝ ╚═╝     ╚══════╝╚═╝  ╚═══╝`,
]

const LOGO_TONY_LINES = [
  `████████╗ ██████╗ ███╗   ██╗██╗   ██╗`,
  `╚══██╔══╝██╔═══██╗████╗  ██║╚██╗ ██╔╝`,
  `   ██║   ██║   ██║██╔██╗ ██║ ╚████╔╝ `,
  `   ██║   ██║   ██║██║╚██╗██║  ╚██╔╝  `,
  `   ██║   ╚██████╔╝██║ ╚████║   ██║   `,
  `   ╚═╝    ╚═════╝ ╚═╝  ╚═══╝   ╚═╝   `,
]

function centerLogoLine(line: string): string {
  const pad = Math.max(0, Math.floor((LOGO_WIDTH - line.length) / 2))
  return `${' '.repeat(pad)}${line}`
}

const LOGO_OPEN_TONY: string[] = [
  ...LOGO_OPEN_LINES.map(centerLogoLine),
  '',
  ...LOGO_TONY_LINES.map(centerLogoLine),
]

const VAL_TRUNC = 44

function truncVal(s: string, max = VAL_TRUNC): string {
  if (s.length <= max) return s
  return s.slice(0, max - 3) + '...'
}

/** Host stats for the startup panel (same spirit as eDEX-UI sysinfo). */
function getSystemRows(): Array<{ k: string; v: string }> {
  const total = os.totalmem()
  const free = os.freemem()
  const used = total - free
  const usedGi = used / 1024 ** 3
  const totalGi = total / 1024 ** 3
  const pct = total > 0 ? Math.round((used / total) * 100) : 0
  const [a, b, c] = os.loadavg()
  const plat = os.platform()
  const loadStr =
    plat === 'win32' && a === 0 && b === 0 && c === 0
      ? 'n/a'
      : `${a.toFixed(2)} ${b.toFixed(2)} ${c.toFixed(2)}`
  const nCpu = os.cpus()?.length ?? 0
  return [
    { k: t('startup.host'), v: truncVal(os.hostname()) },
    { k: t('startup.hostSystem'), v: truncVal(`${os.type()} ${os.release()} · ${os.arch()}`) },
    { k: t('startup.cpu'), v: `${nCpu} ${t('startup.logicalSuffix')}` },
    { k: t('startup.memory'), v: `${usedGi.toFixed(1)} / ${totalGi.toFixed(1)} GiB (${pct}%)` },
    { k: t('startup.load'), v: truncVal(loadStr) },
  ]
}

// ─── Provider detection ───────────────────────────────────────────────────────

function detectProvider(): { name: string; model: string; baseUrl: string; isLocal: boolean } {
  // Must match runtime flags from provider profiles (CLAUDE_CODE_USE_*), not OPENTONY_* only.
  const useGemini =
    isEnvTruthy(process.env.CLAUDE_CODE_USE_GEMINI) ||
    isEnvTruthy(process.env.OPENTONY_USE_GEMINI)
  const useGithub =
    isEnvTruthy(process.env.CLAUDE_CODE_USE_GITHUB) ||
    isEnvTruthy(process.env.OPENTONY_USE_GITHUB)
  const useOpenAI =
    isEnvTruthy(process.env.CLAUDE_CODE_USE_OPENAI) ||
    isEnvTruthy(process.env.OPENTONY_USE_OPENAI)
  const useMistral =
    isEnvTruthy(process.env.CLAUDE_CODE_USE_MISTRAL) ||
    isEnvTruthy(process.env.OPENTONY_USE_MISTRAL)

  if (useGemini) {
    const model = process.env.GEMINI_MODEL || 'gemini-2.0-flash'
    const baseUrl = process.env.GEMINI_BASE_URL || 'https://generativelanguage.googleapis.com/v1beta/openai'
    return { name: 'Google Gemini', model, baseUrl, isLocal: false }
  }

  if (useMistral) {
    const model = process.env.MISTRAL_MODEL || 'devstral-latest'
    const baseUrl = process.env.MISTRAL_BASE_URL || 'https://api.mistral.ai/v1'
    return { name: 'Mistral', model, baseUrl, isLocal: false }
  }

  if (useGithub) {
    const model = process.env.OPENAI_MODEL || 'github:copilot'
    const baseUrl =
      process.env.OPENAI_BASE_URL || 'https://api.githubcopilot.com'
    return { name: 'GitHub Copilot', model, baseUrl, isLocal: false }
  }

  if (useOpenAI) {
    const rawModel = process.env.OPENAI_MODEL || 'gpt-4o'
    const resolvedRequest = resolveProviderRequest({
      model: rawModel,
      baseUrl: process.env.OPENAI_BASE_URL,
    })
    const baseUrl = resolvedRequest.baseUrl
    const isLocal = isLocalProviderUrl(baseUrl)
    let name = 'OpenAI'
    if (/nvidia/i.test(baseUrl) || /nvidia/i.test(rawModel) || process.env.NVIDIA_NIM)
      name = 'NVIDIA NIM'
    else if (/minimax/i.test(baseUrl) || /minimax/i.test(rawModel) || process.env.MINIMAX_API_KEY)
      name = 'MiniMax'
    else if (resolvedRequest.transport === 'codex_responses' || baseUrl.includes('chatgpt.com/backend-api/codex'))
      name = 'Codex'
    else if (/deepseek/i.test(baseUrl) || /deepseek/i.test(rawModel))
      name = 'DeepSeek'
    else if (/ollama\.com/i.test(baseUrl))
      name = 'Ollama Cloud'
    else if (/openrouter/i.test(baseUrl))
      name = 'OpenRouter'
    else if (/together/i.test(baseUrl))
      name = 'Together AI'
    else if (/groq/i.test(baseUrl))
      name = 'Groq'
    else if (/mistral/i.test(baseUrl) || /mistral/i.test(rawModel))
      name = 'Mistral'
    else if (/azure/i.test(baseUrl))
      name = 'Azure OpenAI'
    else if (/llama/i.test(rawModel))
      name = 'Meta Llama'
    else if (isLocal)
      name = getLocalOpenAICompatibleProviderLabel(baseUrl)
    
    // Resolve model alias to actual model name + reasoning effort
    let displayModel = resolvedRequest.resolvedModel
    if (resolvedRequest.reasoning?.effort) {
      displayModel = `${displayModel} (${resolvedRequest.reasoning.effort})`
    }
    
    return { name, model: displayModel, baseUrl, isLocal }
  }

  // Default: Anthropic - check settings.model first, then env vars
  const settings = getSettings_DEPRECATED() || {}
  const modelSetting = settings.model || process.env.ANTHROPIC_MODEL || process.env.CLAUDE_MODEL || 'claude-sonnet-4-6'
  const resolvedModel = parseUserSpecifiedModel(modelSetting)
  return { name: 'Anthropic', model: resolvedModel, baseUrl: 'https://api.anthropic.com', isLocal: false }
}

// ─── Box drawing ──────────────────────────────────────────────────────────────

function boxRow(content: string, width: number, rawLen: number): string {
  const pad = Math.max(0, width - 2 - rawLen)
  return `${rgb(...BORDER)}\u2502${RESET}${content}${' '.repeat(pad)}${rgb(...BORDER)}\u2502${RESET}`
}

// ─── Main ─────────────────────────────────────────────────────────────────────

export function printStartupScreen(): void {
  // Skip in non-interactive / CI / print mode
  if (process.env.CI || !process.stdout.isTTY) return

  const p = detectProvider()
  const W = LOGO_WIDTH
  const out: string[] = []

  out.push('')

  // Gradient logo (reds only, top → bottom)
  const allLogo = LOGO_OPEN_TONY
  const total = allLogo.length
  for (let i = 0; i < total; i++) {
    const lineT = total > 1 ? i / (total - 1) : 0
    if (allLogo[i] === '') {
      out.push('')
    } else {
      out.push(paintLine(allLogo[i], LOGO_GRAD, lineT))
    }
  }

  out.push('')

  // Tagline
  out.push(
    `  ${rgb(...ACCENT)}\u2726${RESET} ${rgb(...CREAM)}${t('startup.tagline')}${RESET} ${rgb(...ACCENT_SOFT)}\u2726${RESET}`,
  )
  out.push('')

  const activeProfile = getActiveProviderProfile()
  const horiz = (left: string, fill: string, right: string) =>
    `${rgb(...BORDER)}${left}${fill.repeat(Math.max(0, W - 2))}${right}${RESET}`

  // Provider info — light box (single width) + saved profile name when present
  out.push(horiz('\u250c', '\u2500', '\u2510'))

  const inner = W - 2
  const sessionLabel = t('startup.session')
  const lp = Math.max(0, Math.floor((inner - sessionLabel.length) / 2))
  const rp = Math.max(0, inner - sessionLabel.length - lp)
  const titleRow = `${' '.repeat(lp)}${DIM}${rgb(...DIMCOL)}${sessionLabel}${RESET}${' '.repeat(rp)}`
  out.push(boxRow(titleRow, W, inner))

  out.push(horiz('\u251c', '\u2500', '\u2524'))

  const lbl = (k: string, v: string, c: RGB = CREAM): [string, number] => {
    const padK = k.padEnd(9)
    return [` ${DIM}${rgb(...DIMCOL)}${padK}${RESET} ${rgb(...c)}${v}${RESET}`, ` ${padK} ${v}`.length]
  }

  const provC: RGB = p.isLocal ? ACCENT_SOFT : ACCENT
  let [r, l] = lbl(t('startup.provider'), p.name, provC)
  out.push(boxRow(r, W, l))
  ;[r, l] = lbl(t('startup.model'), p.model, CREAM)
  out.push(boxRow(r, W, l))
  const ep = truncVal(p.baseUrl)
  ;[r, l] = lbl(t('startup.endpoint'), ep, CREAM)
  out.push(boxRow(r, W, l))

  if (activeProfile?.name) {
    ;[r, l] = lbl(t('startup.profile'), truncVal(activeProfile.name), ACCENT_SOFT)
    out.push(boxRow(r, W, l))
  }

  out.push(horiz('\u251c', '\u2500', '\u2524'))

  const sysLabel = t('startup.system')
  const slp = Math.max(0, Math.floor((inner - sysLabel.length) / 2))
  const srp = Math.max(0, inner - sysLabel.length - slp)
  const sysTitleRow = `${' '.repeat(slp)}${DIM}${rgb(...DIMCOL)}${sysLabel}${RESET}${' '.repeat(srp)}`
  out.push(boxRow(sysTitleRow, W, inner))

  out.push(horiz('\u251c', '\u2500', '\u2524'))
  for (const row of getSystemRows()) {
    ;[r, l] = lbl(row.k, row.v, CREAM)
    out.push(boxRow(r, W, l))
  }

  out.push(horiz('\u251c', '\u2500', '\u2524'))

  const sC: RGB = p.isLocal ? ACCENT_SOFT : ACCENT
  const sL = p.isLocal ? t('startup.local') : t('startup.cloud')
  const statusPlain = t('startup.statusLine')
  const sRow = ` ${rgb(...sC)}\u25cf${RESET} ${DIM}${rgb(...DIMCOL)}${sL}${RESET}    ${DIM}${rgb(...DIMCOL)}${statusPlain}${RESET}`
  const sLen = ` \u25cf ${sL}    ${statusPlain}`.length
  out.push(boxRow(sRow, W, sLen))

  out.push(horiz('\u2514', '\u2500', '\u2518'))
  out.push(
    `  ${DIM}${rgb(...DIMCOL)}${t('startup.footerName')}${RESET}  ${rgb(...ACCENT)}v${MACRO.DISPLAY_VERSION ?? MACRO.VERSION}${RESET}`,
  )
  out.push('')

  process.stdout.write(out.join('\n') + '\n')
}
