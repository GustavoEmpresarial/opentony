SQLite Backend for OpenTony Storage

Overview
- The project now supports using SQLite as the primary storage backend for secure data (credentials, tokens, profiles, etc.). A fallback to plaintext JSON storage remains available for safety and backward compatibility.

Activation
- By default, the storage backend remains the existing behavior (OS vaults with plaintext fallback).
- To enable SQLite as primary storage, set the environment variable:
  - On Linux/macOS: export OPENTONY_USE_SQLITE=true
  - On Windows PowerShell: $env:OPENTONY_USE_SQLITE = "true"
- When enabled, OpenTony migrates existing plaintext data into SQLite on first startup and subsequently uses SQLite for reads/writes.

Migration
- On first startup with SQLite enabled, the system checks if the SQLite store is empty. If plaintext storage contains data, it will migrate that data into SQLite under the key data and then clear the plaintext storage.
- Logs are minimal to avoid noisy output; migration is silent unless an error occurs.

Data model
- SQLite database is stored at ~/.opentony/secure-storage.sqlite3
- A single table stores a JSON payload:
  - Table: storage(id TEXT PRIMARY KEY, payload TEXT)
  - The data payload is a JSON representation of SecureStorageData (the same structure used by plaintext storage).

Notes
- If you need to disable SQLite temporarily, just unset OPENTONY_USE_SQLITE or set it to false. The system will revert to the previous vault + plaintext fallback behavior.
- For sensitive data, consider adding encryption at field level in your application layer.
