import { appendFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { ToolUseContext } from '../../Tool.js'
import type { Message } from '../../types/message.js'
import { getMemoryBaseDir } from '../../memdir/paths.js'
import { logEvent } from '../analytics/index.js'
import type { QuerySource } from '../../constants/querySource.js'

const PROJECT_LEARNING_FILE = () =>
  join(process.cwd(), '.opentony', 'learning', 'project-learning.md')
const GLOBAL_LEARNING_DIR = () => join(getMemoryBaseDir(), 'global-learning')
const GLOBAL_LEARNING_FILE = () =>
  join(GLOBAL_LEARNING_DIR(), 'GLOBAL_LEARNING.md')

function ensureDir(path: string): void {
  mkdirSync(dirname(path), { recursive: true })
}

function asLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function extractLastUserText(messages: ReadonlyArray<Message>): string | null {
  const msg = [...messages]
    .reverse()
    .find(m => m.type === 'user' && typeof m.message.content === 'string')
  return msg ? asLine(msg.message.content).slice(0, 280) : null
}

function extractLastAssistantText(messages: ReadonlyArray<Message>): string | null {
  const msg = [...messages]
    .reverse()
    .find(m => m.type === 'assistant' && Array.isArray(m.message.content))
  if (!msg || !Array.isArray(msg.message.content)) return null
  const text = msg.message.content
    .filter(block => block.type === 'text')
    .map(block => block.text)
    .join(' ')
  return text ? asLine(text).slice(0, 320) : null
}

function buildLearningRecord(input: {
  querySource: QuerySource
  messages: ReadonlyArray<Message>
  toolUseContext: ToolUseContext
}): string | null {
  const userIntent = extractLastUserText(input.messages)
  const assistantOutcome = extractLastAssistantText(input.messages)
  if (!userIntent && !assistantOutcome) {
    return null
  }
  const provider = input.toolUseContext.options.providerOverride?.baseURL
    ? `provider=${input.toolUseContext.options.providerOverride.baseURL}`
    : 'provider=default'
  const model = input.toolUseContext.options.mainLoopModel
  return [
    `- ${new Date().toISOString()} [${input.querySource}]`,
    `model=${model}`,
    provider,
    userIntent ? `intent="${userIntent}"` : 'intent="(none)"',
    assistantOutcome
      ? `outcome="${assistantOutcome}"`
      : 'outcome="(no final text)"',
  ].join(' | ')
}

function appendRecord(path: string, record: string): void {
  ensureDir(path)
  appendFileSync(path, `${record}\n`, 'utf8')
}

export function getGlobalLearningMemoryDir(): string {
  return GLOBAL_LEARNING_DIR()
}

export function isLearningPipelineEnabled(): boolean {
  return process.env.OPENTONY_LEARNING_PIPELINE !== '0'
}

export function runLearningPipeline(input: {
  querySource: QuerySource
  messages: ReadonlyArray<Message>
  toolUseContext: ToolUseContext
}): void {
  if (!isLearningPipelineEnabled()) {
    return
  }
  const record = buildLearningRecord(input)
  if (!record) {
    return
  }
  const projectPath = PROJECT_LEARNING_FILE()
  const globalPath = GLOBAL_LEARNING_FILE()
  appendRecord(projectPath, record)
  appendRecord(globalPath, record)
  logEvent('opentony_learning_recorded', {
    query_source: input.querySource,
    model: input.toolUseContext.options.mainLoopModel,
    project_file_exists: existsSync(projectPath),
    global_file_exists: existsSync(globalPath),
  })
}
