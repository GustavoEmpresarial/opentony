import { randomBytes } from 'crypto'
import {
  getProjectPathForConfig,
  getGlobalConfig,
  saveGlobalConfig,
  type ProviderProfile,
} from './config.js'
import { isEnvTruthy } from './envUtils.js'
import {
  APP_KV_KEY_PROVIDER_PROFILES_SNAPSHOT,
  APP_KV_NAMESPACE_PROVIDER_PROFILES,
  deleteAppKv,
  getAppKvJson,
  persistProviderProfilesSnapshotToSqlite,
} from '../persistence/sqlite/index.js'
import type { ModelOption } from './model/modelOptions.js'
import { getPrimaryModel, parseModelList } from './providerModels.js'

export type ProviderPreset =
  | 'anthropic'
  | 'ollama'
  | 'ollama-cloud'
  | 'openai'
  | 'moonshotai'
  | 'deepseek'
  | 'gemini'
  | 'mistral'
  | 'together'
  | 'groq'
  | 'azure-openai'
  | 'openrouter'
  | 'lmstudio'
  | 'custom'
  | 'nvidia-nim'
  | 'minimax'

export type ProviderProfileInput = {
  /** When set, the profile is stored with this id (used by web/API sync). */
  id?: string
  provider?: ProviderProfile['provider']
  name: string
  baseUrl: string
  model: string
  apiKey?: string
}

export type ProviderPresetDefaults = Omit<ProviderProfileInput, 'provider'> & {
  provider: ProviderProfile['provider']
  requiresApiKey: boolean
}

const DEFAULT_OLLAMA_BASE_URL = 'http://localhost:11434/v1'
const DEFAULT_OLLAMA_CLOUD_BASE_URL = 'https://ollama.com/v1'
const DEFAULT_OLLAMA_MODEL = 'llama3.1:8b'
const DEFAULT_OLLAMA_CLOUD_MODEL = 'gpt-oss:120b'
const PROFILE_ENV_APPLIED_FLAG = 'CLAUDE_CODE_PROVIDER_PROFILE_ENV_APPLIED'
const PROFILE_ENV_APPLIED_ID = 'CLAUDE_CODE_PROVIDER_PROFILE_ENV_APPLIED_ID'
const LEGACY_GQWEN_API_KEY = 'gqwen'

function normalizeComparableUrl(value: string | undefined): string {
  return trimValue(value).toLowerCase().replace(/\/+$/, '')
}

function isLegacyGqwenInjectedOpenAiEnv(processEnv: NodeJS.ProcessEnv): boolean {
  const apiKey = trimOrUndefined(processEnv.OPENAI_API_KEY)?.toLowerCase()
  if (apiKey !== LEGACY_GQWEN_API_KEY) {
    return false
  }
  const baseUrl = normalizeComparableUrl(processEnv.OPENAI_BASE_URL)
  return (
    baseUrl === 'http://localhost:3105' ||
    baseUrl === 'http://localhost:3105/v1' ||
    baseUrl === 'http://127.0.0.1:3105' ||
    baseUrl === 'http://127.0.0.1:3105/v1'
  )
}

/** Shell had OpenAI routing before Provider Manager markers were applied. */
function isExplicitShellOpenAiWithoutManagerMarkers(
  processEnv: NodeJS.ProcessEnv,
): boolean {
  return (
    isEnvTruthy(processEnv.CLAUDE_CODE_USE_OPENAI) &&
    !isEnvTruthy(processEnv[PROFILE_ENV_APPLIED_FLAG]) &&
    !isLegacyGqwenInjectedOpenAiEnv(processEnv)
  )
}

function trimValue(value: string | undefined): string {
  return value?.trim() ?? ''
}

function trimOrUndefined(value: string | undefined): string | undefined {
  const trimmed = trimValue(value)
  return trimmed.length > 0 ? trimmed : undefined
}

function normalizeBaseUrl(value: string): string {
  return trimValue(value).replace(/\/+$/, '')
}

function sanitizeProfile(profile: ProviderProfile): ProviderProfile | null {
  const id = trimValue(profile.id)
  const name = trimValue(profile.name)
  const provider = profile.provider === 'anthropic' ? 'anthropic' : 'openai'
  const baseUrl = normalizeBaseUrl(profile.baseUrl)
  const model = trimValue(profile.model)

  if (!id || !name || !baseUrl || !model) {
    return null
  }

  return {
    id,
    name,
    provider,
    baseUrl,
    model,
    apiKey: trimOrUndefined(profile.apiKey),
  }
}

function sanitizeProfiles(profiles: ProviderProfile[] | undefined): ProviderProfile[] {
  const seen = new Set<string>()
  const sanitized: ProviderProfile[] = []

  for (const profile of profiles ?? []) {
    const normalized = sanitizeProfile(profile)
    if (!normalized || seen.has(normalized.id)) {
      continue
    }
    seen.add(normalized.id)
    sanitized.push(normalized)
  }

  return sanitized
}

function nextProfileId(): string {
  return `provider_${randomBytes(6).toString('hex')}`
}

