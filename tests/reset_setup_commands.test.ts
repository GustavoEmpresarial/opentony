import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  executeFullReset,
  executeResetIfConfirmed,
} from '../src/commands/reset/resetCore.js'
import {
  persistSetupSelectionsAtomically,
  validateProviderConnectivity,
  type SetupSelections,
} from '../src/commands/setup/setupCore.js'
import { getGlobalConfig } from '../src/utils/config.js'
import { discoverCommands } from '../scripts/commands_db/discovery.js'

function tempWorkspace(): { cwd: string; configHomeDir: string } {
  const root = mkdtempSync(join(tmpdir(), 'opentony-reset-setup-'))
  return {
    cwd: join(root, 'workspace'),
    configHomeDir: join(root, 'home'),
  }
}

describe('/reset and /setup', () => {
  it('/reset --force wipes expected files and paths', async () => {
    const paths = tempWorkspace()
    mkdirSync(paths.cwd, { recursive: true })
    mkdirSync(paths.configHomeDir, { recursive: true })

    const filesToCreate = [
      join(paths.cwd, '.opentony-profile.json'),
      join(paths.cwd, '.mcp.json'),
      join(paths.cwd, '.opentony', 'settings.json'),
      join(paths.configHomeDir, 'settings.json'),
      join(paths.configHomeDir, 'cache', 'entry.txt'),
      join(paths.configHomeDir, 'ide', 'integration.json'),
    ]
    for (const file of filesToCreate) {
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, 'seed')
    }

    const result = await executeFullReset(paths)
    expect(result.results.length).toBe(6)
    expect(result.errors.length).toBe(0)
    for (const file of filesToCreate) {
      expect(existsSync(file)).toBe(false)
    }
  })

  it('/reset without confirmation aborts with no changes', async () => {
    const paths = tempWorkspace()
    mkdirSync(paths.cwd, { recursive: true })
    const marker = join(paths.cwd, '.opentony-profile.json')
    writeFileSync(marker, 'seed')

    const execution = await executeResetIfConfirmed('no', paths)
    expect(execution.aborted).toBe(true)
    expect(execution.result).toBeNull()
    expect(existsSync(marker)).toBe(true)
  })

  it('/setup persists selections atomically', () => {
    const paths = tempWorkspace()
    mkdirSync(paths.cwd, { recursive: true })
    const selections: SetupSelections = {
      locale: 'en',
      providers: [
        {
          id: 'p1',
          name: 'OpenAI',
          baseUrl: 'https://api.openai.com/v1',
          apiKey: 'sk-test',
          model: 'gpt-5.4',
        },
      ],
      defaultModel: 'gpt-5.4',
      mcpServers: [{ name: 'demo', url: 'https://example.com/mcp' }],
      ideIntegrations: ['vscode'],
      theme: 'dark',
    }

    const filePath = persistSetupSelectionsAtomically(selections, paths.cwd)
    expect(existsSync(filePath)).toBe(true)
    const loaded = JSON.parse(readFileSync(filePath, 'utf8')) as SetupSelections
    expect(loaded.locale).toBe('en')
    expect(loaded.providers[0]?.name).toBe('OpenAI')
    expect(loaded.defaultModel).toBe('gpt-5.4')
    expect(getGlobalConfig().theme).toBe('dark')
  })

  it('/setup connectivity check returns clear error for invalid key', async () => {
    const result = await validateProviderConnectivity(
      {
        id: 'bad',
        name: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'invalid',
        model: 'gpt-5.4',
      },
      (async () =>
        new Response('invalid api key', {
          status: 401,
          statusText: 'Unauthorized',
        })) as typeof fetch,
    )
    expect(result.ok).toBe(false)
    expect(result.message.toLowerCase()).toContain('401')
  })

  it('registers /reset and /setup in command registry', () => {
    const discovery = discoverCommands(process.cwd())
    expect(discovery.commands.some(command => command.name === 'reset')).toBe(true)
    expect(discovery.commands.some(command => command.name === 'setup')).toBe(true)
  })
})
