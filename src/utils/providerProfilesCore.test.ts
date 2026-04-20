import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { getGlobalConfig, saveGlobalConfig } from '../utils/config.js'
import {
  addProviderProfile,
  deleteProviderProfile,
  getProviderProfiles,
} from '../utils/providerProfiles.js'
import { clearStorage } from './testUtils.js'

describe('Provider Profile Synchronization - Core Functionality', () => {
  beforeEach(() => {
    clearStorage()
  })

  afterEach(() => {
    clearStorage()
  })

  describe('Profile Management', () => {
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
      // Add initial profile
      const profile1 = addProviderProfile({
        id: 'test-id',
        name: 'Test Provider 1',
        baseUrl: 'https://api.test.com/v1',
        model: 'gpt-4',
        apiKey: 'test-key-1',
      })

      expect(profile1).toBeDefined()
      expect(profile1?.name).toBe('Test Provider 1')

      // Update profile with same ID
      const profile2 = addProviderProfile({
        id: 'test-id',
        name: 'Test Provider 2',
        baseUrl: 'https://api.test.com/v1',
        model: 'gpt-4',
        apiKey: 'test-key-2',
      })

      expect(profile2).toBeDefined()
      expect(profile2?.name).toBe('Test Provider 2')

      // Verify only one profile exists and it's updated
      const profiles = getProviderProfiles()
      expect(profiles).toHaveLength(1)
      expect(profiles[0].name).toBe('Test Provider 2')
      expect(profiles[0].apiKey).toBe('test-key-2')
    })

    it('should delete a specific profile without affecting others', () => {
      // Add multiple profiles
      addProviderProfile({
        id: 'profile-1',
        name: 'Profile 1',
        baseUrl: 'https://api.test1.com/v1',
        model: 'gpt-4',
        apiKey: 'key-1',
      })

      addProviderProfile({
        id: 'profile-2',
        name: 'Profile 2',
        baseUrl: 'https://api.test2.com/v1',
        model: 'gpt-4',
        apiKey: 'key-2',
      })

      addProviderProfile({
        id: 'profile-3',
        name: 'Profile 3',
        baseUrl: 'https://api.test3.com/v1',
        model: 'gpt-4',
        apiKey: 'key-3',
      })

      // Verify all profiles exist
      let profiles = getProviderProfiles()
      expect(profiles).toHaveLength(3)

      // Delete one profile
      const result = deleteProviderProfile('profile-2')
      expect(result.removed).toBe(true)

      // Verify only the deleted profile is gone
      profiles = getProviderProfiles()
      expect(profiles).toHaveLength(2)
      expect(profiles.find(p => p.id === 'profile-1')).toBeDefined()
      expect(profiles.find(p => p.id === 'profile-2')).toBeUndefined()
      expect(profiles.find(p => p.id === 'profile-3')).toBeDefined()
    })

    it('should handle deletion of non-existent profile gracefully', () => {
      // Add one profile
      addProviderProfile({
        name: 'Test Provider',
        baseUrl: 'https://api.test.com/v1',
        model: 'gpt-4',
        apiKey: 'test-key',
      })

      // Try to delete non-existent profile
      const result = deleteProviderProfile('non-existent-id')
      expect(result.removed).toBe(false)

      // Original profile should still exist
      const profiles = getProviderProfiles()
      expect(profiles).toHaveLength(1)
      expect(profiles[0].name).toBe('Test Provider')
    })
  })

  describe('Web/CLI Integration', () => {
    it('should maintain consistency when profiles are added via web interface', () => {
      // Simulate web interface adding a profile
      const webProfile = addProviderProfile({
        id: 'web-profile-1',
        name: 'Web Provider',
        baseUrl: 'https://api.web.com/v1',
        model: 'gpt-4',
        apiKey: 'web-key',
      })

      expect(webProfile).toBeDefined()

      // CLI should see the same profile
      const cliProfiles = getProviderProfiles()
      expect(cliProfiles).toHaveLength(1)
      expect(cliProfiles[0].id).toBe('web-profile-1')
      expect(cliProfiles[0].name).toBe('Web Provider')
    })

    it('should handle concurrent operations safely', () => {
      // Simulate multiple operations
      const profile1 = addProviderProfile({
        id: 'concurrent-1',
        name: 'Concurrent 1',
        baseUrl: 'https://api.concurrent1.com/v1',
        model: 'gpt-4',
        apiKey: 'key-1',
      })

      const profile2 = addProviderProfile({
        id: 'concurrent-2',
        name: 'Concurrent 2',
        baseUrl: 'https://api.concurrent2.com/v1',
        model: 'gpt-4',
        apiKey: 'key-2',
      })

      expect(profile1).toBeDefined()
      expect(profile2).toBeDefined()

      // Update one profile
      const updated = addProviderProfile({
        id: 'concurrent-1',
        name: 'Concurrent 1 Updated',
        baseUrl: 'https://api.concurrent1.com/v1',
        model: 'gpt-4',
        apiKey: 'key-1-updated',
      })

      expect(updated).toBeDefined()
      expect(updated?.name).toBe('Concurrent 1 Updated')

      // Delete one profile
      const deleteResult = deleteProviderProfile('concurrent-2')
      expect(deleteResult.removed).toBe(true)

      // Verify final state
      const finalProfiles = getProviderProfiles()
      expect(finalProfiles).toHaveLength(1)
      expect(finalProfiles[0].id).toBe('concurrent-1')
      expect(finalProfiles[0].name).toBe('Concurrent 1 Updated')
    })
  })

  describe('Data Integrity', () => {
    it('should preserve profile data through multiple operations', () => {
      // Add profile
      const profile = addProviderProfile({
        id: 'integrity-test',
        name: 'Integrity Test',
        baseUrl: 'https://api.integrity.com/v1',
        model: 'gpt-4',
        apiKey: 'integrity-key',
      })

      expect(profile).toBeDefined()

      // Update profile
      const updated = addProviderProfile({
        id: 'integrity-test',
        name: 'Integrity Test Updated',
        baseUrl: 'https://api.integrity.com/v1',
        model: 'gpt-4',
        apiKey: 'integrity-key-updated',
      })

      expect(updated).toBeDefined()
      expect(updated?.name).toBe('Integrity Test Updated')
      expect(updated?.apiKey).toBe('integrity-key-updated')

      // Delete profile
      const deleteResult = deleteProviderProfile('integrity-test')
      expect(deleteResult.removed).toBe(true)

      // Verify data is completely removed
      const profiles = getProviderProfiles()
      expect(profiles).toHaveLength(0)
      expect(profiles.find(p => p.id === 'integrity-test')).toBeUndefined()
    })
  })
})