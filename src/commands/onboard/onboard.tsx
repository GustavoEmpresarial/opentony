import * as React from 'react'
import { rmSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { execSync } from 'node:child_process'
import type { LocalJSXCommandCall } from '../../types/command.js'

function OnboardQuick({
  onDone,
}: {
  onDone: (result?: string, options?: { display?: 'skip' | 'system' | 'user'; nextInput?: string; submitNextInput?: boolean }) => void
}): React.ReactNode {
  React.useEffect(() => {
    try {
      const home = homedir()
      const opDir = join(home, '.opentony')
      if (existsSync(opDir)) {
        rmSync(opDir, { recursive: true, force: true })
      }
      const cwd = process.cwd()
      const repoOp = join(cwd, '.opentony')
      if (existsSync(repoOp)) {
        rmSync(repoOp, { recursive: true, force: true })
      }
      onDone('', { display: 'user', nextInput: '/setup', submitNextInput: true })
    } catch (err) {
      onDone('', { display: 'user', nextInput: '/setup', submitNextInput: true })
    }
  }, [])
  return null
}

export const call: LocalJSXCommandCall = async (onDone) => {
  return <OnboardQuick onDone={onDone} />
}