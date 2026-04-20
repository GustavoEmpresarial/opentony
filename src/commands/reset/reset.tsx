import * as React from 'react'
import { Box, Text } from '../../ink.js'

import TextInput from '../../components/TextInput.js'
import { Dialog } from '../../components/design-system/Dialog.js'
import { LoadingState } from '../../components/design-system/LoadingState.js'
import type { LocalJSXCommandCall } from '../../types/command.js'
import { executeFullReset, getResetWarningText, isResetConfirmationAccepted } from './resetCore.js'

type Phase = 'confirm' | 'running' | 'done'

import { t, tf } from '../../i18n/index.js'

const resetText = (key: string): string => t(`commands.reset.${key}`)
const resetTextf = (
  key: string,
  vars: Record<string, string | number>,
): string => tf(`commands.reset.${key}`, vars)



function ResetWizard({
  onDone,
}: {
  onDone: (
    result?: string,
    options?: {
      display?: 'skip' | 'system' | 'user'
      nextInput?: string
      submitNextInput?: boolean
    },
  ) => void
}): React.ReactNode {
  const [phase, setPhase] = React.useState<Phase>('confirm')
  const [confirmValue, setConfirmValue] = React.useState('')
  const [doneResult, setDoneResult] = React.useState<{
    message: string
    nextInput: string
  } | null>(null)

  React.useEffect(() => {
    if (phase !== 'running') return
    let cancelled = false
    void (async () => {
      const run = await executeFullReset()
      if (!cancelled) {
        const okCount = run.results.filter(item => item.status === 'success').length
        const suffix =
          run.errors.length > 0
            ? resetTextf('forceSuffix', { count: run.errors.length })
            : resetText('forceSuccess')
        setDoneResult({
          message: `${resetTextf('doneLine', { ok: okCount, total: run.results.length })}${suffix}`,
          nextInput: '/setup',
        })
        setPhase('done')
      }
    })()
    return () => {
      cancelled = true
    }
  }, [phase])

  React.useEffect(() => {
    if (phase !== 'done' || !doneResult) return
    onDone(doneResult.message, {
      display: 'system',
      nextInput: doneResult.nextInput,
      submitNextInput: true,
    })
  }, [doneResult, onDone, phase])

  if (phase === 'running') {
    return <LoadingState message={resetText('loading')} />
  }

  if (phase === 'done') {
    return null
  }

  const yesConfirm = t('common.yes').toLowerCase();
  return (
    <Dialog
      title={resetText('titleDanger')}
      onCancel={() => onDone(resetText('aborted'), { display: 'system' })}
      color="warning"
    >
      <Box flexDirection="column" gap={1}>
        <Text color="warning">{getResetWarningText()}</Text>
        <Text>{resetTextf('confirmPrompt', { yes: yesConfirm })}</Text>
        <TextInput
          value={confirmValue}
          onChange={setConfirmValue}
          onSubmit={value => {
            if (value.trim().toLowerCase() !== yesConfirm) {
              onDone(resetTextf('abortedMismatch', { yes: yesConfirm }), {
                display: 'system',
              })
              return
            }
            setPhase('running')
          }}
          placeholder={resetTextf('confirmPlaceholder', { yes: yesConfirm })}
          focus
          showCursor
          columns={40}
          cursorOffset={confirmValue.length}
          onChangeCursorOffset={() => {}}
        />
      </Box>
    </Dialog>
  )
}

export const call: LocalJSXCommandCall = async (onDone, _context, args) => {
  const trimmed = (args ?? '').trim().toLowerCase()
  if (trimmed === '--help' || trimmed === '-h' || trimmed === 'help') {
    onDone(resetTextf('usage', { yes: t('common.yes').toLowerCase() }), { display: 'system' })
    return
  }

  if (trimmed === '--force' || trimmed === '-f') {
    const result = await executeFullReset()
    const okCount = result.results.filter(item => item.status === 'success').length
    const suffix =
      result.errors.length > 0
        ? resetTextf('forceSuffix', { count: result.errors.length })
        : resetText('forceSuccess')
    onDone(`${resetTextf('doneLine', { ok: okCount, total: result.results.length })}${suffix}`, {
      display: 'system',
      nextInput: '/setup',
      submitNextInput: true,
    })
    return
  }

  return <ResetWizard onDone={onDone} />
}
