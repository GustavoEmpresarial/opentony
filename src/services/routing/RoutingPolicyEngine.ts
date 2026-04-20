import type { QuerySource } from '../../constants/querySource.js'
import { logEvent } from '../analytics/index.js'
import { getInitialSettings } from '../../utils/settings/settings.js'
import type { ProviderOverride } from '../api/agentRouting.js'

export type RoutingStrategy = 'cost' | 'quality' | 'latency' | 'custom'

export type RoutingRoute = {
  id: string
  model: string
  providerOverride?: ProviderOverride
  reason: 'primary' | 'fallback'
}

export type RoutingPlan = {
  profile: string
  strategy: RoutingStrategy
  routes: RoutingRoute[]
}

type RoutingProviderMap = Record<string, ProviderOverride>
type RoutingChainMap = Record<string, string[]>

const DEFAULT_CHAIN = ['ollama1', 'ollama2', 'cloud']

function normalizeToken(token: string): string {
  return token.trim().toLowerCase()
}

function parseStrategy(raw: string | undefined): RoutingStrategy {
  const normalized = normalizeToken(raw ?? '')
  if (
    normalized === 'cost' ||
    normalized === 'quality' ||
    normalized === 'latency' ||
    normalized === 'custom'
  ) {
    return normalized
  }
  return 'custom'
}

function parseChain(value: string | undefined): string[] {
  if (!value) return DEFAULT_CHAIN
  const parsed = value
    .split('->')
    .flatMap(part => part.split(','))
    .map(part => normalizeToken(part))
    .filter(Boolean)
  return parsed.length > 0 ? parsed : DEFAULT_CHAIN
}

function parseJsonRecord<T extends Record<string, unknown>>(
  raw: string | undefined,
): T | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') {
      return parsed as T
    }
  } catch {
    return null
  }
  return null
}

function getProfileForQuerySource(querySource: QuerySource): string {
  if (querySource.includes('review')) return 'review'
  if (querySource.includes('agent') || querySource.includes('sdk')) return 'coding'
  return 'chat'
}

function resolveProviderMapFromSettings(): RoutingProviderMap {
  const settings = getInitialSettings()
  const fromAgentModels: RoutingProviderMap = {}
  if (settings.agentModels) {
    for (const [model, cfg] of Object.entries(settings.agentModels)) {
      fromAgentModels[normalizeToken(model)] = {
        model,
        baseURL: cfg.base_url,
        apiKey: cfg.api_key,
      }
    }
  }
  if (settings.runtimeRoutingProviders) {
    for (const [routeId, cfg] of Object.entries(settings.runtimeRoutingProviders)) {
      fromAgentModels[normalizeToken(routeId)] = {
        model: cfg.model,
        baseURL: cfg.baseURL,
        apiKey: cfg.apiKey,
      }
    }
  }

  const fromEnv =
    parseJsonRecord<
      Record<string, { model: string; baseURL: string; apiKey: string }>
    >(process.env.OPENTONY_ROUTING_PROVIDERS_JSON) ??
    parseJsonRecord<
      Record<string, { model: string; baseURL: string; apiKey: string }>
    >(process.env.CLAUDE_CODE_ROUTING_PROVIDERS_JSON) ??
    {}

  for (const [key, value] of Object.entries(fromEnv)) {
    if (
      value &&
      typeof value.model === 'string' &&
      typeof value.baseURL === 'string' &&
      typeof value.apiKey === 'string'
    ) {
      fromAgentModels[normalizeToken(key)] = {
        model: value.model,
        baseURL: value.baseURL,
        apiKey: value.apiKey,
      }
    }
  }
  return fromAgentModels
}

function resolveChainMapFromSettings(): RoutingChainMap {
  const settings = getInitialSettings()
  const fromEnv =
    parseJsonRecord<Record<string, string[]>>(
      process.env.OPENTONY_ROUTING_CHAINS_JSON,
    ) ??
    parseJsonRecord<Record<string, string[]>>(
      process.env.CLAUDE_CODE_ROUTING_CHAINS_JSON,
    ) ??
    {}

  const chainByProfile: RoutingChainMap = {}
  if (settings.runtimeRoutingChains) {
    for (const [profile, chain] of Object.entries(settings.runtimeRoutingChains)) {
      if (Array.isArray(chain)) {
        chainByProfile[normalizeToken(profile)] = chain.map(normalizeToken)
      }
    }
  }
  for (const [profile, chain] of Object.entries(fromEnv)) {
    if (Array.isArray(chain)) {
      chainByProfile[normalizeToken(profile)] = chain.map(normalizeToken)
    }
  }

  const defaultChain = parseChain(
    process.env.OPENTONY_ROUTING_CHAIN ?? process.env.CLAUDE_CODE_ROUTING_CHAIN,
  )
  if (!chainByProfile.chat) {
    chainByProfile.chat = defaultChain
  }
  if (!chainByProfile.coding) {
    chainByProfile.coding = defaultChain
  }
  if (!chainByProfile.review) {
    chainByProfile.review = defaultChain
  }
  return chainByProfile
}

export class RoutingPolicyEngine {
  private readonly providerMap: RoutingProviderMap
  private readonly chainMap: RoutingChainMap
  private readonly strategy: RoutingStrategy

  constructor() {
    this.providerMap = resolveProviderMapFromSettings()
    this.chainMap = resolveChainMapFromSettings()
    this.strategy = parseStrategy(
      process.env.OPENTONY_ROUTING_STRATEGY ??
        process.env.CLAUDE_CODE_ROUTING_STRATEGY ??
        getInitialSettings().runtimeRoutingStrategy,
    )
  }

  buildPlan(input: {
    querySource: QuerySource
    currentModel: string
    currentProviderOverride?: ProviderOverride
    fallbackModel?: string
  }): RoutingPlan {
    const profile = getProfileForQuerySource(input.querySource)
    const routes: RoutingRoute[] = []

    routes.push({
      id: 'primary',
      model: input.currentModel,
      providerOverride: input.currentProviderOverride,
      reason: 'primary',
    })

    const chain = this.chainMap[profile] ?? DEFAULT_CHAIN
    for (const routeId of chain) {
      const provider = this.providerMap[routeId]
      if (!provider) continue
      routes.push({
        id: routeId,
        model: provider.model,
        providerOverride: provider,
        reason: 'fallback',
      })
    }

    if (
      input.fallbackModel &&
      !routes.some(route => route.model === input.fallbackModel)
    ) {
      routes.push({
        id: 'legacy-fallback-model',
        model: input.fallbackModel,
        reason: 'fallback',
      })
    }

    const uniqueRoutes: RoutingRoute[] = []
    for (const route of routes) {
      const key = `${route.model}|${route.providerOverride?.baseURL ?? ''}`
      if (!uniqueRoutes.some(existing => `${existing.model}|${existing.providerOverride?.baseURL ?? ''}` === key)) {
        uniqueRoutes.push(route)
      }
    }

    logEvent('opentony_routing_plan_built', {
      profile,
      strategy: this.strategy,
      route_count: uniqueRoutes.length,
      first_route: uniqueRoutes[0]?.model ?? 'unknown',
    })

    return {
      profile,
      strategy: this.strategy,
      routes: uniqueRoutes,
    }
  }
}