function mirrorManagedProviderProfilesToSqlite(config = getGlobalConfig()): void {
  const list = config.providerProfiles ?? []
  if (list.length === 0) {
    const projectPath = getProjectPathForConfig()
    console.log(`[opentony] mirrorManagedProviderProfilesToSqlite: empty global config for project ${projectPath}`)
    persistProviderProfilesSnapshotToSqlite({
      activeProviderProfileId: null,
      providerProfiles: [],
    })
    return
  }
  
  console.log(`[opentony] mirrorManagedProviderProfilesToSqlite: syncing ${list.length} profiles to SQLite`)
  persistProviderProfilesSnapshotToSqlite({
    activeProviderProfileId: config.activeProviderProfileId ?? null,
    providerProfiles: list,
  })
}

/**
 * Restores Provider Manager profiles from the project SQLite snapshot
 * (`<cwd>/.opentony/app-config.sqlite`) into the user global config when the
 * latter has no saved profiles yet — e.g. new machine with only the repo
 * folder, or an empty `~/.opentony` global file.
 *
 * - `OPENTONY_SKIP_SQLITE_PROVIDER_HYDRATE=1` — disable.
 * - `OPENTONY_FORCE_SQLITE_PROVIDER_IMPORT=1` — overwrite existing global
 *   profiles with the DB snapshot (opt-in; do not use with untrusted repos).
 */
