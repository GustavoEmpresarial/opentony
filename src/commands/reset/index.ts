/**
 * Reset command - complete wipe of OpenTony state and configuration.
 * Type: local-jsx for interactive confirmation dialog.
 */
import type { Command } from '../../commands.js'

const reset = {
  type: 'local-jsx',
  name: 'reset',
  description: 'Wipe all OpenTony state and configuration, then run setup',
  load: () => import('./reset.js'),
} satisfies Command

export default reset