import { mkdirSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { importProviderProfiles } from '../../utils/providerProfiles.js'
import { saveGlobalConfig } from '../../utils/config.js'
import type { ThemeSetting } from '../../utils/theme.js'
import { updateSettingsForSource } from '../../utils/settings/settings.js'

export type SetupProvider = {
  id: string
  name: string
  baseUrl: string
  apiKey?: string
  model: string
}

export type SetupMcpServer = {
  name: string
  url: string
}

export type SetupSelections = {
  locale: string
  providers: SetupProvider[]
  defaultModel: string
  mcpServers: SetupMcpServer[]
  ideIntegrations: string[]
  theme: ThemeSetting
}

export type ProviderCheckResult = {
  ok: boolean
  message: string
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

function parseModelListForSetup(modelInput: string): string[] {
  return modelInput
    .split(',')
    .map(model => model.trim())
    .filter(Boolean)
}

function estimateContextWindow(model: string): number | null {
  const normalized = model.toLowerCase()
  if (/(gpt-4\.1|gpt-4o|claude-3\.7|claude-3\.5|gemini-1\.5|o3|o1)/.test(normalized)) {
    return 128_000
  }
  if (/(mini|haiku|small|flash|7b|8b)/.test(normalized)) {
    return 32_000
  }
  return null
}

export async function validateProviderConnectivity(
  provider: SetupProvider,
  fetchImpl: typeof fetch = fetch,
): Promise<ProviderCheckResult> {
  const baseUrl = normalizeBaseUrl(provider.baseUrl)
  const isLocal = baseUrl.startsWith('http://localhost') || baseUrl.startsWith('http://127.0.0.1')
  const probeUrl = isLocal
    ? `${baseUrl.replace(/\/v1$/, '')}/api/tags`
    : `${baseUrl}/models`
  const headers: Record<string, string> = {}
  if (provider.apiKey && !isLocal) {
    headers.Authorization = `Bearer ${provider.apiKey}`
  }

  try {
    const response = await fetchImpl(probeUrl, {
      method: 'GET',
      headers,
    })
    if (!response.ok) {
      const body = await response.text()
      return {
        ok: false,
        message: `HTTP ${response.status}${body ? `: ${body.slice(0, 120)}` : ''}`,
      }
    }
    return { ok: true, message: 'Connectivity check passed' }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    return { ok: false, message }
  }
}

export function describeModelForWizard(model: string): string {
  const context = estimateContextWindow(model)
  const contextText = context ? `${Math.round(context / 1000)}k ctx` : 'ctx unknown'
  const costTier = /(mini|flash|haiku|small|8b|7b)/i.test(model)
    ? 'low'
    : /(opus|o1|o3|70b|120b|large)/i.test(model)
      ? 'high'
      : 'medium'
  return `${model} · ${contextText} · cost ${costTier}`
}

export function collectCandidateModels(selections: SetupSelections): string[] {
  const models = new Set<string>()
  for (const provider of selections.providers) {
    for (const model of parseModelListForSetup(provider.model)) {
      models.add(model)
    }
  }
  return [...models]
}

export function persistSetupSelectionsAtomically(
  selections: SetupSelections,
  cwd: string = process.cwd(),
): string {
  const targetPath = join(cwd, '.opentony', 'setup-wizard.json')
  const tempPath = `${targetPath}.${randomUUID()}.tmp`
  mkdirSync(dirname(targetPath), { recursive: true })
  writeFileSync(tempPath, `${JSON.stringify(selections, null, 2)}\n`, 'utf8')
  renameSync(tempPath, targetPath)

  // Persist core choices into existing stores.
  saveGlobalConfig(current => ({
    ...current,
    theme: selections.theme,
    autoConnectIde: selections.ideIntegrations.length > 0,
  }))

  updateSettingsForSource('userSettings', {
    env: {
      OPENTONY_UI_LOCALE: selections.locale,
      ...(selections.defaultModel
        ? { OPENAI_MODEL: selections.defaultModel }
        : {}),
    },
  })

  importProviderProfiles(
    selections.providers.map(provider => ({
      provider: 'openai',
      name: provider.name,
      baseUrl: provider.baseUrl,
      model: provider.model,
      apiKey: provider.apiKey ?? '',
    })),
    { makeLastActive: false },
  )
  return targetPath
}
