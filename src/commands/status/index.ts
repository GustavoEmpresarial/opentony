import { t } from '../../i18n/index.js'
import type { Command } from '../../commands.js'

const status = {
  type: 'local-jsx',
  name: 'status',
  description: t('cmd.status.description'),
  immediate: true,
  load: () => import('./status.js'),
} satisfies Command

export default status
