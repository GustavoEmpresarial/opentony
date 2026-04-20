import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'bun:test'
import { runLearningPipeline } from './LearningPipeline.js'

const ORIGINAL_ENV = { ...process.env }
const ORIGINAL_CWD = process.cwd()
const tempDirs: string[] = []

afterEach(() => {
  process.env = { ...ORIGINAL_ENV }
  process.chdir(ORIGINAL_CWD)
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true })
  }
})

describe('LearningPipeline', () => {
  test('writes project and global learning records', () => {
    const projectDir = mkdtempSync(join(tmpdir(), 'opentony-learning-project-'))
    const memoryBaseDir = mkdtempSync(join(tmpdir(), 'opentony-learning-global-'))
    tempDirs.push(projectDir, memoryBaseDir)
    process.chdir(projectDir)
    process.env.CLAUDE_CODE_REMOTE_MEMORY_DIR = memoryBaseDir

    runLearningPipeline({
      querySource: 'repl_main_thread',
      messages: [
        {
          type: 'user',
          message: { content: 'Build failover from ollama1 to cloud' },
        },
        {
          type: 'assistant',
          message: {
            content: [{ type: 'text', text: 'Implemented routing failover chain.' }],
          },
        },
      ] as any,
      toolUseContext: {
        options: { mainLoopModel: 'qwen2.5-coder' },
      } as any,
    })

    const projectLog = readFileSync(
      join(projectDir, '.opentony', 'learning', 'project-learning.md'),
      'utf8',
    )
    const globalLog = readFileSync(
      join(memoryBaseDir, 'global-learning', 'GLOBAL_LEARNING.md'),
      'utf8',
    )
    expect(projectLog).toContain('qwen2.5-coder')
    expect(globalLog).toContain('routing failover chain')
  })
})
