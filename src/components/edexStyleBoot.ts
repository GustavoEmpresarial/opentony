/**
 * Terminal boot sequence inspired by eDEX-UI’s boot flow (kernel-style log +
 * title glitch). eDEX-UI is archived GPL-3.0 software — this is an original
 * ANSI recreation, not a port of their assets. Reference:
 * https://github.com/GitSquared/edex-ui
 */

import { getBootLines } from '../i18n/index.js'
import { isEnvTruthy } from '../utils/envUtils.js'

declare const MACRO: { VERSION: string; DISPLAY_VERSION?: string }

const ESC = '\x1b['
const RESET = `${ESC}0m`
const DIM = `${ESC}2m`
const BOLD = `${ESC}1m`
const rgb = (r: number, g: number, b: number) => `${ESC}38;2;${r};${g};${b}m`

/** eDEX-like console: white / cool grey log (no red). */
const FG = rgb(235, 238, 245)
const FG_DIM = rgb(148, 154, 168)
const FG_MUTE = rgb(110, 118, 132)
const FG_BRIGHT = rgb(255, 255, 255)

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms))
}

function scale(ms: number): number {
  if (isEnvTruthy(process.env.OPENTONY_BOOT_FAST)) {
    return Math.max(6, Math.floor(ms * 0.32))
  }
  return ms
}

/** Pacing loosely mirrors `displayLine()` in eDEX-UI `src/_renderer.js`. */
function delayAfterLine(index: number, total: number): number {
  if (index === 1) return 450
  if (index === 3) return 500
  if (index >= 4 && index < 20) return 32
  if (index === 20) return 380
  if (index >= 21 && index < 34) return 24
  if (index >= total - 2) return 280
  return Math.max(18, Math.floor((1 - index / 120) ** 3 * 28))
}

async function playTitleGlitch(): Promise<void> {
  const ver = (typeof MACRO !== 'undefined' && MACRO.DISPLAY_VERSION) ?? (typeof MACRO !== 'undefined' && MACRO.VERSION) ?? '0.0.0'
  const title = ' O P E N   T O N Y '
  const frames = [
    `${DIM}${FG_MUTE}${title}${RESET}`,
    `${BOLD}${FG_BRIGHT}${title}${RESET}`,
    `${DIM}${FG_DIM}${title}${RESET}`,
    `${BOLD}${FG}${title}${RESET}`,
    `${FG_DIM}${title}${RESET}`,
    `${BOLD}${FG_BRIGHT}${title}${RESET}`,
  ]
  for (const frame of frames) {
    process.stdout.write(`\r${ESC}2K${frame}`)
    await sleep(scale(90))
  }
  process.stdout.write(
    `\r${ESC}2K${DIM}${FG_DIM}${title}${RESET}  ${FG_BRIGHT}v${ver}${RESET}\n`,
  )
  await sleep(scale(220))
}

export async function playEdexStyleBoot(): Promise<void> {
  if (process.env.CI || !process.stdout.isTTY) return
  if (isEnvTruthy(process.env.OPENTONY_NO_BOOT)) return

  process.stdout.write(`${ESC}2J${ESC}3J${ESC}H`)

  const bootLines = [...getBootLines()]
  const total = bootLines.length
  const dimLine = (s: string) => `${FG_DIM}${s}${RESET}`

  for (let i = 0; i < total; i++) {
    const line = bootLines[i]
    const isLastBootLine = i === total - 1
    if (isLastBootLine) {
      process.stdout.write(`${BOLD}${FG_BRIGHT}● ${line}${RESET}\n`)
    } else {
      process.stdout.write(`${dimLine(line)}\n`)
    }
    if (i < total - 1) {
      await sleep(scale(delayAfterLine(i, total)))
    }
  }

  await sleep(scale(260))
  await playTitleGlitch()
  await sleep(scale(120))
  process.stdout.write(`${ESC}2J${ESC}3J${ESC}H`)
}
