export const DEFAULT_OCTOAI_BASE_URL = 'https://octoai.lol'

export type OctoAIModel = {
  id: string
  name?: string
  isCoding?: boolean
  reasoning?: boolean
}

type OctoAIModelsResponse = {
  data?: unknown
}

function normalizeBaseUrl(baseUrl: string): string {
  return baseUrl.trim().replace(/\/+$/, '')
}

export function getOctoAIProxyBaseUrl(
  baseUrl: string = DEFAULT_OCTOAI_BASE_URL,
): string {
  const normalized = normalizeBaseUrl(baseUrl)
  return normalized.endsWith('/v1') ? normalized : `${normalized}/v1`
}

export function buildOctoAIProviderName(modelId: string): string {
  return `OctoAI/${modelId.trim()}`
}

function toOctoAIModel(value: unknown): OctoAIModel | null {
  if (!value || typeof value !== 'object') {
    return null
  }

  const candidate = value as Record<string, unknown>
  const id = typeof candidate.id === 'string' ? candidate.id.trim() : ''
  if (!id) {
    return null
  }

  return {
    id,
    name: typeof candidate.name === 'string' ? candidate.name : undefined,
    isCoding:
      typeof candidate.isCoding === 'boolean' ? candidate.isCoding : undefined,
    reasoning:
      typeof candidate.reasoning === 'boolean' ? candidate.reasoning : undefined,
  }
}

export async function listOctoAIModels(
  apiKey: string,
  options?: {
    fetchImpl?: typeof fetch
    baseUrl?: string
  },
): Promise<OctoAIModel[]> {
  const token = apiKey.trim()
  if (!token) {
    throw new Error('OctoAI HUB API key is required.')
  }

  const fetchImpl = options?.fetchImpl ?? fetch
  const proxyBaseUrl = getOctoAIProxyBaseUrl(options?.baseUrl)
  const response = await fetchImpl(`${proxyBaseUrl}/models`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
  })

  if (!response.ok) {
    const body = await response.text()
    throw new Error(
      `OctoAI model listing failed with HTTP ${response.status}${body ? `: ${body.slice(0, 160)}` : ''}`,
    )
  }

  const payload = (await response.json()) as OctoAIModelsResponse
  const rawModels = Array.isArray(payload.data) ? payload.data : []
  const models = rawModels
    .map(toOctoAIModel)
    .filter((model): model is OctoAIModel => model !== null)
    .sort((left, right) => left.id.localeCompare(right.id))

  if (models.length === 0) {
    throw new Error('OctoAI returned no models for this HUB API key.')
  }

  return models
}

export function parseOctoAIModelSelection(
  input: string,
  availableModels: readonly string[],
): string[] {
  const trimmed = input.trim()
  if (!trimmed) {
    return []
  }

  const allModels = [...availableModels]
  if (trimmed.toLowerCase() === 'all' || trimmed.toLowerCase() === 'todos') {
    return allModels
  }

  const selected: string[] = []
  const seen = new Set<string>()
  const parts = trimmed
    .split(',')
    .map(part => part.trim())
    .filter(Boolean)

  for (const part of parts) {
    let resolved: string | undefined

    if (/^\d+$/.test(part)) {
      const index = Number(part) - 1
      resolved = allModels[index]
    } else {
      resolved = allModels.find(model => model === part)
    }

    if (resolved && !seen.has(resolved)) {
      seen.add(resolved)
      selected.push(resolved)
    }
  }

  return selected
}

export function buildOctoAIProfileInputs(
  models: readonly string[],
  apiKey: string,
  options?: {
    baseUrl?: string
  },
): Array<{
  provider: 'openai'
  name: string
  baseUrl: string
  model: string
  apiKey: string
}> {
  const proxyBaseUrl = getOctoAIProxyBaseUrl(options?.baseUrl)
  const token = apiKey.trim()
  const seen = new Set<string>()

  return models
    .map(model => model.trim())
    .filter(Boolean)
    .filter(model => {
      if (seen.has(model)) {
        return false
      }
      seen.add(model)
      return true
    })
    .map(model => ({
      provider: 'openai' as const,
      name: buildOctoAIProviderName(model),
      baseUrl: proxyBaseUrl,
      model,
      apiKey: token,
    }))
}
