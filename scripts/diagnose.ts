// Lightweight diagnostic tool for OpenTony storage and provider health
import { getSecureStorage } from '../src/utils/secureStorage/index.js'
import { sqliteStorage } from '../src/utils/secureStorage/sqliteStorage.js'

async function main() {
  console.log('OpenTony Diagnostics')
  const usingSQLite = (process.env.OPENTONY_USE_SQLITE ?? 'false') === 'true' || process.env.OPENTONY_USE_SQLITE === '1'
  console.log(`- SQLite as primary storage: ${usingSQLite}`)

  const storage = getSecureStorage()
  try {
    const v = storage.read()
    console.log('- SecureStorage.read():', v ? 'data present' : 'no data')
  } catch (e) {
    console.log('- SecureStorage.read() error:', (e as Error).message)
  }

  try {
    const v2 = await storage.readAsync()
    console.log('- SecureStorage.readAsync():', v2 ? 'data present' : 'no data')
  } catch (e) {
    console.log('- SecureStorage.readAsync() error:', (e as Error).message)
  }

  // Quick check for sqlite-specific state by attempting a direct read
  try {
    // If sqliteStorage is available, try a trivial read
    if (typeof sqliteStorage?.read === 'function') {
      const raw = sqliteStorage.read()
      console.log('- SQLite storage read():', raw ? 'has data' : 'empty')
    }
  } catch {
    // ignore
  }
  console.log('Diagnostics complete')
}

main().catch(err => {
  console.error('Diagnostics failed:', err)
  process.exit(1)
})
