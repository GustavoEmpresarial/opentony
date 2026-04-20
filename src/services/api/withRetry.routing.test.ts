import { APIError } from '@anthropic-ai/sdk'
import { afterEach, describe, expect, test } from 'bun:test'
import { FallbackTriggeredError, withRetry } from './withRetry.js'

const ORIGINAL_ENV = { ...process.env }

afterEach(() => {
  process.env = { ...ORIGINAL_ENV }
})

describe('withRetry fallback routes', () => {
  test('throws fallback route after repeated 529 errors', async () => {
    process.env.FALLBACK_FOR_ALL_PRIMARY_MODELS = '1'
    const generator = withRetry(
      async () => ({}) as any,
      async () => {
        throw new APIError(
          529,
          { type: 'overloaded_error' } as any,
          'overloaded',
          new Headers(),
        )
      },
      {
        model: 'primary-model',
        thinkingConfig: { type: 'disabled' },
        maxRetries: 4,
        fallbackRoutes: [
          {
            model: 'ollama-secondary',
            providerOverride: {
              model: 'ollama-secondary',
              baseURL: 'http://127.0.0.1:11435/v1',
              apiKey: 'ollama',
            },
          },
        ],
      },
    )

    let thrown: unknown
    try {
      for await (const _ of generator) {
        // consume retry system messages
      }
    } catch (error) {
      thrown = error
    }
    expect(thrown).toBeInstanceOf(FallbackTriggeredError)
    expect((thrown as FallbackTriggeredError).fallbackModel).toBe(
      'ollama-secondary',
    )
    expect((thrown as FallbackTriggeredError).nextRoute?.providerOverride?.baseURL).toBe(
      'http://127.0.0.1:11435/v1',
    )
  })
})
