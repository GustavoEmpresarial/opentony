import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { Readable } from 'node:stream'

type ProxyConfig = {
  upstreamBaseUrl: string
  listenHost: string
  listenPort: number
  initialApiKeys: string[]
  keysFilePath: string
}

const RETRYABLE_STATUSES = new Set([429, 503, 529])
const RETRYABLE_AUTH_STATUSES = new Set([401, 402, 403])

function mustGetEnv(name: string): string {
  const value = process.env[name]?.trim()
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`)
  }
  return value
}

function normalizeBaseUrl(raw: string): string {
  return raw.endsWith('/') ? raw.slice(0, -1) : raw
}

function parseKeys(raw: string): string[] {
  return raw
    .split(/[\n,]/u)
    .map(value => value.trim())
    .filter(Boolean)
}

function readKeysFromFile(path: string): string[] {
  if (!existsSync(path)) {
    return []
  }
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { keys?: unknown }
    if (!Array.isArray(parsed.keys)) {
      return []
    }
    return parsed.keys
      .map(value => (typeof value === 'string' ? value.trim() : ''))
      .filter(Boolean)
  } catch {
    return []
  }
}

function saveKeysToFile(path: string, keys: string[]): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, `${JSON.stringify({ keys }, null, 2)}\n`, 'utf8')
}

function toUniqueKeys(keys: string[]): string[] {
  return [...new Set(keys.map(key => key.trim()).filter(Boolean))]
}

function buildConfig(): ProxyConfig {
  const upstreamBaseUrl = normalizeBaseUrl(
    process.env.OLLAMA_CLOUD_UPSTREAM_BASE_URL?.trim() ??
      process.env.UPSTREAM_BASE_URL?.trim() ??
      mustGetEnv('OLLAMA_CLOUD_UPSTREAM_BASE_URL'),
  )
  const keysFilePath = resolve(
    process.cwd(),
    process.env.OLLAMA_PROXY_KEYS_FILE?.trim() || '.opentony/ollama-cloud-keys.json',
  )
  const keySource =
    process.env.OLLAMA_CLOUD_KEYS ??
    process.env.OLLAMA_KEYS ??
    process.env.UPSTREAM_API_KEYS ??
    ''
  const envKeys = parseKeys(keySource)
  const fileKeys = readKeysFromFile(keysFilePath)
  const apiKeys = toUniqueKeys([...envKeys, ...fileKeys])
  if (apiKeys.length === 0) {
    throw new Error(
      'No API keys configured. Set OLLAMA_CLOUD_KEYS or use /__admin to add keys.',
    )
  }

  const listenHost = process.env.OLLAMA_PROXY_HOST?.trim() || '127.0.0.1'
  const listenPort = Number(process.env.OLLAMA_PROXY_PORT ?? '4010')
  if (!Number.isFinite(listenPort) || listenPort <= 0) {
    throw new Error(`Invalid OLLAMA_PROXY_PORT value: ${process.env.OLLAMA_PROXY_PORT}`)
  }

  return {
    upstreamBaseUrl,
    listenHost,
    listenPort,
    initialApiKeys: apiKeys,
    keysFilePath,
  }
}

function isRetryableResponse(status: number, bodyText: string): boolean {
  if (RETRYABLE_STATUSES.has(status) || RETRYABLE_AUTH_STATUSES.has(status)) {
    return true
  }
  if (!bodyText) {
    return false
  }
  const lowered = bodyText.toLowerCase()
  return (
    lowered.includes('insufficient_quota') ||
    lowered.includes('rate limit') ||
    lowered.includes('rate_limit') ||
    lowered.includes('quota exceeded') ||
    lowered.includes('quota_exceeded') ||
    lowered.includes('session usage limit') ||
    lowered.includes('upgrade for higher limits') ||
    lowered.includes('billing') ||
    lowered.includes('credit balance')
  )
}

function maskKey(apiKey: string): string {
  if (apiKey.length <= 10) {
    return `${apiKey.slice(0, 4)}...`
  }
  return `${apiKey.slice(0, 6)}...${apiKey.slice(-4)}`
}

function adminPageHtml(): string {
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Open Proxy UI</title>
    <style>
      :root {
        --bg: #0a0c10;
        --surface: #0f141c;
        --surface-2: #101722;
        --surface-3: #0c1118;
        --line: #1f2835;
        --line-soft: #19212c;
        --text: #e7edf8;
        --text-muted: #8d9aae;
        --primary: #2f6ff6;
        --danger: #ef4444;
        --ok: #22c55e;
      }
      body.light {
        --bg: #f5f7fb;
        --surface: #ffffff;
        --surface-2: #f7f9fc;
        --surface-3: #ffffff;
        --line: #dce3ef;
        --line-soft: #e6ebf4;
        --text: #172030;
        --text-muted: #5f6d86;
        --primary: #2f6ff6;
        --danger: #dc2626;
        --ok: #15803d;
      }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        font-family: Inter, ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial;
        background: radial-gradient(1200px 900px at 80% -20%, #1d2840 0%, var(--bg) 45%);
        color: var(--text);
      }
      .app {
        display: grid;
        grid-template-columns: 255px 295px 1fr;
        min-height: 100vh;
      }
      .sidebar, .history {
        border-right: 1px solid var(--line-soft);
        background: var(--surface-3);
        padding: 16px 12px;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .brand {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 8px 10px;
        font-weight: 700;
      }
      .brand-dot {
        width: 20px;
        height: 20px;
        border-radius: 50%;
        background: linear-gradient(135deg, #4b89ff, #7d5cff);
      }
      .nav-item {
        color: var(--text-muted);
        padding: 9px 10px;
        border-radius: 8px;
        border: 1px solid transparent;
        font-size: 14px;
      }
      .nav-item.active {
        color: var(--text);
        border-color: var(--line);
        background: #0f151e;
      }
      .fill { flex: 1; }
      .user {
        margin-top: 8px;
        border-top: 1px solid var(--line-soft);
        padding: 12px 10px 4px;
        color: var(--text-muted);
        font-size: 13px;
      }
      .history h2 {
        margin: 0;
        font-size: 22px;
      }
      .history .slug {
        color: var(--text-muted);
        font-size: 13px;
        margin-top: -4px;
      }
      .history-list {
        margin-top: 8px;
        border-top: 1px solid var(--line-soft);
      }
      .history-item {
        padding: 10px 0;
        border-bottom: 1px solid var(--line-soft);
      }
      .history-item .name {
        font-size: 13px;
      }
      .history-item .meta {
        margin-top: 4px;
        font-size: 11px;
        color: var(--text-muted);
      }
      .live-dot {
        display: inline-flex;
        align-items: center;
        gap: 5px;
      }
      .live-dot::before {
        content: "";
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #22c55e;
      }
      .main {
        padding: 18px 24px;
      }
      .topbar {
        display: flex;
        align-items: center;
        gap: 10px;
        border-bottom: 1px solid var(--line-soft);
        padding-bottom: 10px;
        margin-bottom: 14px;
      }
      .topbar .spacer { flex: 1; }
      .tab {
        font-size: 13px;
        color: var(--text-muted);
        padding: 6px 8px;
        border-radius: 7px;
      }
      .tab.active {
        color: var(--text);
        background: #101825;
        border: 1px solid #1d2a3d;
      }
      .header {
        display: flex;
        justify-content: space-between;
        align-items: center;
        margin-bottom: 14px;
      }
      .title {
        font-size: 28px;
        line-height: 1.2;
        margin: 0;
      }
      .subtitle {
        color: var(--text-muted);
        margin-top: 3px;
        font-size: 13px;
      }
      .badge {
        font-size: 11px;
        letter-spacing: 0.06em;
        color: #74ef9e;
        border: 1px solid #205f39;
        background: #102217;
        border-radius: 999px;
        padding: 4px 9px;
      }
      .card {
        border: 1px solid var(--line);
        background: var(--surface);
        border-radius: 12px;
        padding: 14px;
      }
      .card h3 {
        margin: 0 0 4px;
        font-size: 14px;
      }
      .muted {
        color: var(--text-muted);
        font-size: 12px;
      }
      .row {
        display: flex;
        gap: 8px;
        align-items: center;
      }
      input {
        flex: 1;
        width: 100%;
        background: #0b1017;
        color: var(--text);
        border: 1px solid #223044;
        border-radius: 9px;
        padding: 10px 11px;
        outline: none;
      }
      input:focus {
        border-color: #3867d9;
        box-shadow: 0 0 0 2px rgba(56, 103, 217, 0.2);
      }
      button {
        border: 0;
        border-radius: 9px;
        background: var(--primary);
        color: white;
        font-weight: 650;
        padding: 9px 12px;
        cursor: pointer;
      }
      button.secondary {
        background: #233142;
      }
      button.danger {
        background: var(--danger);
      }
      button.ghost {
        background: transparent;
        border: 1px solid var(--line);
        color: var(--text);
      }
      ul {
        list-style: none;
        margin: 0;
        padding: 0;
      }
      li {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 10px 0;
        border-top: 1px solid var(--line-soft);
      }
      li:first-child { border-top: 0; }
      code {
        color: #dbeafe;
        background: #0c1420;
        border: 1px solid #1e314f;
        border-radius: 7px;
        padding: 3px 8px;
        font-size: 12px;
      }
      .status {
        margin-top: 8px;
        min-height: 18px;
        font-size: 13px;
      }
      .ok { color: var(--ok); }
      .err { color: #fca5a5; }
      .prompt-card {
        min-height: calc(100vh - 120px);
      }
      .prompt-meta {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 10px;
      }
      .prompt-id {
        color: var(--text-muted);
        font-size: 12px;
      }
      .toolbar {
        display: flex;
        gap: 8px;
      }
      .editor {
        border: 1px solid var(--line);
        background: var(--surface-2);
        border-radius: 10px;
        padding: 10px;
      }
      .editor .line {
        color: var(--text);
        white-space: pre-wrap;
        font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
        font-size: 13px;
        line-height: 1.5;
      }
      .keys-panel {
        margin-top: 12px;
      }
      .stats {
        display: flex;
        gap: 10px;
        margin-top: 10px;
      }
      .stat {
        flex: 1;
        border: 1px solid var(--line-soft);
        border-radius: 10px;
        background: var(--surface-2);
        padding: 10px;
      }
      .stat-value { font-size: 20px; font-weight: 700; }
      .stat-label { font-size: 11px; color: var(--text-muted); }
      @media (max-width: 980px) {
        .app { grid-template-columns: 1fr; }
        .sidebar, .history { display: none; }
        .prompt-card { min-height: auto; }
      }
    </style>
  </head>
  <body>
    <div class="app">
      <aside class="sidebar">
        <div class="brand"><span class="brand-dot"></span> Open WebUI</div>
        <div class="nav-item">New Chat</div>
        <div class="nav-item">Search</div>
        <div class="nav-item">Notes</div>
        <div class="nav-item">Workspace</div>
        <div class="nav-item active">Prompt: Key Rotation</div>
        <div class="fill"></div>
        <div class="user">ollama-proxy-admin</div>
      </aside>
      <aside class="history">
        <h2>Grammar</h2>
        <div class="slug">/grammar</div>
        <div class="history-list">
          <div class="history-item">
            <div class="name"><span class="live-dot">Updated wording</span></div>
            <div class="meta">Admin - now</div>
          </div>
          <div class="history-item">
            <div class="name">Initial version</div>
            <div class="meta">Admin - earlier</div>
          </div>
        </div>
      </aside>
      <main class="main">
        <div class="topbar">
          <div class="tab">Models</div>
          <div class="tab">Knowledge</div>
          <div class="tab active">Prompts</div>
          <div class="tab">Skills</div>
          <div class="tab">Tools</div>
          <div class="spacer"></div>
          <button id="themeBtn" class="ghost" type="button">Theme</button>
        </div>
        <div class="header">
          <div>
            <h1 class="title">Ollama Cloud Keys</h1>
            <div class="subtitle">Gerencie e rode failover automatico entre varias API keys.</div>
          </div>
          <div class="badge">LIVE</div>
        </div>

        <section class="card prompt-card">
          <div class="prompt-meta">
            <div class="prompt-id">Prompt Content <code>4b946f</code></div>
            <div class="toolbar">
              <button class="secondary" type="button">Edit</button>
              <button class="ghost" type="button">Access</button>
            </div>
          </div>

          <div class="editor">
            <div class="line">Check the sentence or paragraph for grammar and clarity. You should rewrite it while keeping original meaning.</div>
            <div class="line">If you are unsure, ask for clarification.</div>
          </div>

          <div class="keys-panel">
            <h3 style="margin-top:12px;">Cadastrador de APIs</h3>
            <div class="muted">Cole uma key nova e salve no pool ativo.</div>
            <div class="row" style="margin-top:10px;">
              <input id="keyInput" placeholder="sk-..." />
              <button id="addBtn">Salvar</button>
            </div>
            <div id="status" class="status muted"></div>
            <div class="stats">
              <div class="stat">
                <div id="listCount" class="stat-value">0</div>
                <div class="stat-label">APIS CADASTRADAS</div>
              </div>
              <div class="stat">
                <div class="stat-value">4010</div>
                <div class="stat-label">PORTA PADRAO</div>
              </div>
            </div>
            <div class="row" style="justify-content:space-between; margin:12px 0 8px;">
              <h3 style="margin:0;">APIs cadastradas</h3>
              <button class="secondary" id="reloadBtn">Atualizar</button>
            </div>
            <div class="muted" style="margin-bottom:8px;">As chaves ficam mascaradas por seguranca.</div>
            <ul id="list"></ul>
          </div>
        </section>
      </main>
    </div>
    <script>
      const statusEl = document.getElementById('status');
      const listEl = document.getElementById('list');
      const keyInput = document.getElementById('keyInput');
      const listCountEl = document.getElementById('listCount');
      const themeBtn = document.getElementById('themeBtn');
      const subtitleEl = document.querySelector('.subtitle');

      function setStatus(message, ok) {
        statusEl.className = ok ? 'status ok' : 'status err';
        statusEl.textContent = message;
      }

      function applyTheme(mode) {
        if (mode === 'light') {
          document.body.classList.add('light');
          themeBtn.textContent = 'Dark';
          localStorage.setItem('proxy-ui-theme', 'light');
          return;
        }
        document.body.classList.remove('light');
        themeBtn.textContent = 'Light';
        localStorage.setItem('proxy-ui-theme', 'dark');
      }

      async function loadKeys() {
        const res = await fetch('/__admin/api/keys?t=' + Date.now(), { cache: 'no-store' });
        const data = await res.json();
        listEl.innerHTML = '';
        const keyCount = Array.isArray(data.keys) ? data.keys.length : 0;
        listCountEl.textContent = String(keyCount);
        if (subtitleEl) {
          const time = new Date().toLocaleTimeString();
          subtitleEl.textContent = 'Gerencie e rode failover automatico entre varias API keys. Atualizado: ' + time;
        }
        if (!Array.isArray(data.keys) || data.keys.length === 0) {
          const li = document.createElement('li');
          li.textContent = 'Nenhuma chave cadastrada.';
          listEl.appendChild(li);
          return;
        }
        for (const item of data.keys) {
          const li = document.createElement('li');
          const left = document.createElement('div');
          left.innerHTML = '<code>' + item.masked + '</code>';
          const removeBtn = document.createElement('button');
          removeBtn.className = 'danger';
          removeBtn.textContent = 'Remover';
          removeBtn.onclick = async () => {
            const r = await fetch('/__admin/api/keys/' + item.id, { method: 'DELETE' });
            const body = await r.json();
            setStatus(body.message || (r.ok ? 'Chave removida.' : 'Falha ao remover.'), r.ok);
            await loadKeys();
          };
          li.appendChild(left);
          li.appendChild(removeBtn);
          listEl.appendChild(li);
        }
      }
      document.getElementById('reloadBtn').onclick = loadKeys;
      document.getElementById('addBtn').onclick = async () => {
        const apiKey = keyInput.value.trim();
        if (!apiKey) return;
        const res = await fetch('/__admin/api/keys', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ apiKey }),
        });
        const data = await res.json();
        setStatus(data.message || (res.ok ? 'Chave cadastrada.' : 'Falha ao cadastrar.'), res.ok);
        if (res.ok) keyInput.value = '';
        await loadKeys();
      };
      themeBtn.onclick = () => {
        const isLight = document.body.classList.contains('light');
        applyTheme(isLight ? 'dark' : 'light');
      };
      applyTheme(localStorage.getItem('proxy-ui-theme') || 'dark');
      setInterval(() => {
        loadKeys().catch(() => {
          // keep interval resilient; explicit errors still shown by user actions
        });
      }, 4000);
      loadKeys().catch(error => {
        setStatus(String(error), false);
      });
    </script>
  </body>
</html>`
}

