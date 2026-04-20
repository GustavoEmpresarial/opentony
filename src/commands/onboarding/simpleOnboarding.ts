import { existsSync, writeFileSync, rmSync } from 'fs'
import { join } from 'path'
import { cwd } from 'process'
import { t } from '../../i18n/index.js'

export function startOnboarding(): void {
  const base = cwd()
  const agentPath = join(base, 'AGENTS.md')
  const claudePath = join(base, 'CLAUDE.md')
  if (!existsSync(agentPath) && !existsSync(claudePath)) {
    writeFileSync(agentPath, '# AGENTS.md\n', 'utf8')
    writeFileSync(claudePath, '# CLAUDE.md\n', 'utf8')
    console.log(t('onboarding.workspaceInitialized'))
  } else {
    console.log(t('onboarding.workspaceAlreadyInitialized'))
  }
}

export function resetOnboarding(): void {
  const base = cwd()
  const agentPath = join(base, 'AGENTS.md')
  const claudePath = join(base, 'CLAUDE.md')
  let removed = false
  if (existsSync(agentPath)) {
    rmSync(agentPath, { force: true })
    removed = true
  }
  if (existsSync(claudePath)) {
    rmSync(claudePath, { force: true })
    removed = true
  }
  if (removed) console.log(t('onboarding.workspaceFilesRemoved'))
  else console.log(t('onboarding.workspaceFilesNotFound'))
}
