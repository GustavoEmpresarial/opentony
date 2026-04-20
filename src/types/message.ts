export type MessageOrigin = 'local' | 'remote' | 'sdk' | 'system' | string
export type SystemMessageLevel =
  | 'info'
  | 'warning'
  | 'error'
  | 'success'
  | string
export type PartialCompactDirection = 'prefix' | 'suffix' | 'full' | string

export type RequestStartEvent = {
  type: 'request_start'
  requestId?: string
  timestamp?: string
  [key: string]: unknown
}

export type StopHookInfo = {
  stopReason?: string
  [key: string]: unknown
}

export type CompactMetadata = {
  trigger?: 'manual' | 'auto' | string
  preTokens?: number
  preservedSegment?: {
    headUuid?: string
    anchorUuid?: string
    tailUuid?: string
  }
  [key: string]: unknown
}

export type StreamEvent = {
  type: 'stream_event'
  event: any
  [key: string]: unknown
}

export type StreamRequestStartEvent = {
  type: 'stream_request_start'
  request?: Record<string, unknown>
  [key: string]: unknown
}

export type AssistantMessage = {
  type: 'assistant'
  uuid?: string
  timestamp?: string
  message: {
    id?: string
    role?: string
    model?: string
    usage?: any
    content?: any
    stop_reason?: string | null
    [key: string]: unknown
  }
  requestId?: string
  error?: string
  origin?: MessageOrigin
  [key: string]: unknown
}

export type UserMessage = {
  type: 'user'
  uuid?: string
  timestamp?: string
  content?: string | unknown[]
  message: {
    role?: string
    model?: string
    usage?: any
    content?: any
    [key: string]: unknown
  }
  toolUseResult?: unknown
  parentToolUseID?: string | null
  origin?: MessageOrigin
  [key: string]: unknown
}

export type AttachmentMessage = {
  type: 'attachment'
  uuid?: string
  timestamp?: string
  attachment: {
    type?: string
    filePath?: string
    name?: string
    mimeType?: string
    content?: any
    memories?: any[]
    addedNames?: any[]
    removedNames?: any[]
    size?: number
    [key: string]: unknown
  }
  origin?: MessageOrigin
  [key: string]: unknown
}

export type ProgressMessage<T = unknown> = {
  type: 'progress' | 'tool_progress'
  uuid?: string
  timestamp?: string
  data: T
  toolUseID?: string
  toolName?: string
  parentToolUseID?: string | null
  [key: string]: unknown
}

export type ToolUseSummaryMessage = {
  type: 'tool_use_summary'
  uuid?: string
  timestamp?: string
  summary?: string
  precedingToolUseIds?: string[]
  [key: string]: unknown
}

export type TombstoneMessage = {
  type: 'tombstone'
  uuid?: string
  timestamp?: string
  [key: string]: unknown
}

export type CollapsedReadSearchGroup = {
  type: 'collapsed_read_search'
  uuid?: string
  timestamp?: string
  relevantMemories?: Array<{ content?: string; [key: string]: unknown }>
  [key: string]: unknown
}

export type SystemMessage = {
  type: 'system'
  subtype?: string
  uuid?: string
  timestamp?: string
  content?: string
  level?: SystemMessageLevel
  toolUseID?: string
  compactMetadata?: CompactMetadata
  [key: string]: unknown
}

export type SystemInformationalMessage = SystemMessage & {
  subtype: 'informational'
}

export type SystemLocalCommandMessage = SystemMessage & {
  subtype: 'local_command_output'
}

export type SystemCompactBoundaryMessage = SystemMessage & {
  subtype: 'compact_boundary'
  compactMetadata?: CompactMetadata
}

export type SystemMicrocompactBoundaryMessage = SystemMessage & {
  subtype: 'microcompact_boundary'
}

export type SystemTurnDurationMessage = SystemMessage & {
  subtype: 'turn_duration'
}

export type SystemStopHookSummaryMessage = SystemMessage & {
  subtype: 'stop_hook_summary'
}

export type SystemPermissionRetryMessage = SystemMessage & {
  subtype: 'permission_retry'
}

export type SystemMemorySavedMessage = SystemMessage & {
  subtype: 'memory_saved'
}

export type SystemScheduledTaskFireMessage = SystemMessage & {
  subtype: 'scheduled_task_fire'
}

export type SystemAPIErrorMessage = SystemMessage & {
  subtype: 'api_error'
}

export type SystemApiMetricsMessage = SystemMessage & {
  subtype: 'api_metrics'
}

export type SystemAwaySummaryMessage = SystemMessage & {
  subtype: 'away_summary'
}

export type SystemBridgeStatusMessage = SystemMessage & {
  subtype: 'bridge_status'
}

export type SystemAgentsKilledMessage = SystemMessage & {
  subtype: 'agents_killed'
}

export type SystemThinkingMessage = SystemMessage & {
  subtype: 'thinking'
}

export type SystemFileSnapshotMessage = SystemMessage & {
  subtype: 'file_snapshot'
}

export type HookResultMessage = SystemMessage & {
  subtype: 'hook_response' | 'hook_progress' | 'hook_started'
}

export type GroupedToolUseMessage = AssistantMessage & {
  toolUses?: unknown[]
}

export type CollapsibleMessage = Message & {
  collapsed?: boolean
}

export type NormalizedAssistantMessage = AssistantMessage
export type NormalizedUserMessage = UserMessage
export type NormalizedMessage = Message
export type RenderableMessage = Message

export type Message =
  | RequestStartEvent
  | AssistantMessage
  | UserMessage
  | AttachmentMessage
  | ProgressMessage
  | ToolUseSummaryMessage
  | TombstoneMessage
  | CollapsedReadSearchGroup
  | SystemMessage
  | StreamEvent
  | StreamRequestStartEvent