function toOutgoingHeaders(headers: Headers, apiKey: string): Headers {
  const outgoing = new Headers(headers)
  outgoing.delete('host')
  outgoing.delete('content-length')
  outgoing.set('authorization', `Bearer ${apiKey}`)
  return outgoing
}

function headersFromIncoming(
  headers: IncomingMessage['headers'],
): Headers {
  const result = new Headers()
  for (const [key, value] of Object.entries(headers)) {
    if (value === undefined) {
      continue
    }
    if (Array.isArray(value)) {
      result.set(key, value.join(', '))
      continue
    }
    result.set(key, value)
  }
  return result
}

function setNoCache(response: ServerResponse): void {
  response.setHeader(
    'cache-control',
    'no-store, no-cache, must-revalidate, proxy-revalidate, max-age=0',
  )
  response.setHeader('pragma', 'no-cache')
  response.setHeader('expires', '0')
}

async function readRequestBody(req: IncomingMessage): Promise<Buffer | null> {
  if (req.method === 'GET' || req.method === 'HEAD') {
    return null
  }
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
  }
  return Buffer.concat(chunks)
}

async function main(): Promise<void> {
  const config = buildConfig()
  const runtimeKeys = [...config.initialApiKeys]
  saveKeysToFile(config.keysFilePath, runtimeKeys)
  let roundRobinIndex = 0

  const server = createServer(async (incomingReq, outgoingRes) => {
    try {
      const incomingUrl = new URL(incomingReq.url ?? '/', 'http://localhost')
      const path = incomingUrl.pathname

      if (path === '/__admin' && incomingReq.method === 'GET') {
        outgoingRes.statusCode = 200
        setNoCache(outgoingRes)
        outgoingRes.setHeader('content-type', 'text/html; charset=utf-8')
        outgoingRes.end(adminPageHtml())
        return
      }

      if (path === '/__admin/api/keys' && incomingReq.method === 'GET') {
        outgoingRes.statusCode = 200
        setNoCache(outgoingRes)
        outgoingRes.setHeader('content-type', 'application/json; charset=utf-8')
        outgoingRes.end(
          JSON.stringify({
            keys: runtimeKeys.map((key, index) => ({ id: index, masked: maskKey(key) })),
          }),
        )
        return
      }

      if (path === '/__admin/api/keys' && incomingReq.method === 'POST') {
        const bodyBuffer = await readRequestBody(incomingReq)
        const payload = JSON.parse((bodyBuffer ?? Buffer.from('{}')).toString('utf8')) as {
          apiKey?: unknown
        }
        const apiKey = typeof payload.apiKey === 'string' ? payload.apiKey.trim() : ''
        if (!apiKey) {
          outgoingRes.statusCode = 400
          setNoCache(outgoingRes)
          outgoingRes.setHeader('content-type', 'application/json; charset=utf-8')
          outgoingRes.end(JSON.stringify({ message: 'apiKey is required.' }))
          return
        }
        if (runtimeKeys.includes(apiKey)) {
          outgoingRes.statusCode = 200
          setNoCache(outgoingRes)
          outgoingRes.setHeader('content-type', 'application/json; charset=utf-8')
          outgoingRes.end(JSON.stringify({ message: 'Chave ja cadastrada.' }))
          return
        }
        runtimeKeys.push(apiKey)
        saveKeysToFile(config.keysFilePath, runtimeKeys)
        outgoingRes.statusCode = 201
        setNoCache(outgoingRes)
        outgoingRes.setHeader('content-type', 'application/json; charset=utf-8')
        outgoingRes.end(JSON.stringify({ message: 'Chave cadastrada com sucesso.' }))
        return
      }

      if (path.startsWith('/__admin/api/keys/') && incomingReq.method === 'DELETE') {
        const idText = path.slice('/__admin/api/keys/'.length)
        const id = Number(idText)
        if (!Number.isInteger(id) || id < 0 || id >= runtimeKeys.length) {
          outgoingRes.statusCode = 404
          setNoCache(outgoingRes)
          outgoingRes.setHeader('content-type', 'application/json; charset=utf-8')
          outgoingRes.end(JSON.stringify({ message: 'Chave nao encontrada.' }))
          return
        }
        runtimeKeys.splice(id, 1)
        saveKeysToFile(config.keysFilePath, runtimeKeys)
        if (runtimeKeys.length === 0) {
          roundRobinIndex = 0
        } else if (roundRobinIndex >= runtimeKeys.length) {
          roundRobinIndex = 0
        }
        outgoingRes.statusCode = 200
        setNoCache(outgoingRes)
        outgoingRes.setHeader('content-type', 'application/json; charset=utf-8')
        outgoingRes.end(JSON.stringify({ message: 'Chave removida.' }))
        return
      }

      const targetUrl = `${config.upstreamBaseUrl}${incomingUrl.pathname}${incomingUrl.search}`
      const requestBody = await readRequestBody(incomingReq)
      if (runtimeKeys.length === 0) {
        outgoingRes.statusCode = 503
        outgoingRes.setHeader('content-type', 'text/plain; charset=utf-8')
        outgoingRes.end('No API keys configured.')
        return
      }

      const start = roundRobinIndex
      const maxAttempts = runtimeKeys.length

      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        const keyIndex = (start + attempt) % runtimeKeys.length
        const apiKey = runtimeKeys[keyIndex]
        const maskedKey = maskKey(apiKey)
        const response = await fetch(targetUrl, {
          method: incomingReq.method,
          headers: toOutgoingHeaders(headersFromIncoming(incomingReq.headers), apiKey),
          body: requestBody ?? undefined,
          redirect: 'manual',
        })

        const isLastAttempt = attempt === maxAttempts - 1
        const retryBodyText = isLastAttempt ? '' : await response.clone().text()
        if (!isLastAttempt && isRetryableResponse(response.status, retryBodyText)) {
          console.warn(
            `[proxy] retrying with next key after ${response.status} using ${maskedKey}`,
          )
          roundRobinIndex = (keyIndex + 1) % runtimeKeys.length
          continue
        }

        roundRobinIndex = (keyIndex + 1) % runtimeKeys.length
        if (attempt > 0) {
          console.info(
            `[proxy] request recovered on attempt ${attempt + 1} with ${maskedKey} (status ${response.status})`,
          )
        }
        outgoingRes.statusCode = response.status
        response.headers.forEach((value, key) => {
          if (key.toLowerCase() === 'content-length') {
            return
          }
          outgoingRes.setHeader(key, value)
        })
        if (!response.body) {
          outgoingRes.end()
          return
        }
        Readable.fromWeb(response.body as globalThis.ReadableStream).pipe(outgoingRes)
        return
      }

      outgoingRes.statusCode = 502
      outgoingRes.end('All upstream keys failed.')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'unknown error'
      outgoingRes.statusCode = 500
      outgoingRes.setHeader('content-type', 'text/plain; charset=utf-8')
      outgoingRes.end(`Proxy error: ${message}`)
    }
  })

  server.listen(config.listenPort, config.listenHost, () => {
    const masked = runtimeKeys.map((key, idx) => `key${idx + 1}:${key.slice(0, 6)}...`)
    console.log(
      [
        'Ollama Cloud key-rotation proxy is running.',
        `listen=http://${config.listenHost}:${config.listenPort}`,
        `upstream=${config.upstreamBaseUrl}`,
        `keys=${masked.join(', ')}`,
        `admin=http://${config.listenHost}:${config.listenPort}/__admin`,
      ].join(' '),
    )
  })
}

main().catch(error => {
  const message = error instanceof Error ? error.message : String(error)
  console.error(`[ollama-cloud-key-proxy] ${message}`)
  process.exit(1)
})
