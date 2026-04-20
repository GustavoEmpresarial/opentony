# Ollama Cloud Multi-Key Failover (Single Provider)

Use this when you want **one OpenTony provider** but multiple Ollama Cloud API keys:

- key 1 hits quota/rate-limit
- proxy retries with key 2
- then key 3, etc.

## 1) Configure environment variables

```bash
export OLLAMA_CLOUD_UPSTREAM_BASE_URL="https://YOUR_OLLAMA_OPENAI_BASE_URL"
export OLLAMA_CLOUD_KEYS="sk-key-1,sk-key-2,sk-key-3"
export OLLAMA_PROXY_HOST="127.0.0.1"    # optional (default 127.0.0.1)
export OLLAMA_PROXY_PORT="4010"         # optional (default 4010)
```

`OLLAMA_CLOUD_UPSTREAM_BASE_URL` must be the same upstream base URL you already use for Ollama Cloud.

## 2) Start proxy

```bash
npm run proxy:ollama-cloud
```

After startup, open:

- `http://127.0.0.1:4010/__admin`

In this web panel you can:

- register new API keys
- view registered keys (masked)
- remove keys

Keys are persisted in `.opentony/ollama-cloud-keys.json` (or in the path set by `OLLAMA_PROXY_KEYS_FILE`).

## 3) Configure one provider in OpenTony

In `/provider`, create or edit a single OpenAI-compatible provider:

- Base URL: `http://127.0.0.1:4010`
- API key: any non-empty placeholder value (proxy overwrites Authorization)
- Model: your desired Ollama Cloud model

## Retry behavior

The proxy rotates through keys and retries on:

- HTTP `429`
- HTTP `503`
- HTTP `529`
- error payloads that include quota/rate-limit markers

If all keys fail, the last failure is returned to the client.
