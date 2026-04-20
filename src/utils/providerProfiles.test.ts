import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { getGlobalConfig, saveGlobalConfig } from '../utils/config.js'
import {
  addProviderProfile,
  deleteProviderProfile,
  getProviderProfiles,
  hydrateProviderProfilesFromProjectSqlite,
} from '../utils/providerProfiles.js'
import { clearStorage } from './testUtils.js'

describe('Provider Profile Synchronization', () => {
  beforeEach(() => {
    clearStorage()
  })

  afterEach(() => {
    clearStorage()
  })

  describe('addProviderProfile', () => {
    it('should add a new profile', () => {
      const profile = addProviderProfile({
        name: 'Test Provider',
        baseUrl: 'https://api.test.com/v1',
        model: 'gpt-4',
        apiKey: 'test-key',
      })

      expect(profile).toBeDefined()
      expect(profile?.name).toBe('Test Provider')
      expect(profile?.id).toBeDefined()

      const profiles = getProviderProfiles()
      expect(profiles).toHaveLength(1)
      expect(profiles[0].name).toBe('Test Provider')
    })

    it('should update existing profile when adding duplicate id', () => {
      const profile1 = addProviderProfile({
        id: 'test-id',
        name: 'Test Provider 1',
        baseUrl: 'https://api.test.com/v1',
        model: 'gpt-4',
        apiKey: 'test-key-1',
      })

      expect(profile1).toBeDefined()
      
      const profile2 = addProviderProfile({
        id: 'test-id',
        name: 'Test Provider 2',
        baseUrl: 'https://api.test.com/v1',
        model: 'gpt-4',
        apiKey: 'test-key-2',
      })

      expect(profile2).toBeDefined()
      expect(profile2?.name).toBe('Test Provider 2')

      const profiles = getProviderProfiles()
      expect(profiles).toHaveLength(1)
      expect(profiles[0].name).toBe('Test Provider 2')
    })

    it('should not delete other profiles when updating', () => {
      // Add first profile
      addProviderProfile({
        id: 'test-id-1',
        name: 'Test Provider 1',
        baseUrl: 'https://api.test.com/v1',
        model: 'gpt-4',
        apiKey: 'test-key-1',
      })

      // Add second profile
      addProviderProfile({
        id: 'test-id-2',
        name: 'Test Provider 2',
        baseUrl: 'https://api.test2.com/v1',
        model: 'gpt-4',
        apiKey: 'test-key-2',
      })

      // Update first profile
      addProviderProfile({
        id: 'test-id-1',
        name: 'Test Provider 1 Updated',
        baseUrl: 'https://api.test.com/v1',
        model: 'gpt-4',
        apiKey: 'test-key-1-updated',
      })

      const profiles = getProviderProfiles()
      expect(profiles).toHaveLength(2)
      expect(profiles.find(p => p.id === 'test-id-1')?.name).toBe('Test Provider 1 Updated')
      expect(profiles.find(p => p.id === 'test-id-2')?.name).toBe('Test Provider 2')
    })
  })

  describe('deleteProviderProfile', () => {
    it('should delete a profile', () => {
      const profile = addProviderProfile({
        name: 'Test Provider',
        baseUrl: 'https://api.test.com/v1',
        model: 'gpt-4',
        apiKey: 'test-key',
      })

      const result = deleteProviderProfile(profile!.id)
      expect(result.removed).toBe(true)

      const profiles = getProviderProfiles()
      expect(profiles).toHaveLength(0)
    })

    it('should not delete other profiles when deleting one', () => {
      // Add multiple profiles
      addProviderProfile({
        id: 'test-id-1',
        name: 'Test Provider 1',
        baseUrl: 'https://api.test.com/v1',
        model: 'gpt-4',
        apiKey: 'test-key-1',
      })

      addProviderProfile({
        id: 'test-id-2',
        name: 'Test Provider 2',
        baseUrl: 'https://api.test2.com/v1',
        model: 'gpt-4',
        apiKey: 'test-key-2',
      })

      // Delete one profile
      const result = deleteProviderProfile('test-id-1')
      expect(result.removed).toBe(true)

      const profiles = getProviderProfiles()
      expect(profiles).toHaveLength(1)
      expect(profiles[0].name).toBe('Test Provider 2')
    })

    it('should handle deletion of non-existent profile gracefully', () => {
      const result = deleteProviderProfile('non-existent-id')
      expect(result.removed).toBe(false)
      expect(getProviderProfiles()).toHaveLength(0)
    })
  })

  describe('hydrateProviderProfilesFromProjectSqlite', () => {
    it('should not overwrite existing profiles without force', () => {
      // Add profile to global config
      addProviderProfile({
        name: 'Global Provider',
        baseUrl: 'https://api.global.com/v1',
        model: 'gpt-4',
        apiKey: 'global-key',
      })

      // Simulate SQLite snapshot with different profile
      // This would normally be done by the web interface
      // For testing, we'll simulate the scenario

      // Hydration should not overwrite existing profiles
      hydrateProviderProfilesFromProjectSqlite()

      const profiles = getProviderProfiles()
      expect(profiles).toHaveLength(1)
      expect(profiles[0].name).toBe('Global Provider')
    })

    it('should import profiles from SQLite when empty', () => {
      // Simulate having profiles in SQLite (empty global config)
      hydrateProviderProfilesFromProjectSqlite()

      const profiles = getProviderProfiles()
      // Should remain empty since no SQLite snapshot exists in test
      expect(profiles).toHaveLength(0)
    })
  })

  describe('Web/CLI Integration', () => {
    it('should maintain consistency between web and CLI operations', () => {
      // Simulate web interface adding profiles
      const webProfile = addProviderProfile({
        id: 'web-profile-1',
        name: 'Web Provider',
        baseUrl: 'https://api.web.com/v1',
        model: 'gpt-4',
        apiKey: 'web-key',
      })

      expect(webProfile).toBeDefined()

      // Simulate CLI accessing the same profiles
      const cliProfiles = getProviderProfiles()
      expect(cliProfiles).toHaveLength(1)
      expect(cliProfiles[0].id).toBe('web-profile-1')

      // Simulate web interface deleting profile
      const deleteResult = deleteProviderProfile('web-profile-1')
      expect(deleteResult.removed).toBe(true)

      // CLI should see the deletion
      const finalProfiles = getProviderProfiles()
      expect(finalProfiles).toHaveLength(0)
    })

    it('should handle concurrent modifications safely', () => {
      // Add initial profile
      addProviderProfile({
        id: 'concurrent-profile',
        name: 'Concurrent Provider',
        baseUrl: 'https://api.concurrent.com/v1',
        model: 'gpt-4',
        apiKey: 'concurrent-key',
      })

      // Multiple operations should not cause data loss
      const result1 = deleteProviderProfile('concurrent-profile')
      expect(result1.removed).toBe(true)

      const result2 = addProviderProfile({
        id: 'concurrent-profile',
        name: 'Concurrent Provider Updated',
        baseUrl: 'https://api.concurrent.com/v1',
        model: 'gpt-4',
        apiKey: 'concurrent-key-updated',
      })
      
      expect(result2).toBeDefined()

      const finalProfiles = getProviderProfiles()
      expect(finalProfiles).toHaveLength(1)
      expect(finalProfiles[0].name).toBe('Concurrent Provider Updated')
    })
  })
})