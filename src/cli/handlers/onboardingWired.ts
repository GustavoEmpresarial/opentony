import path from 'path'
import { existsSync, rmSync } from 'fs'
import { t } from '../../i18n'

export async function startOnboardingWired(): Promise<void> {
  console.log(t('onboarding.start'))
  try {
    const mod = await import('../../projectOnboardingState.js')
    const isComplete = typeof mod.isProjectOnboardingComplete === 'function' ? await mod.isProjectOnboardingComplete() : false
    if (isComplete) {
      console.log(t('onboarding.status_complete'))
      return
    }
    const steps = typeof mod.getSteps === 'function' ? mod.getSteps() : []
    console.log(t('onboarding.steps_title'))
    steps.forEach((s: any, idx: number) => {
      const stepText = s?.text ?? ''
      console.log(`  ${idx + 1}. ${stepText}`)
    })
    // Mark seen and optionally complete
    if (typeof mod.incrementProjectOnboardingSeenCount === 'function') {
      mod.incrementProjectOnboardingSeenCount()
    }
    if (typeof mod.maybeMarkProjectOnboardingComplete === 'function') {
      // best-effort; some flows don't expose a return value
      try { mod.maybeMarkProjectOnboardingComplete() } catch {}
    }
  } catch (e) {
    console.error('Onboarding wired error:', e)
  }
}

export function resetOnboardingWired(): void {
  try {
    // Best-effort: remove workspace markers if present
    const cwd = process.cwd()
    const agentPath = path.join(cwd, 'AGENTS.md')
    const claudePath = path.join(cwd, 'CLAUDE.md')
    let removed = false
    if (existsSync(agentPath)) { rmSync(agentPath, { recursive: false, force: true }); removed = true }
    if (existsSync(claudePath)) { rmSync(claudePath, { recursive: false, force: true }); removed = true }
    if (removed) console.log(t('onboarding.workspace_markers_removed'))
    else console.log('No onboarding workspace markers found to remove.')
  } catch (err) {
    console.error('Onboarding wired reset error:', err)
  }
}

export async function statusOnboardingWired(): Promise<void> {
  try {
    const mod = await import('../../projectOnboardingState.js')
    const complete = typeof mod.isProjectOnboardingComplete === 'function' ? await mod.isProjectOnboardingComplete() : false
    const steps = typeof mod.getSteps === 'function' ? mod.getSteps() : []
    console.log(`${t('onboarding.status')} ${complete ? t('onboarding.status_complete') : t('onboarding.status_incomplete')}`)
    if (steps.length > 0) {
      console.log(t('onboarding.steps_title'))
    }
    steps.forEach((s: any, idx: number) => {
      const tstep = s?.text ?? ''
      console.log(`  ${idx + 1}. ${tstep}`)
    })
  } catch (e) {
    console.error('Onboarding wired status error:', e)
  }
}