export function hydrateProviderProfilesFromProjectSqlite(): void {
  if (process.env.OPENTONY_SKIP_SQLITE_PROVIDER_HYDRATE === '1') {
    console.log(`[opentony] hydrateProviderProfilesFromProjectSqlite: skipped via OPENTONY_SKIP_SQLITE_PROVIDER_HYDRATE`)
    return
  }

  let raw: string | null
  try {
    raw = getAppKvJson(
      APP_KV_NAMESPACE_PROVIDER_PROFILES,
      APP_KV_KEY_PROVIDER_PROFILES_SNAPSHOT,
    )
  } catch (err) {
    console.log(`[opentony] hydrateProviderProfilesFromProjectSqlite: no existing snapshot found`)
    return
  }
  if (!raw) {
    console.log(`[opentony] hydrateProviderProfilesFromProjectSqlite: empty snapshot`)
    return
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (err) {
    console.warn(`[opentony] hydrateProviderProfilesFromProjectSqlite: failed to parse snapshot:`, err)
    return
  }
  if (!parsed || typeof parsed !== 'object') {
    console.warn(`[opentony] hydrateProviderProfilesFromProjectSqlite: invalid snapshot format`)
    return
  }

  const obj = parsed as {
    activeProviderProfileId?: unknown
    providerProfiles?: unknown
  }

  const fromSnap = Array.isArray(obj.providerProfiles)
    ? (obj.providerProfiles as ProviderProfile[])
    : []
  const profiles = sanitizeProfiles(fromSnap)
  if (profiles.length === 0) {
    console.log(`[opentony] hydrateProviderProfilesFromProjectSqlite: no valid profiles in snapshot`)
    try {
      deleteAppKv(
        APP_KV_NAMESPACE_PROVIDER_PROFILES,
        APP_KV_KEY_PROVIDER_PROFILES_SNAPSHOT,
      )
    } catch (err) {
      console.warn(`[opentony] hydrateProviderProfilesFromProjectSqlite: failed to delete empty snapshot:`, err)
    }
    return
  }

  const current = getGlobalConfig()
  const forceImport = process.env.OPENTONY_FORCE_SQLITE_PROVIDER_IMPORT === '1'
  
  // Log current state for debugging
  console.log(`[opentony] hydrateProviderProfilesFromProjectSqlite: current has ${current.providerProfiles?.length ?? 0} profiles, snapshot has ${profiles.length} profiles, forceImport: ${forceImport}`)
  
  if (hasProviderProfiles(current) && !forceImport) {
    console.log(`[opentony] hydrateProviderProfilesFromProjectSqlite: skipping import - existing profiles found`)
    return
  }

  const activeFromSnap =
    typeof obj.activeProviderProfileId === 'string'
      ? obj.activeProviderProfileId.trim()
      : ''
  const activeId =
    activeFromSnap && profiles.some(p => p.id === activeFromSnap)
      ? activeFromSnap
      : profiles[0]!.id

  console.log(`[opentony] hydrateProviderProfilesFromProjectSqlite: importing ${profiles.length} profiles, setting active: ${activeId}`)

  saveGlobalConfig(c => ({
    ...c,
    providerProfiles: profiles,
    activeProviderProfileId: activeId,
  }))

  mirrorManagedProviderProfilesToSqlite()
}

function toProfile(
  input: ProviderProfileInput,
  id: string = nextProfileId(),
): ProviderProfile | null {
  return sanitizeProfile({
    id,
    provider: input.provider ?? 'openai',
    name: input.name,
    baseUrl: input.baseUrl,
    model: input.model,
    apiKey: input.apiKey,
  })
}

function getModelCacheByProfile(
  profileId: string,
  config = getGlobalConfig(),
): ModelOption[] {
  return config.openaiAdditionalModelOptionsCacheByProfile?.[profileId] ?? []
}

export function getProviderPresetDefaults(
  preset: ProviderPreset,
): ProviderPresetDefaults {
  switch (preset) {
    case 'anthropic':
      return {
        provider: 'anthropic',
        name: 'Anthropic',
        baseUrl: process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com',
        model: process.env.ANTHROPIC_MODEL ?? 'claude-sonnet-4-6',
        apiKey: process.env.ANTHROPIC_API_KEY ?? '',
        requiresApiKey: true,
      }
    case 'openai':
      return {
        provider: 'openai',
        name: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        model: 'gpt-5.3-codex',
        apiKey: '',
        requiresApiKey: true,
      }
    case 'moonshotai':
      return {
        provider: 'openai',
        name: 'Moonshot AI',
        baseUrl: 'https://api.moonshot.ai/v1',
        model: 'kimi-k2.5',
        apiKey: '',
        requiresApiKey: true,
      }
    case 'deepseek':
      return {
        provider: 'openai',
        name: 'DeepSeek',
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        apiKey: '',
        requiresApiKey: true,
      }
    case 'gemini':
      return {
        provider: 'openai',
        name: 'Google Gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        model: 'gemini-3-flash-preview',
        apiKey: '',
        requiresApiKey: true,
      }
    case 'mistral':
      return {
        provider: 'openai',
        name: 'Mistral',
        baseUrl: 'https://api.mistral.ai/v1',
        model: 'devstral-latest',
        apiKey: '',
        requiresApiKey: true
      }
    case 'together':
      return {
        provider: 'openai',
        name: 'Together AI',
        baseUrl: 'https://api.together.xyz/v1',
        model: 'Qwen/Qwen3.5-9B',
        apiKey: '',
        requiresApiKey: true,
      }
    case 'groq':
      return {
        provider: 'openai',
        name: 'Groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        model: 'llama-3.3-70b-versatile',
        apiKey: '',
        requiresApiKey: true,
      }
    case 'azure-openai':
      return {
        provider: 'openai',
        name: 'Azure OpenAI',
        baseUrl: 'https://YOUR-RESOURCE-NAME.openai.azure.com/openai/v1',
        model: 'YOUR-DEPLOYMENT-NAME',
        apiKey: '',
        requiresApiKey: true,
      }
    case 'openrouter':
      return {
        provider: 'openai',
        name: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        model: 'openai/gpt-5-mini',
        apiKey: '',
        requiresApiKey: true,
      }
    case 'lmstudio':
      return {
        provider: 'openai',
        name: 'LM Studio',
        baseUrl: 'http://localhost:1234/v1',
        model: 'local-model',
        apiKey: '',
        requiresApiKey: false,
      }
    case 'custom':
      return {
        provider: 'openai',
        name: 'Custom OpenAI-compatible',
        baseUrl:
          process.env.OPENAI_BASE_URL ??
          process.env.OPENAI_API_BASE ??
          DEFAULT_OLLAMA_BASE_URL,
        model: process.env.OPENAI_MODEL ?? DEFAULT_OLLAMA_MODEL,
        apiKey: process.env.OPENAI_API_KEY ?? '',
        requiresApiKey: false,
      }
    case 'nvidia-nim':
      return {
        provider: 'openai',
        name: 'NVIDIA NIM',
        baseUrl: 'https://integrate.api.nvidia.com/v1',
        model: 'nvidia/llama-3.1-nemotron-70b-instruct',
        apiKey: process.env.NVIDIA_API_KEY ?? '',
        requiresApiKey: true,
      }
    case 'minimax':
      return {
        provider: 'openai',
        name: 'MiniMax',
        baseUrl: 'https://api.minimax.io/v1',
        model: 'MiniMax-M2.5',
        apiKey: process.env.MINIMAX_API_KEY ?? '',
        requiresApiKey: true,
      }
    case 'ollama-cloud':
      return {
        provider: 'openai',
        name: 'Ollama Cloud',
        baseUrl: DEFAULT_OLLAMA_CLOUD_BASE_URL,
        model: process.env.OPENAI_MODEL ?? DEFAULT_OLLAMA_CLOUD_MODEL,
        apiKey: process.env.OLLAMA_API_KEY ?? process.env.OPENAI_API_KEY ?? '',
        requiresApiKey: true,
      }
    case 'ollama':
    default:
      return {
        provider: 'openai',
        name: 'Ollama',
        baseUrl: DEFAULT_OLLAMA_BASE_URL,
        model: process.env.OPENAI_MODEL ?? DEFAULT_OLLAMA_MODEL,
        apiKey: '',
        requiresApiKey: false,
      }
  }
}

export function getProviderProfiles(
  config = getGlobalConfig(),
): ProviderProfile[] {
  const configProfiles = sanitizeProfiles(config.providerProfiles)
  if (configProfiles.length > 0) {
    return configProfiles
  }

  // Fall back to the project SQLite snapshot when the in-memory/global config
  // has not been hydrated yet. This keeps startup import working without
  // letting a stale empty snapshot mask profiles just written in this process.
  try {
    const raw = getAppKvJson(
      APP_KV_NAMESPACE_PROVIDER_PROFILES,
      APP_KV_KEY_PROVIDER_PROFILES_SNAPSHOT,
    )
    if (raw) {
      const parsed = JSON.parse(raw) as { providerProfiles?: unknown }
      if (Array.isArray(parsed.providerProfiles)) {
        return sanitizeProfiles(parsed.providerProfiles as ProviderProfile[])
      }
    }
  } catch {
    // Fall back to global config
  }

  return configProfiles
}

export function hasProviderProfiles(config = getGlobalConfig()): boolean {
  return getProviderProfiles(config).length > 0
}

function hasProviderSelectionFlags(
  processEnv: NodeJS.ProcessEnv = process.env,
): boolean {
  return (
    processEnv.CLAUDE_CODE_USE_OPENAI !== undefined ||
    processEnv.CLAUDE_CODE_USE_GEMINI !== undefined ||
    processEnv.CLAUDE_CODE_USE_MISTRAL !== undefined ||
    processEnv.CLAUDE_CODE_USE_GITHUB !== undefined ||
    processEnv.CLAUDE_CODE_USE_BEDROCK !== undefined ||
    processEnv.CLAUDE_CODE_USE_VERTEX !== undefined ||
    processEnv.CLAUDE_CODE_USE_FOUNDRY !== undefined
  )
}

function hasConflictingProviderFlagsForProfile(
  processEnv: NodeJS.ProcessEnv,
  profile: ProviderProfile,
): boolean {
  if (profile.provider === 'anthropic') {
    return hasProviderSelectionFlags(processEnv)
  }

  return (
    processEnv.CLAUDE_CODE_USE_GEMINI !== undefined ||
    processEnv.CLAUDE_CODE_USE_GITHUB !== undefined ||
    processEnv.CLAUDE_CODE_USE_BEDROCK !== undefined ||
    processEnv.CLAUDE_CODE_USE_VERTEX !== undefined ||
    processEnv.CLAUDE_CODE_USE_FOUNDRY !== undefined
  )
}

function sameOptionalEnvValue(
  left: string | undefined,
  right: string | undefined,
): boolean {
  return trimOrUndefined(left) === trimOrUndefined(right)
}

function isProcessEnvAlignedWithProfile(
  processEnv: NodeJS.ProcessEnv,
  profile: ProviderProfile,
  options?: {
    includeApiKey?: boolean
  },
): boolean {
  const includeApiKey = options?.includeApiKey ?? true

  if (processEnv[PROFILE_ENV_APPLIED_FLAG] !== '1') {
    return false
  }

  if (trimOrUndefined(processEnv[PROFILE_ENV_APPLIED_ID]) !== profile.id) {
    return false
  }

  if (profile.provider === 'anthropic') {
    return (
      !hasProviderSelectionFlags(processEnv) &&
      sameOptionalEnvValue(processEnv.ANTHROPIC_BASE_URL, profile.baseUrl) &&
      sameOptionalEnvValue(processEnv.ANTHROPIC_MODEL, getPrimaryModel(profile.model)) &&
      (!includeApiKey ||
        sameOptionalEnvValue(processEnv.ANTHROPIC_API_KEY, profile.apiKey))
    )
  }

  return (
    processEnv.CLAUDE_CODE_USE_OPENAI !== undefined &&
    processEnv.CLAUDE_CODE_USE_GEMINI === undefined &&
    processEnv.CLAUDE_CODE_USE_MISTRAL === undefined &&
    processEnv.CLAUDE_CODE_USE_GITHUB === undefined &&
    processEnv.CLAUDE_CODE_USE_BEDROCK === undefined &&
    processEnv.CLAUDE_CODE_USE_VERTEX === undefined &&
    processEnv.CLAUDE_CODE_USE_FOUNDRY === undefined &&
    sameOptionalEnvValue(processEnv.OPENAI_BASE_URL, profile.baseUrl) &&
    sameOptionalEnvValue(processEnv.OPENAI_MODEL, getPrimaryModel(profile.model)) &&
    (!includeApiKey ||
      sameOptionalEnvValue(processEnv.OPENAI_API_KEY, profile.apiKey))
  )
}

export function getActiveProviderProfile(
  config = getGlobalConfig(),
): ProviderProfile | undefined {
  const profiles = getProviderProfiles(config)
  if (profiles.length === 0) {
    return undefined
  }

  // 1. Try to read from project SQLite snapshot for active ID
  try {
    const raw = getAppKvJson(
      APP_KV_NAMESPACE_PROVIDER_PROFILES,
      APP_KV_KEY_PROVIDER_PROFILES_SNAPSHOT,
    )
    if (raw) {
      const parsed = JSON.parse(raw) as { activeProviderProfileId?: unknown }
      const activeId = trimOrUndefined(parsed.activeProviderProfileId as string)
      if (activeId) {
        const profile = profiles.find(p => p.id === activeId)
        if (profile) return profile
      }
    }
  } catch {
    // Fall back to global config
  }

  const activeId = trimOrUndefined(config.activeProviderProfileId)
  return profiles.find(profile => profile.id === activeId) ?? profiles[0]
}

export function clearProviderProfileEnvFromProcessEnv(
  processEnv: NodeJS.ProcessEnv = process.env,
): void {
  delete processEnv.OPENTONY_USE_OPENAI
  delete processEnv.OPENTONY_USE_GEMINI
  delete processEnv.OPENTONY_USE_MISTRAL
  delete processEnv.OPENTONY_USE_GITHUB
  delete processEnv.OPENTONY_USE_BEDROCK
  delete processEnv.OPENTONY_USE_VERTEX
  delete processEnv.OPENTONY_USE_FOUNDRY

  delete processEnv.CLAUDE_CODE_USE_OPENAI
  delete processEnv.CLAUDE_CODE_USE_GEMINI
  delete processEnv.CLAUDE_CODE_USE_MISTRAL
  delete processEnv.CLAUDE_CODE_USE_GITHUB
  delete processEnv.CLAUDE_CODE_USE_BEDROCK
  delete processEnv.CLAUDE_CODE_USE_VERTEX
  delete processEnv.CLAUDE_CODE_USE_FOUNDRY

  delete processEnv.OPENAI_BASE_URL
  delete processEnv.OPENAI_API_BASE
  delete processEnv.OPENAI_MODEL
  delete processEnv.OPENAI_API_KEY
  delete processEnv.GEMINI_BASE_URL
  delete processEnv.GEMINI_MODEL
  delete processEnv.GEMINI_API_KEY
  delete processEnv.MISTRAL_BASE_URL
  delete processEnv.MISTRAL_MODEL
  delete processEnv.MISTRAL_API_KEY
  delete processEnv.OLLAMA_BASE_URL
  delete processEnv.OLLAMA_API_KEY

  delete processEnv.ANTHROPIC_BASE_URL
  delete processEnv.ANTHROPIC_MODEL
  delete processEnv.ANTHROPIC_API_KEY
  delete processEnv.CLAUDE_MODEL
  delete processEnv[PROFILE_ENV_APPLIED_FLAG]
  delete processEnv[PROFILE_ENV_APPLIED_ID]

  // Clear provider-specific API keys
  delete processEnv.CODEX_API_KEY
  delete processEnv.MINIMAX_API_KEY
  delete processEnv.NVIDIA_API_KEY
  delete processEnv.NVIDIA_NIM
}

export function applyProviderProfileToProcessEnv(profile: ProviderProfile): void {
  clearProviderProfileEnvFromProcessEnv()
  process.env[PROFILE_ENV_APPLIED_FLAG] = '1'
  process.env[PROFILE_ENV_APPLIED_ID] = profile.id

  process.env.ANTHROPIC_MODEL = getPrimaryModel(profile.model)
  if (profile.provider === 'anthropic') {
    process.env.ANTHROPIC_BASE_URL = profile.baseUrl

    if (profile.apiKey) {
      process.env.ANTHROPIC_API_KEY = profile.apiKey
    } else {
      delete process.env.ANTHROPIC_API_KEY
    }

    delete process.env.OPENAI_BASE_URL
    delete process.env.OPENAI_API_BASE
    delete process.env.OPENAI_MODEL
    delete process.env.OPENAI_API_KEY
    return
  }

  process.env.CLAUDE_CODE_USE_OPENAI = '1'
  process.env.OPENAI_BASE_URL = profile.baseUrl
  process.env.OPENAI_MODEL = getPrimaryModel(profile.model)

  if (profile.apiKey) {
    process.env.OPENAI_API_KEY = profile.apiKey
    // Also set provider-specific API keys for detection
    const baseUrl = profile.baseUrl.toLowerCase()
    if (baseUrl.includes('minimax')) {
      process.env.MINIMAX_API_KEY = profile.apiKey
    }
    if (baseUrl.includes('nvidia') || baseUrl.includes('integrate.api.nvidia')) {
      process.env.NVIDIA_API_KEY = profile.apiKey
    }
  } else {
    delete process.env.OPENAI_API_KEY
  }
}

export function applyActiveProviderProfileFromConfig(
  config = getGlobalConfig(),
  options?: {
    processEnv?: NodeJS.ProcessEnv
    force?: boolean
  },
): ProviderProfile | undefined {
  const processEnv = options?.processEnv ?? process.env
  const activeProfile = getActiveProviderProfile(config)
  if (!activeProfile) {
    return undefined
  }

  const isCurrentEnvProfileManaged =
    processEnv[PROFILE_ENV_APPLIED_FLAG] === '1' &&
    trimOrUndefined(processEnv[PROFILE_ENV_APPLIED_ID]) === activeProfile.id

  if (!options?.force && (hasProviderSelectionFlags(processEnv) || processEnv[PROFILE_ENV_APPLIED_FLAG] === '1')) {
    if (!isCurrentEnvProfileManaged) {
      // Partial manager marker (APPLIED=1 without ID) is treated as "unknown —
      // respect shell" (see tests). A *wrong* ID means a leftover from another
      // profile (e.g. after delete/switch): re-sync OPENAI_* from saved config.
      const staleAppliedId =
        processEnv[PROFILE_ENV_APPLIED_FLAG] === '1' &&
        trimOrUndefined(processEnv[PROFILE_ENV_APPLIED_ID]) !== undefined &&
        trimOrUndefined(processEnv[PROFILE_ENV_APPLIED_ID]) !== activeProfile.id
      const forceOverrideLegacyGqwen =
        !isEnvTruthy(processEnv[PROFILE_ENV_APPLIED_FLAG]) &&
        isLegacyGqwenInjectedOpenAiEnv(processEnv)
      if (!staleAppliedId && !forceOverrideLegacyGqwen) {
        return undefined
      }
    }

    if (hasConflictingProviderFlagsForProfile(processEnv, activeProfile)) {
      return undefined
    }

    if (isProcessEnvAlignedWithProfile(processEnv, activeProfile)) {
      return activeProfile
    }
  }

  applyProviderProfileToProcessEnv(activeProfile)
  return activeProfile
}

export function addProviderProfile(
  input: ProviderProfileInput,
  options?: { makeActive?: boolean },
): ProviderProfile | null {
  const profileId =
    typeof input.id === 'string' && input.id.trim() ? input.id.trim() : nextProfileId()
  const profile = toProfile(input, profileId)
  if (!profile) {
    console.log(`[opentony] addProviderProfile: failed to create profile from input`, input)
    return null
  }

  const makeActive = options?.makeActive ?? true

  console.log(`[opentony] addProviderProfile: adding profile ${profile.name} (${profile.id}), makeActive: ${makeActive}`)

  saveGlobalConfig(current => {
    const currentProfiles = getProviderProfiles(current)
    const existingProfile = currentProfiles.find(p => p.id === profileId)
    
    if (existingProfile) {
      console.log(`[opentony] addProviderProfile: profile ${profileId} already exists, updating instead`)
      // Update existing profile
      const nextProfiles = currentProfiles.map(p => 
        p.id === profileId ? profile : p
      )
      const currentActive = trimOrUndefined(current.activeProviderProfileId)
      const nextActiveId = currentActive

      return {
        ...current,
        providerProfiles: nextProfiles,
        activeProviderProfileId: nextActiveId,
      }
    }

    // Add new profile
    const nextProfiles = [...currentProfiles, profile]
    const currentActive = trimOrUndefined(current.activeProviderProfileId)
    const nextActiveId =
      makeActive || !currentActive || !nextProfiles.some(p => p.id === currentActive)
        ? profile.id
        : currentActive

    console.log(`[opentony] addProviderProfile: adding ${currentProfiles.length + 1} profiles, active: ${nextActiveId}`)

    return {
      ...current,
      providerProfiles: nextProfiles,
      activeProviderProfileId: nextActiveId,
    }
  })

  const activeProfile = getActiveProviderProfile()
  if (activeProfile?.id === profile.id) {
    console.log(`[opentony] addProviderProfile: applying active profile to process env`)
    applyProviderProfileToProcessEnv(profile)
    clearActiveOpenAIModelOptionsCache()
  }

  console.log(`[opentony] addProviderProfile: finalizing mirroring to SQLite`)
  mirrorManagedProviderProfilesToSqlite()
  return profile
}

export type ImportProviderProfilesResult = {
  created: ProviderProfile[]
  updated: ProviderProfile[]
  imported: ProviderProfile[]
  activeProfile: ProviderProfile | null
}

function getProviderProfileIdentity(
  input: Pick<ProviderProfileInput, 'provider' | 'name' | 'baseUrl' | 'model'>,
): string {
  return [
    input.provider ?? 'openai',
    trimValue(input.name).toLowerCase(),
    normalizeBaseUrl(input.baseUrl).toLowerCase(),
    trimValue(input.model),
  ].join('::')
}

function dedupeProviderProfileInputs(
  inputs: readonly ProviderProfileInput[],
): ProviderProfileInput[] {
  const deduped = new Map<string, ProviderProfileInput>()

  for (const input of inputs) {
    const key = getProviderProfileIdentity(input)
    if (!key.replace(/:/g, '')) {
      continue
    }
    deduped.set(key, input)
  }

  return [...deduped.values()]
}

function findMatchingProviderProfile(
  input: ProviderProfileInput,
  profiles: readonly ProviderProfile[],
): ProviderProfile | undefined {
  const identity = getProviderProfileIdentity(input)
  return profiles.find(profile => getProviderProfileIdentity(profile) === identity)
}

export function importProviderProfiles(
  inputs: readonly ProviderProfileInput[],
  options?: { makeLastActive?: boolean },
): ImportProviderProfilesResult {
  const dedupedInputs = dedupeProviderProfileInputs(inputs)
  const created: ProviderProfile[] = []
  const updated: ProviderProfile[] = []
  const imported: ProviderProfile[] = []

  for (const input of dedupedInputs) {
    const existing = findMatchingProviderProfile(input, getProviderProfiles())

    if (existing) {
      const nextProfile = updateProviderProfile(existing.id, input) ?? existing
      updated.push(nextProfile)
      imported.push(nextProfile)
      continue
    }

    const createdProfile = addProviderProfile(input, { makeActive: false })
    if (createdProfile) {
      created.push(createdProfile)
      imported.push(createdProfile)
    }
  }

  let activeProfile: ProviderProfile | null = null
  if ((options?.makeLastActive ?? true) && imported.length > 0) {
    activeProfile =
      setActiveProviderProfile(imported[imported.length - 1]!.id) ??
      imported[imported.length - 1]!
  }

  return {
    created,
    updated,
    imported,
    activeProfile,
  }
}

export function updateProviderProfile(
  profileId: string,
  input: ProviderProfileInput,
): ProviderProfile | null {
  const updatedProfile = toProfile(input, profileId)
  if (!updatedProfile) {
    return null
  }

  let wasUpdated = false
  let shouldApply = false

  saveGlobalConfig(current => {
    const currentProfiles = getProviderProfiles(current)
    const profileIndex = currentProfiles.findIndex(
      profile => profile.id === profileId,
    )

    if (profileIndex < 0) {
      return current
    }

    wasUpdated = true

    const nextProfiles = [...currentProfiles]
    nextProfiles[profileIndex] = updatedProfile

    const cacheByProfile = {
      ...(current.openaiAdditionalModelOptionsCacheByProfile ?? {}),
    }
    delete cacheByProfile[profileId]

    const currentActive = trimOrUndefined(current.activeProviderProfileId)
    const nextActiveId =
      currentActive && nextProfiles.some(profile => profile.id === currentActive)
        ? currentActive
        : nextProfiles[0]?.id

    shouldApply = nextActiveId === profileId

    return {
      ...current,
      providerProfiles: nextProfiles,
      activeProviderProfileId: nextActiveId,
      openaiAdditionalModelOptionsCacheByProfile: cacheByProfile,
      openaiAdditionalModelOptionsCache: shouldApply
        ? []
        : current.openaiAdditionalModelOptionsCache,
    }
  })

  if (!wasUpdated) {
    return null
  }

  if (shouldApply) {
    applyProviderProfileToProcessEnv(updatedProfile)
  }

  mirrorManagedProviderProfilesToSqlite()
  return updatedProfile
}

export function persistActiveProviderProfileModel(
  model: string,
): ProviderProfile | null {
  const nextModel = trimOrUndefined(model)
  if (!nextModel) {
    return null
  }

  const activeProfile = getActiveProviderProfile()
  if (!activeProfile) {
    return null
  }

  // If the model is already part of the profile's model list, don't
  // overwrite the field. This preserves comma-separated model lists like
  // "glm-4.5, glm-4.7". Switching between models in the list is a
  // session-level choice handled by mainLoopModelOverride, not a profile
  // edit — the profile's model list should only change via explicit edit.
  const existingModels = parseModelList(activeProfile.model)
  if (existingModels.includes(nextModel)) {
    return activeProfile
  }

  saveGlobalConfig(current => {
    const currentProfiles = getProviderProfiles(current)
    const profileIndex = currentProfiles.findIndex(
      profile => profile.id === activeProfile.id,
    )

    if (profileIndex < 0) {
      return current
    }

    const currentProfile = currentProfiles[profileIndex]
    if (currentProfile.model === nextModel) {
      return current
    }

    const nextProfiles = [...currentProfiles]
    nextProfiles[profileIndex] = {
      ...currentProfile,
      model: nextModel,
    }

    return {
      ...current,
      providerProfiles: nextProfiles,
    }
  })

  const resolvedProfile = getActiveProviderProfile()
  if (!resolvedProfile || resolvedProfile.id !== activeProfile.id) {
    return null
  }

  if (
    process.env[PROFILE_ENV_APPLIED_FLAG] === '1' &&
    trimOrUndefined(process.env[PROFILE_ENV_APPLIED_ID]) === resolvedProfile.id
  ) {
    applyProviderProfileToProcessEnv(resolvedProfile)
  }

  mirrorManagedProviderProfilesToSqlite()
  return resolvedProfile
}

/**
 * Generate model options from a provider profile's model field.
 * Each comma-separated model becomes a separate option in the picker.
 */
export function getProfileModelOptions(profile: ProviderProfile): ModelOption[] {
  const models = parseModelList(profile.model)
  if (models.length === 0) {
    return []
  }

  return models.map(model => ({
    value: model,
    label: model,
    description: `Provider: ${profile.name}`,
  }))
}

export function setActiveProviderProfile(
  profileId: string,
): ProviderProfile | null {
  const current = getGlobalConfig()
  const profiles = getProviderProfiles(current)
  const activeProfile = profiles.find(profile => profile.id === profileId)

  if (!activeProfile) {
    return null
  }

  const profileModelOptions = getProfileModelOptions(activeProfile)

  saveGlobalConfig(config => ({
    ...config,
    activeProviderProfileId: profileId,
    openaiAdditionalModelOptionsCache: profileModelOptions.length > 0
      ? profileModelOptions
      : getModelCacheByProfile(profileId, config),
    openaiAdditionalModelOptionsCacheByProfile: {
      ...(config.openaiAdditionalModelOptionsCacheByProfile ?? {}),
      [profileId]: profileModelOptions.length > 0
        ? profileModelOptions
        : (config.openaiAdditionalModelOptionsCacheByProfile?.[profileId] ?? []),
    },
  }))

  applyProviderProfileToProcessEnv(activeProfile)
  mirrorManagedProviderProfilesToSqlite()
  return activeProfile
}

export function deleteProviderProfile(profileId: string): {
  removed: boolean
  activeProfileId?: string
} {
  let removed = false
  let deletedProfile: ProviderProfile | undefined
  let nextActiveProfile: ProviderProfile | undefined

  console.log(`[opentony] deleteProviderProfile: attempting to delete profile ${profileId}`)

  saveGlobalConfig(current => {
    const currentProfiles = getProviderProfiles(current)
    const existing = currentProfiles.find(profile => profile.id === profileId)

    if (!existing) {
      console.log(`[opentony] deleteProviderProfile: profile ${profileId} not found in current config`)
      return current
    }

    console.log(`[opentony] deleteProviderProfile: found profile to delete: ${existing.name} (${existing.id})`)
    removed = true
    deletedProfile = existing

    const nextProfiles = currentProfiles.filter(profile => profile.id !== profileId)
    const currentActive = trimOrUndefined(current.activeProviderProfileId)
    const activeWasDeleted =
      !currentActive || currentActive === profileId ||
      !nextProfiles.some(profile => profile.id === currentActive)

    const nextActiveId = activeWasDeleted ? nextProfiles[0]?.id : currentActive

    if (nextActiveId) {
      nextActiveProfile =
        nextProfiles.find(profile => profile.id === nextActiveId) ?? nextProfiles[0]
      console.log(`[opentony] deleteProviderProfile: next active profile will be: ${nextActiveProfile?.name} (${nextActiveProfile?.id})`)
    }

    const cacheByProfile = {
      ...(current.openaiAdditionalModelOptionsCacheByProfile ?? {}),
    }
    delete cacheByProfile[profileId]

    console.log(`[opentony] deleteProviderProfile: removing from ${currentProfiles.length} profiles, leaving ${nextProfiles.length} profiles`)

    return {
      ...current,
      providerProfiles: nextProfiles,
      activeProviderProfileId: nextActiveId,
      openaiAdditionalModelOptionsCacheByProfile: cacheByProfile,
      openaiAdditionalModelOptionsCache: nextActiveId
        ? getModelCacheByProfile(nextActiveId, {
            ...current,
            openaiAdditionalModelOptionsCacheByProfile: cacheByProfile,
          })
        : [],
    }
  })

  if (nextActiveProfile) {
    console.log(`[opentony] deleteProviderProfile: applying next active profile to process env`)
    applyProviderProfileToProcessEnv(nextActiveProfile)
  } else {
    console.log(`[opentony] deleteProviderProfile: no next active profile, checking if we need to clear env`)
    const noProfilesLeft = !hasProviderProfiles()
    const managerLed = isEnvTruthy(process.env[PROFILE_ENV_APPLIED_FLAG])
    const alignedWithDeleted =
      !!deletedProfile &&
      isProcessEnvAlignedWithProfile(process.env, deletedProfile, {
        includeApiKey: false,
      })
    const keepExplicitShellOpenAi =
      isExplicitShellOpenAiWithoutManagerMarkers(process.env)
    const shouldClearLegacyGqwenOpenAi =
      noProfilesLeft && isLegacyGqwenInjectedOpenAiEnv(process.env)

    if (
      shouldClearLegacyGqwenOpenAi ||
      noProfilesLeft &&
      managerLed &&
      !keepExplicitShellOpenAi
    ) {
      console.log(`[opentony] deleteProviderProfile: clearing provider profile env from process`)
      clearProviderProfileEnvFromProcessEnv()
    } else if (alignedWithDeleted) {
      console.log(`[opentony] deleteProviderProfile: clearing aligned provider profile env from process`)
      clearProviderProfileEnvFromProcessEnv()
    }
  }

  console.log(`[opentony] deleteProviderProfile: finalizing mirroring to SQLite`)
  mirrorManagedProviderProfilesToSqlite()
  return {
    removed,
    activeProfileId: nextActiveProfile?.id,
  }
}

export function getActiveOpenAIModelOptionsCache(
  config = getGlobalConfig(),
): ModelOption[] {
  const activeProfile = getActiveProviderProfile(config)

  if (!activeProfile) {
    return config.openaiAdditionalModelOptionsCache ?? []
  }

  const cached = config.openaiAdditionalModelOptionsCacheByProfile?.[
    activeProfile.id
  ]
  if (cached) {
    return cached
  }

  // Backward compatibility for users who have only the legacy single cache.
  if (
    Object.keys(config.openaiAdditionalModelOptionsCacheByProfile ?? {}).length ===
    0
  ) {
    return config.openaiAdditionalModelOptionsCache ?? []
  }

  return []
}

export function setActiveOpenAIModelOptionsCache(options: ModelOption[]): void {
  const activeProfile = getActiveProviderProfile()

  if (!activeProfile) {
    saveGlobalConfig(current => ({
      ...current,
      openaiAdditionalModelOptionsCache: options,
    }))
    return
  }

  saveGlobalConfig(current => ({
    ...current,
    openaiAdditionalModelOptionsCache: options,
    openaiAdditionalModelOptionsCacheByProfile: {
      ...(current.openaiAdditionalModelOptionsCacheByProfile ?? {}),
      [activeProfile.id]: options,
    },
  }))
}

export function clearActiveOpenAIModelOptionsCache(): void {
  const activeProfile = getActiveProviderProfile()

  if (!activeProfile) {
    saveGlobalConfig(current => ({
      ...current,
      openaiAdditionalModelOptionsCache: [],
    }))
    return
  }

  saveGlobalConfig(current => {
    const cacheByProfile = {
      ...(current.openaiAdditionalModelOptionsCacheByProfile ?? {}),
    }
    delete cacheByProfile[activeProfile.id]

    return {
      ...current,
      openaiAdditionalModelOptionsCache: [],
      openaiAdditionalModelOptionsCacheByProfile: cacheByProfile,
    }
  })
}
