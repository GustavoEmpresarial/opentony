import type { Command } from '../../commands.js'

const system = {
  type: 'local',
  name: 'system',
  aliases: ['restart-all'],
  description:
    'Manage OpenTony stack (start/stop/restart/update/autostart)',
  supportsNonInteractive: true,
  argumentHint:
    '[status|start|stop|restart|update|refresh|autostart <on|off|status>]',
  load: () => import('./system.js'),
} satisfies Command

export default system
