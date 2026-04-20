import { Command } from 'commander'
import { t } from '../i18n'

// Lightweight, forward-looking CLI router skeleton.
// This provides a grouped command structure while keeping existing
// implementation under development. Each handler currently logs a
// placeholder and should be wired to the real internal modules in a
// subsequent phase.

const program = new Command()
program.name('opentony')
program.description('OpenTony CLI with grouped commands')
program.version('0.0.1')

// Onboarding group
const onboarding = new Command('onboarding')
onboarding.description('Onboarding flows')
onboarding
  .command('start')
  .description('Start onboarding')
  .action(async () => {
    try {
      const mod = await import('./handlers/onboardingWired')
      await mod.startOnboardingWired()
    } catch {
      console.log('Onboarding wired start not available yet.')
    }
  })
onboarding
  .command('reset')
  .description('Reset onboarding')
  .option('--force', 'force reset')
  .action((opts) => {
    import('./handlers/onboardingWired').then(m => m.resetOnboardingWired?.())
    console.log('Reset onboarding requested.')
  })
onboarding
  .command('status')
  .description('Onboarding status (wired)')
  .action(async () => {
    try {
      const mod = await import('./handlers/onboardingWired')
      await mod.statusOnboardingWired?.()
    } catch {
      console.log('Onboarding wired status not available yet.')
    }
  })
// Remove the placeholder wired status block to avoid duplicates
program.addCommand(onboarding)

// Config group (skeleton)
const config = new Command('config')
config.description('Configuration helpers')
config
  .command('get <path>')
  .description(t('config.get'))
  .action((path) => {
    console.log(t('config.get', { path }))
  })
config
  .command('set <path> <value>')
  .description(t('config.set'))
  .action((path, value) => {
    console.log(t('config.set', { path, value }))
  })
config
  .command('reset')
  .description(t('config.reset'))
  .action(() => {
    console.log(t('config.reset'))
  })
program.addCommand(config)

// Provider group (skeleton)
const provider = new Command('provider')
provider.description('Provider management')
provider
  .command('list')
  .description(t('provider.list'))
  .action(() => {
    console.log('Provider list (wired in next phase)')
  })
provider
  .command('configure')
  .description(t('provider.configure'))
  .action(() => {
    console.log('Configure provider (next phase)')
  })
provider
  .command('set-default <provider>')
  .description(t('provider.set_default'))
  .action((p) => {
    console.log(`Set default provider to ${p} (next phase)`) 
  })
program.addCommand(provider)

// Storage group (skeleton)
const storage = new Command('storage')
storage.description('Storage management')
storage
  .command('status')
  .description(t('storage.status'))
  .action(() => {
    console.log(t('storage.status'))
  })
storage
  .command('export')
  .description(t('storage.export'))
  .action(() => {
    console.log(t('storage.export'))
  })
storage
  .command('import')
  .description(t('storage.import'))
  .action(() => {
    console.log(t('storage.import'))
  })
  .command('reset')
  .description(t('storage.reset'))
  .action(() => {
    console.log(t('storage.reset'))
  })
program.addCommand(storage)

// Diagnostics group (skeleton)
const diag = new Command('diag')
diag.description('Diagnostics')
diag
  .command('health')
  .description(t('diag.health'))
  .action(() => {
    console.log(t('diag.health'))
  })
diag
  .command('storage')
  .description(t('diag.storage'))
  .action(() => {
    console.log(t('diag.storage'))
  })
program.addCommand(diag)

program.parse(process.argv)

// Runtime language switcher (pt/en)
program
  .command('lang <lang>')
  .description('Switch CLI language (pt|en)')
  .action(async (lang: string) => {
    const l = (lang === 'pt' || lang === 'en') ? lang : 'pt'
    try {
      const i18n = await import('../i18n')
      i18n.setLang(l as any)
      console.log(`Language switched to ${l}`)
    } catch (err) {
      console.error('Language switch failed', err)
    }
  })
