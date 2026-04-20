/**
 * Project-local SQLite persistence (OpenTony-specific).
 *
 * Stack: Bun → `bun:sqlite`; Node (bundled CLI) → `node:sqlite` (Node 22+).
 * One WAL database per project: `<cwd>/.opentony/app-config.sqlite`.
 */
export {
  APP_KV_KEY_MODEL_PROVIDER_ENTRIES,
  APP_KV_KEY_PROVIDER_PROFILES_SNAPSHOT,
  APP_KV_NAMESPACE_MODEL_PROVIDER_KEYS,
  APP_KV_NAMESPACE_PROVIDER_PROFILE,
  APP_KV_NAMESPACE_PROVIDER_PROFILES,
  deleteAppKv,
  getAppConfigSqlitePath,
  getAppKvJson,
  getAppKvJsonAt,
  isAppConfigSqliteMirrorEnabled,
  openAppKvDatabaseAt,
  persistProviderProfilesSnapshotToSqlite,
  upsertAppKvJson,
  upsertAppKvJsonAt,
} from './appConfigSqlite.js'
