import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Try to load the module directly
try {
  const providerProfiles = await import('./src/utils/providerProfiles.js');
  console.log('Module loaded successfully');
  console.log('Available exports:', Object.keys(providerProfiles));
} catch (error) {
  console.error('Error loading module:', error.message);
}