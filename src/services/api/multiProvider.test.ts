import { test, expect } from 'bun:test'
import { parseMultiProviderConfig, type ProviderInstance } from './multiProvider.js'

test('parseMultiProviderConfig supports comma and semicolon delimiters', () => {
  const url = 'http://a.example.com, http://b.example.com; https://c.example.com'
  const keys = 'keyA;keyB,keyC'
  const providers = parseMultiProviderConfig(url, keys) as ProviderInstance[]

  expect(providers.length).toBe(3)
  expect(providers[0]).toEqual({ baseUrl: 'http://a.example.com', apiKey: 'keyA' })
  expect(providers[1]).toEqual({ baseUrl: 'http://b.example.com', apiKey: 'keyB' })
  expect(providers[2]).toEqual({ baseUrl: 'https://c.example.com', apiKey: 'keyC' })
})
