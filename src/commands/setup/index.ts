/**
 * Setup command - interactive first-time configuration wizard.
 * Type: local-jsx for interactive multi-step wizard.
 */
import type { Command } from '../../commands.js'

const setup = {
  type: 'local-jsx',
  name: 'setup',
  description: 'Interactive first-time configuration wizard',
  load: () => import('./setup.js'),
} satisfies Command

export default setup