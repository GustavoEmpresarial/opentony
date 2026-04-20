// Lightweight i18n helper - English only.
export type Lang = 'en'

type LocaleMap = {
  onboarding: {
    start: string
    status: string
    status_complete: string
    status_incomplete: string
    steps_title: string
    workspace_markers_removed: string
    workspace_markers_not_found: string
  }
  cli: {
    language_changed: string
    language_select: string
  }
  diag: {
    health: string
    storage: string
  }
  storage: {
    status: string
    export: string
    import: string
    reset: string
  }
  config: {
    get: string
    set: string
    reset: string
  }
  provider: {
    list: string
    configure: string
    set_default: string
  }
  errors: {
    unknown: string
  }
}

const LOCALES: Record<Lang, LocaleMap> = {
  en: {
    onboarding: {
      start: 'Starting onboarding...',
      status: 'Onboarding status',
      status_complete: 'complete',
      status_incomplete: 'incomplete',
      steps_title: 'Onboarding steps:',
      workspace_markers_removed: 'Onboarding workspace markers removed.',
      workspace_markers_not_found: 'No onboarding workspace markers found.'
    },
    cli: {
      language_changed: 'Language switched to {{lang}}',
      language_select: 'Select language'
    },
    diag: {
      health: 'Health check',
      storage: 'Storage diagnostics'
    },
    storage: {
      status: 'Storage status',
      export: 'Export storage',
      import: 'Import storage',
      reset: 'Reset storage'
    },
    config: {
      get: 'Get configuration',
      set: 'Set configuration',
      reset: 'Reset configuration'
    },
    provider: {
      list: 'List providers',
      configure: 'Configure provider',
      set_default: 'Set default provider'
    },
    errors: {
      unknown: 'Unknown error'
    }
  }
}

let currentLang: Lang = 'en'

export function t(key: string, vars?: Record<string, string>): string {
  const parts = key.split('.')
  let node: any = LOCALES[currentLang]
  for (const p of parts) {
    if (!node) break
    node = node[p as keyof typeof node]
  }
  let result = typeof node === 'string' ? node : key
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      result = result.replace(`{{${k}}}`, v)
    }
  }
  return result
}

export function setLang(_lang: any) {
  currentLang = 'en'
}
