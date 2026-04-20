import type { Command } from '../commands.js'
import type { SDKStatus } from '../entrypoints/agentSdkTypes.js'
import { loadMemoryPrompt } from '../memdir/memdir.js'
import { hasAutoMemPathOverride } from '../memdir/paths.js'
import type { MCPServerConnection } from '../services/mcp/types.js'
import type { AppState } from '../state/AppState.js'
import type { Tools } from '../Tool.js'
import type { AgentDefinition } from '../tools/AgentTool/loadAgentsDir.js'
import type { AttributionState } from './commitAttribution.js'
import { getGlobalConfig } from './config.js'
import type { FileHistoryState } from './fileHistory.js'
import type { FileStateCache } from './fileStateCache.js'
import {
  getMainLoopModel,
  parseUserSpecifiedModel,
} from './model/model.js'
import type { ProcessUserInputContext } from './processUserInput/processUserInput.js'
import { fetchSystemPromptParts } from './queryContext.js'
import {
  getScratchpadDir,
  isScratchpadEnabled,
} from './permissions/filesystem.js'
import { asSystemPrompt, type SystemPrompt } from './systemPromptType.js'
import { resolveThemeSetting } from './systemTheme.js'
import {
  shouldEnableThinkingByDefault,
  type ThinkingConfig,
} from './thinking.js'

export function buildInitialThinkingConfig(
  thinkingConfig?: ThinkingConfig,
): ThinkingConfig {
  return thinkingConfig
    ? thinkingConfig
    : shouldEnableThinkingByDefault() !== false
      ? { type: 'adaptive' }
      : { type: 'disabled' }
}

export async function buildQueryEngineSystemPromptState({
  tools,
  mcpClients,
  getAppState,
  userSpecifiedModel,
  thinkingConfig,
  customSystemPrompt,
  appendSystemPrompt,
  getCoordinatorUserContext,
}: {
  tools: Tools
  mcpClients: MCPServerConnection[]
  getAppState: () => AppState
  userSpecifiedModel?: string
  thinkingConfig?: ThinkingConfig
  customSystemPrompt?: string
  appendSystemPrompt?: string
  getCoordinatorUserContext: (
    mcpClients: ReadonlyArray<{ name: string }>,
    scratchpadDir?: string,
  ) => { [k: string]: string }
}): Promise<{
  initialMainLoopModel: string
  initialThinkingConfig: ThinkingConfig
  systemPrompt: SystemPrompt
  systemContext: { [k: string]: string }
  userContext: { [k: string]: string }
}> {
  const initialAppState = getAppState()
  const initialMainLoopModel = userSpecifiedModel
    ? parseUserSpecifiedModel(userSpecifiedModel)
    : getMainLoopModel()
  const initialThinkingConfig = buildInitialThinkingConfig(thinkingConfig)
  const customPrompt =
    typeof customSystemPrompt === 'string' ? customSystemPrompt : undefined
  const {
    defaultSystemPrompt,
    userContext: baseUserContext,
    systemContext,
  } = await fetchSystemPromptParts({
    tools,
    mainLoopModel: initialMainLoopModel,
    additionalWorkingDirectories: Array.from(
      initialAppState.toolPermissionContext.additionalWorkingDirectories.keys(),
    ),
    mcpClients,
    customSystemPrompt: customPrompt,
  })

  const userContext = {
    ...baseUserContext,
    ...getCoordinatorUserContext(
      mcpClients,
      isScratchpadEnabled() ? getScratchpadDir() : undefined,
    ),
  }

  const memoryMechanicsPrompt =
    customPrompt !== undefined && hasAutoMemPathOverride()
      ? await loadMemoryPrompt()
      : null

  return {
    initialMainLoopModel,
    initialThinkingConfig,
    systemPrompt: asSystemPrompt([
      ...(customPrompt !== undefined ? [customPrompt] : defaultSystemPrompt),
      ...(memoryMechanicsPrompt ? [memoryMechanicsPrompt] : []),
      ...(appendSystemPrompt ? [appendSystemPrompt] : []),
    ]),
    systemContext,
    userContext,
  }
}

export function createQueryEngineStateUpdaters(
  setAppState: (f: (prev: AppState) => AppState) => void,
): Pick<
  ProcessUserInputContext,
  'updateFileHistoryState' | 'updateAttributionState'
> {
  return {
    updateFileHistoryState: (
      updater: (prev: FileHistoryState) => FileHistoryState,
    ) => {
      setAppState(prev => {
        const updated = updater(prev.fileHistory)
        if (updated === prev.fileHistory) return prev
        return { ...prev, fileHistory: updated }
      })
    },
    updateAttributionState: (
      updater: (prev: AttributionState) => AttributionState,
    ) => {
      setAppState(prev => {
        const updated = updater(prev.attribution)
        if (updated === prev.attribution) return prev
        return { ...prev, attribution: updated }
      })
    },
  }
}

export function createQueryEngineProcessUserInputContext({
  messages,
  setMessages,
  commands,
  tools,
  verbose,
  mainLoopModel,
  thinkingConfig,
  mcpClients,
  customSystemPrompt,
  appendSystemPrompt,
  agents,
  maxBudgetUsd,
  getAppState,
  setAppState,
  abortController,
  readFileState,
  loadedNestedMemoryPaths,
  discoveredSkillNames,
  handleElicitation,
  updateFileHistoryState,
  updateAttributionState,
  setSDKStatus,
}: {
  messages: ProcessUserInputContext['messages']
  setMessages: ProcessUserInputContext['setMessages']
  commands: Command[]
  tools: Tools
  verbose: boolean
  mainLoopModel: string
  thinkingConfig: ThinkingConfig
  mcpClients: MCPServerConnection[]
  customSystemPrompt?: string
  appendSystemPrompt?: string
  agents: AgentDefinition[]
  maxBudgetUsd?: number
  getAppState: () => AppState
  setAppState: (f: (prev: AppState) => AppState) => void
  abortController: AbortController
  readFileState: FileStateCache
  loadedNestedMemoryPaths: Set<string>
  discoveredSkillNames: Set<string>
  handleElicitation?: ProcessUserInputContext['handleElicitation']
  updateFileHistoryState: ProcessUserInputContext['updateFileHistoryState']
  updateAttributionState: ProcessUserInputContext['updateAttributionState']
  setSDKStatus?: (status: SDKStatus) => void
}): ProcessUserInputContext {
  return {
    messages,
    setMessages,
    onChangeAPIKey: () => {},
    handleElicitation,
    options: {
      commands,
      debug: false,
      tools,
      verbose,
      mainLoopModel,
      thinkingConfig,
      mcpClients,
      mcpResources: {},
      ideInstallationStatus: null,
      isNonInteractiveSession: true,
      customSystemPrompt,
      appendSystemPrompt,
      agentDefinitions: { activeAgents: agents, allAgents: [] },
      theme: resolveThemeSetting(getGlobalConfig().theme),
      maxBudgetUsd,
    },
    getAppState,
    setAppState,
    abortController,
    readFileState,
    nestedMemoryAttachmentTriggers: new Set<string>(),
    loadedNestedMemoryPaths,
    dynamicSkillDirTriggers: new Set<string>(),
    discoveredSkillNames,
    setInProgressToolUseIDs: () => {},
    setResponseLength: () => {},
    updateFileHistoryState,
    updateAttributionState,
    setSDKStatus,
  }
}
