#!/usr/bin/env node

// Simple test to verify the fix works
import {
  addProviderProfile,
  deleteProviderProfile,
  getProviderProfiles,
  hydrateProviderProfilesFromProjectSqlite,
} from './src/utils/providerProfiles.js';

console.log('Testing provider profile synchronization fix...');

// Clear any existing profiles
console.log('1. Clearing existing profiles...');
const initialProfiles = getProviderProfiles();
console.log(`Initial profiles count: ${initialProfiles.length}`);

// Test 1: Add profile via "web interface"
console.log('\n2. Adding profile via web interface...');
const webProfile = addProviderProfile({
  id: 'web-test-profile',
  name: 'Web Test Provider',
  baseUrl: 'https://api.web-test.com/v1',
  model: 'gpt-4',
  apiKey: 'web-test-key',
});

console.log(`Web profile added: ${webProfile ? 'SUCCESS' : 'FAILED'}`);
if (webProfile) {
  console.log(`  - Name: ${webProfile.name}`);
  console.log(`  - ID: ${webProfile.id}`);
}

const profilesAfterWebAdd = getProviderProfiles();
console.log(`Profiles after web add: ${profilesAfterWebAdd.length}`);

// Test 2: CLI should see the same profile
console.log('\n3. CLI accessing profiles...');
const cliProfiles = getProviderProfiles();
console.log(`CLI sees ${cliProfiles.length} profiles`);

if (cliProfiles.length > 0) {
  console.log(`First profile: ${cliProfiles[0].name} (${cliProfiles[0].id})`);
}

// Test 3: Delete profile via CLI
console.log('\n4. Deleting profile via CLI...');
const deleteResult = deleteProviderProfile('web-test-profile');
console.log(`Delete result: ${deleteResult.removed ? 'SUCCESS' : 'FAILED'}`);
if (deleteResult.removed) {
  console.log(`Removed profile: ${deleteResult.activeProfileId ? 'Active profile set to: ' + deleteResult.activeProfileId : 'No active profile'}`);
}

// Test 4: Verify deletion
console.log('\n5. Verifying deletion...');
const finalProfiles = getProviderProfiles();
console.log(`Final profiles count: ${finalProfiles.length}`);

if (finalProfiles.length === 0) {
  console.log('SUCCESS: Profile was properly deleted');
} else {
  console.log('FAILED: Profile still exists');
  finalProfiles.forEach(p => {
    console.log(`  Remaining profile: ${p.name} (${p.id})`);
  });
}

console.log('\n6. Testing duplicate ID handling...');
// Add profile with same ID again
const profile1 = addProviderProfile({
  id: 'duplicate-test',
  name: 'First Profile',
  baseUrl: 'https://api.first.com/v1',
  model: 'gpt-4',
  apiKey: 'first-key',
});

const profile2 = addProviderProfile({
  id: 'duplicate-test',
  name: 'Second Profile (Updated)',
  baseUrl: 'https://api.second.com/v1',
  model: 'gpt-4',
  apiKey: 'second-key',
});

const profilesAfterDup = getProviderProfiles();
console.log(`Profiles after duplicate ID test: ${profilesAfterDup.length}`);

if (profilesAfterDup.length === 1 && profilesAfterDup[0].name === 'Second Profile (Updated)') {
  console.log('SUCCESS: Duplicate ID handled correctly (updated instead of creating new)');
} else {
  console.log('FAILED: Duplicate ID not handled correctly');
  profilesAfterDup.forEach((p, index) => {
    console.log(`  Profile ${index + 1}: ${p.name} (${p.id})`);
  });
}

console.log('\nTest completed.');