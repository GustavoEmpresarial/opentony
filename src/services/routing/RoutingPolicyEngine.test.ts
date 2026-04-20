import { afterEach, describe, expect, test } from 'bun:test'
import { RoutingPolicyEngine } from './RoutingPolicyEngine.js'

const ORIGINAL_ENV = { ...process.env }

afterEach(() => {
  process.env = { ...ORIGINAL_ENV }
})

describe('RoutingPolicyEngine', () => {
  test('builds ordered fallback chain from env providers', () => {
    process.env.OPENTONY_ROUTING_CHAIN = 'ollama1 -> ollama2 -> cloud'
    process.env.OPENTONY_ROUTING_PROVIDERS_JSON = JSON.stringify({
      ollama1: {
        model: 'qwen2.5-coder',
        baseURL: 'http://127.0.0.1:11434/v1',
        apiKey: 'ollama',
      },
      ollama2: {
        model: 'llama3.1:70b',
        baseURL: 'http://127.0.0.1:11435/v1',
        apiKey: 'ollama',
      },
      cloud: {
        model: 'gpt-4o',
        baseURL: 'https://api.openai.com/v1',
        apiKey: 'sk-test',
      },
    })
    const engine = new RoutingPolicyEngine()
    const plan = engine.buildPlan({
      querySource: 'repl_main_thread',
      currentModel: 'local-primary',
    })

    expect(plan.routes.map(route => route.model)).toEqual([
      'local-primary',
      'qwen2.5-coder',
      'llama3.1:70b',
      'gpt-4o',
    ])
    expect(plan.routes[2]?.providerOverride?.baseURL).toBe(
      'http://127.0.0.1:11435/v1',
    )
  })
})
