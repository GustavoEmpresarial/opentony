import { describe, expect, test } from 'bun:test'

import {
  buildOctoAIProfileInputs,
  buildOctoAIProviderName,
  getOctoAIProxyBaseUrl,
  listOctoAIModels,
  parseOctoAIModelSelection,
} from './octoai.js'

describe('octoai utils', () => {
  test('builds proxy base url consistently', () => {
    expect(getOctoAIProxyBaseUrl('https://octoai.lol')).toBe('https://octoai.lol/v1')
    expect(getOctoAIProxyBaseUrl('https://octoai.lol/v1')).toBe(
      'https://octoai.lol/v1',
    )
  })

  test('lists models from the hub response', async () => {
    const models = await listOctoAIModels('hub-key', {
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            data: [
              { id: 'zeta-model' },
              { id: 'alpha-model', name: 'Alpha' },
              { id: '' },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
    })

    expect(models.map(model => model.id)).toEqual(['alpha-model', 'zeta-model'])
  })

  test('parses all or indexed model selections', () => {
    const available = ['alpha', 'beta', 'gamma']

    expect(parseOctoAIModelSelection('all', available)).toEqual(available)
    expect(parseOctoAIModelSelection('1, 3, 1', available)).toEqual([
      'alpha',
      'gamma',
    ])
    expect(parseOctoAIModelSelection('beta', available)).toEqual(['beta'])
  })

  test('builds provider profile payloads for selected models', () => {
    expect(buildOctoAIProviderName('openai/gpt-5')).toBe('OctoAI/openai/gpt-5')

    expect(
      buildOctoAIProfileInputs(['openai/gpt-5', 'openai/gpt-5', 'google/gemini'], 'hub-key'),
    ).toEqual([
      {
        provider: 'openai',
        name: 'OctoAI/openai/gpt-5',
        baseUrl: 'https://octoai.lol/v1',
        model: 'openai/gpt-5',
        apiKey: 'hub-key',
      },
      {
        provider: 'openai',
        name: 'OctoAI/google/gemini',
        baseUrl: 'https://octoai.lol/v1',
        model: 'google/gemini',
        apiKey: 'hub-key',
      },
    ])
  })
})
