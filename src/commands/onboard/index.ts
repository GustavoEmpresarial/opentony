/**
 * Onboard command - quick reset to factory defaults and start fresh setup.
 * Type: local-jsx for interactive UI.
 */
import type { Command } from '../../commands.js'
import { executeFullReset } from './reset/resetCore.js'

const onboard = {
  type: 'local-jsx',
  name: 'onboard',
  aliases: ['onboard-now', 'fresh', 'newstart'],
  description: 'Reset OpenTony to factory defaults and start fresh setup',
  load: () => import('./onboard.js'),
} satisfies Command

export default onboard