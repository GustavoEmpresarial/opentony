import { afterEach, beforeEach, describe, expect, test } from 'bun:test'

import {
  builtInCommandNames,
  findCommand,
  filterCommandsForRemoteMode,
  getCommands,
  type Command,
  type CommandBase,
  type PromptCommand,
} from './commands.js'
import clear from './commands/clear/index.js'
import provider from './commands/provider/index.js'
import reset from './commands/reset/index.js'
import setup from './commands/setup/index.js'
import { processUserInput } from './utils/processUserInput/processUserInput.js'
import { processPromptSlashCommand } from './utils/processUserInput/processSlashCommand.js'
import { parseSlashCommand } from './utils/slashCommandParsing.js'

const originalAnthropicApiKey = process.env.ANTHROPIC_API_KEY

beforeEach(() => {
  process.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || 'test-key'
})

afterEach(() => {
  if (originalAnthropicApiKey === undefined) {
    delete process.env.ANTHROPIC_API_KEY
  } else {
    process.env.ANTHROPIC_API_KEY = originalAnthropicApiKey
  }
})

function createTestContext(commands: Command[]): any {
  return {
    options: {
      commands,
      tools: [],
      isNonInteractiveSession: false,
      refreshTools: () => [],
    },
    getAppState: () => ({
      toolPermissionContext: { mode: 'default' },
      mcp: { clients: [] },
      kairosEnabled: false,
    }),
    setAppState: () => {},
    setMessages: () => {},
    requestPrompt: async () => '',
    messages: [],
    abortController: new AbortController(),
  }
}

function makeLocalCommand(name: string): Command {
  return {
    type: 'local',
    name,
    description: `${name} local test command`,
    supportsNonInteractive: true,
    load: async () => ({
      call: async () => ({ type: 'text', value: `${name} ok` }),
    }),
  }
}

function makeLocalJsxCommand(name: string): Command {
  return {
    type: 'local-jsx',
    name,
    description: `${name} local jsx test command`,
    load: async () => ({
      call: async onDone => {
        onDone(`${name} ok`, { display: 'system' })
        return null
      },
    }),
  }
}

function makePromptCommand(name: string): CommandBase & PromptCommand {
  return {
    type: 'prompt',
    name,
    description: `${name} prompt test command`,
    progressMessage: `running ${name}`,
    contentLength: 0,
    source: 'builtin',
    getPromptForCommand: async args => [
      { type: 'text', text: `prompt:${name}:${args}` },
    ],
  }
}

describe('command inventory smoke', () => {
  test('built-in commands are uniquely named and lazy-load cleanly', async () => {
    const commands = await getCommands(process.cwd())
    const builtIns = commands.filter(command => builtInCommandNames().has(command.name))

    expect(builtIns.length).toBeGreaterThan(20)
    expect(new Set(builtIns.map(command => command.name)).size).toBe(builtIns.length)
    expect(findCommand('reset', builtIns)?.name).toBe('reset')
    expect(findCommand('clear', builtIns)?.name).toBe('clear')

    for (const command of builtIns) {
      expect(command.name.length).toBeGreaterThan(0)
      expect(command.description.length).toBeGreaterThan(0)

      if (command.type === 'prompt') {
        expect(typeof command.getPromptForCommand).toBe('function')
        continue
      }

      const mod = await command.load()
      expect(typeof mod.call).toBe('function')
    }
  })
})

describe('command dispatch smoke', () => {
  test('parses slash commands with arguments', () => {
    expect(parseSlashCommand('/reset --force')).toEqual({
      commandName: 'reset',
      args: '--force',
      isMcp: false,
    })
  })

  test('dispatches local commands through processUserInput', async () => {
    const command = makeLocalCommand('clear')
    const result = await processUserInput({
      input: '/clear',
      mode: 'prompt',
      setToolJSX: () => {},
      context: createTestContext([command]),
    })

    expect(result.shouldQuery).toBe(false)
    expect(result.resultText).toBe('clear ok')
    expect(result.messages).toHaveLength(3)
  })

  test('dispatches local-jsx commands through processUserInput when allowed', async () => {
    const command = makeLocalJsxCommand('reset')
    const result = await processUserInput({
      input: '/reset --force',
      mode: 'prompt',
      setToolJSX: () => {},
      context: createTestContext([command]),
      skipSlashCommands: true,
      bridgeOrigin: true,
    })

    expect(result.shouldQuery).toBe(false)
    expect(result.messages).toHaveLength(2)
    expect(JSON.stringify(result.messages)).toContain('reset ok')
  })

  test('dispatches prompt commands through processPromptSlashCommand', async () => {
    const command = makePromptCommand('brief')
    const result = await processPromptSlashCommand(
      'brief',
      'summarize this',
      [command],
      createTestContext([command]),
    )

    expect(result.shouldQuery).toBe(true)
    expect(result.messages).toHaveLength(3)
    expect(JSON.stringify(result.messages)).toContain('prompt:brief:summarize this')
  })
})

describe('remote bridge command smoke', () => {
  test('keeps only remote-safe commands in the remote filter', () => {
    const filtered = filterCommandsForRemoteMode([clear, reset, provider, setup])
    expect(filtered.map(command => command.name)).toEqual(['clear', 'reset'])
  })

  test('blocks provider and setup over remote control', async () => {
    for (const command of [provider, setup]) {
      const result = await processUserInput({
        input: `/${command.name}`,
        mode: 'prompt',
        setToolJSX: () => {},
        context: createTestContext([command]),
        skipSlashCommands: true,
        bridgeOrigin: true,
      })

      expect(result.shouldQuery).toBe(false)
      expect(result.resultText).toContain("isn't available over Remote Control")
    }
  })

  test('shows reset-specific guidance when force flag is missing', async () => {
    const result = await processUserInput({
      input: '/reset',
      mode: 'prompt',
      setToolJSX: () => {},
      context: createTestContext([clear, reset]),
      skipSlashCommands: true,
      bridgeOrigin: true,
    })

    expect(result.shouldQuery).toBe(false)
    expect(result.resultText).toContain('/reset requires the local UI')
    expect(result.resultText).toContain('/reset --force')
  })
})
