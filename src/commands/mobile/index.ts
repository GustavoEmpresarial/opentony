import type { Command } from '../../commands.js'

const mobile = {
  type: 'local',
  name: 'mobile',
  description: 'Configure Telegram chat relay',
  supportsNonInteractive: true,
  argumentHint: '[channels|telegram <status|on|off|token|chats|clear-token|clear-chats>]',
  load: () => import('./mobile.js'),
} satisfies Command

export default mobile
