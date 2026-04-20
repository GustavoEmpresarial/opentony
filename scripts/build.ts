/**
 * OpenTony build script — bundles the TypeScript source into a single
 * distributable JS file using Bun's bundler.
 */

import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'fs'
import { join } from 'path'
import { noTelemetryPlugin } from './no-telemetry-plugin'

const pkg = JSON.parse(readFileSync('./package.json', 'utf-8'))
const version = pkg.version

const featureFlags: Record<string, boolean> = {
  VOICE_MODE: false,
  PROACTIVE: false,
  KAIROS: false,
  BRIDGE_MODE: false,
  DAEMON: false,
  AGENT_TRIGGERS: false,
  MONITOR_TOOL: true,
  ABLATION_BASELINE: false,
  DUMP_SYSTEM_PROMPT: false,
  CACHED_MICROCOMPACT: false,
  COORDINATOR_MODE: true,
  BUILTIN_EXPLORE_PLAN_AGENTS: true,
  CONTEXT_COLLAPSE: false,
  COMMIT_ATTRIBUTION: false,
  TEAMMEM: true,
  UDS_INBOX: false,
  BG_SESSIONS: false,
  AWAY_SUMMARY: false,
  TRANSCRIPT_CLASSIFIER: false,
  WEB_BROWSER_TOOL: false,
  MESSAGE_ACTIONS: true,
  BUDDY: true,
  CHICAGO_MCP: false,
  COWORKER_TYPE_TELEMETRY: false,
}

const featureCallRe = /\bfeature\(\s*['"](\w+)['"][,\s]*\)/gs
const featureImportRe = /import\s*\{[^}]*\bfeature\b[^}]*\}\s*from\s*['"]bun:bundle['"];?\s*\n?/g
const modifiedFiles = new Map<string, string>()

function preProcessFeatureFlags(dir: string) {
  for (const ent of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, ent.name)
    if (ent.isDirectory()) { preProcessFeatureFlags(full); continue }
    if (!/\.(ts|tsx)$/.test(ent.name)) continue
    const raw = readFileSync(full, 'utf-8')
    if (!raw.includes('feature(')) continue
    let contents = raw
    contents = contents.replace(featureImportRe, '')
    contents = contents.replace(featureCallRe, (_match, name) =>
      String((featureFlags as Record<string, boolean>)[name] ?? false),
    )
    if (contents !== raw) {
      modifiedFiles.set(full, raw)
      writeFileSync(full, contents)
    }
  }
}

function restoreModifiedFiles() {
  for (const [path, original] of modifiedFiles) {
    writeFileSync(path, original)
  }
  modifiedFiles.clear()
}

preProcessFeatureFlags(join(import.meta.dir, '..', 'src'))
const numModified = modifiedFiles.size

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    restoreModifiedFiles()
    process.exit(signal === 'SIGINT' ? 130 : 143)
  })
}

try {
const result = await Bun.build({
  entrypoints: ['./src/entrypoints/cli.tsx', './src/entrypoints/web.ts'],
  outdir: './dist',
  target: 'node',
  format: 'esm',
  splitting: false,
  sourcemap: 'external',
  minify: false,
  naming: (file) => file.endsWith('cli.tsx') ? 'cli.js' : 'web.js',
  define: {
    'MACRO.VERSION': JSON.stringify('99.0.0'),
    'MACRO.DISPLAY_VERSION': JSON.stringify(version),
    'MACRO.BUILD_TIME': JSON.stringify(new Date().toISOString()),
    'MACRO.ISSUES_EXPLAINER': JSON.stringify('report the issue at GitHub'),
    'MACRO.PACKAGE_URL': JSON.stringify('opentony'),
    'MACRO.NATIVE_PACKAGE_URL': 'undefined',
  },
  plugins: [
    noTelemetryPlugin,
    {
      name: 'bun-bundle-shim',
      setup(build) {
        build.onResolve({ filter: /.*/, namespace: 'stub' }, args => ({ path: args.path, namespace: 'stub' }))
        build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ 
          contents: `
            const noop = () => null;
            const handler = { get(_, prop) { if (prop === '__esModule') return true; return noop; } };
            export const BROWSER_TOOLS = [];
            export const plot = noop;
            export const createClaudeForChromeMcpServer = noop;
            export const getMcpConfigForManifest = noop;
            export const SandboxRuntimeConfigSchema = { parse: () => ({}) };
            export const ExportResultCode = { SUCCESS: 0, FAILED: 1 };
            export const SandboxManager = noop;
            export const SandboxViolationStore = noop;
            export default new Proxy(noop, handler);
          `, 
          loader: 'js' 
        }))
        
        const missing = [
          '@ant/claude-for-chrome-mcp',
          '@aws-sdk/client-sts',
          '@aws-sdk/client-bedrock',
          '@opentelemetry/exporter-metrics-otlp-grpc',
          '@opentelemetry/exporter-metrics-otlp-http',
          '@opentelemetry/exporter-metrics-otlp-proto',
          '@opentelemetry/exporter-prometheus',
          '@opentelemetry/exporter-logs-otlp-grpc',
          '@opentelemetry/exporter-logs-otlp-proto',
          '@opentelemetry/exporter-trace-otlp-http',
          '@opentelemetry/exporter-trace-otlp-proto',
          '@anthropic-ai/mcpb',
          'asciichart',
          './MonitorMcpDetailDialog.js',
        ]
        
        for (const mod of missing) {
          build.onResolve({ filter: new RegExp(`^${mod}$`) }, () => ({ path: mod, namespace: 'stub' }))
        }

        build.onResolve({ filter: /^react\/compiler-runtime$/ }, () => ({ path: 'react/compiler-runtime', namespace: 'react-compiler-shim' }))
        build.onLoad({ filter: /.*/, namespace: 'react-compiler-shim' }, () => ({ contents: `export function c(size) { return new Array(size).fill(Symbol.for('react.memo_cache_sentinel')); }`, loader: 'js' }))
      }
    }
  ],
  external: ['@opentelemetry/api', 'sharp', 'google-auth-library', '@aws-sdk/client-bedrock', '@aws-sdk/client-bedrock-runtime'],
})

if (!result.success) {
  console.error('Build failed:')
  for (const log of result.logs) console.error(log)
  process.exitCode = 1
} else {
  const root = join(import.meta.dir, '..')
  const webSrc = join(root, 'web')
  const webDst = join(root, 'dist', 'web')
  if (existsSync(webSrc)) {
    cpSync(webSrc, webDst, { recursive: true })
  }
  console.log(`✓ Built opentony v${version} → dist/cli.js, dist/web.js (+ dist/web/)`)
}
} finally {
  restoreModifiedFiles()
  console.log(`  🔄 feature-flags: pre-processed ${numModified} files (restored)`)
}
