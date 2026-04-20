export type SDKHookCallbackMatcher = {
  matcher?: string
  hookCallbackIds?: string[]
  timeout?: number
}

export type SDKControlRequestInner = {
  subtype: string
  [key: string]: any
}

export type SDKControlRequest = {
  type: 'control_request'
  request_id: string
  request: SDKControlRequestInner
  session_id?: string
}

export type SDKControlSuccessResponse = {
  subtype: string
  request_id: string
  response?: Record<string, any>
}

export type SDKControlErrorResponse = {
  subtype: string
  request_id: string
  error?: string
  pending_permission_requests?: SDKControlRequest[]
  [key: string]: any
}

export type SDKControlResponse = {
  type: 'control_response'
  response: SDKControlSuccessResponse | SDKControlErrorResponse
}

export type SDKControlCancelRequest = {
  type: 'control_cancel_request'
  request_id: string
}

export type SDKKeepAliveMessage = {
  type: 'keep_alive'
}

export type SDKUpdateEnvironmentVariablesMessage = {
  type: 'update_environment_variables'
  variables: Record<string, string>
}

export type SDKControlInitializeRequest = SDKControlRequestInner
export type SDKControlInitializeResponse = Record<string, any>
export type SDKControlInterruptRequest = SDKControlRequestInner
export type SDKControlPermissionRequest = SDKControlRequestInner
export type SDKControlSetPermissionModeRequest = SDKControlRequestInner
export type SDKControlSetModelRequest = SDKControlRequestInner
export type SDKControlSetMaxThinkingTokensRequest = SDKControlRequestInner
export type SDKControlMcpStatusRequest = SDKControlRequestInner
export type SDKControlMcpStatusResponse = Record<string, any>
export type SDKControlGetContextUsageRequest = SDKControlRequestInner
export type SDKControlGetContextUsageResponse = Record<string, any>
export type SDKControlRewindFilesRequest = SDKControlRequestInner
export type SDKControlRewindFilesResponse = Record<string, any>
export type SDKControlCancelAsyncMessageRequest = SDKControlRequestInner
export type SDKControlCancelAsyncMessageResponse = Record<string, any>
export type SDKControlSeedReadStateRequest = SDKControlRequestInner
export type SDKHookCallbackRequest = SDKControlRequestInner
export type SDKControlMcpMessageRequest = SDKControlRequestInner
export type SDKControlMcpSetServersRequest = SDKControlRequestInner
export type SDKControlMcpSetServersResponse = Record<string, any>
export type SDKControlReloadPluginsRequest = SDKControlRequestInner
export type SDKControlReloadPluginsResponse = Record<string, any>
export type SDKControlMcpReconnectRequest = SDKControlRequestInner
export type SDKControlMcpToggleRequest = SDKControlRequestInner
export type SDKControlStopTaskRequest = SDKControlRequestInner
export type SDKControlApplyFlagSettingsRequest = SDKControlRequestInner
export type SDKControlGetSettingsRequest = SDKControlRequestInner
export type SDKControlGetSettingsResponse = Record<string, any>
export type SDKControlElicitationRequest = SDKControlRequestInner
export type SDKControlElicitationResponse = Record<string, any>

export type SDKAssistantMessage = {
  type: 'assistant'
  message: any
  parent_tool_use_id: string | null
  uuid?: string
  session_id?: string
  error?: string
}

export type SDKCompactBoundaryMessage = {
  type: 'system'
  subtype: 'compact_boundary'
  compact_metadata: Record<string, any>
  uuid?: string
  session_id?: string
}

export type SDKPartialAssistantMessage = {
  type: 'stream_event'
  event: any
  uuid?: string
  session_id?: string
}

export type SDKStatus = string | null
export type SDKUserMessageReplay = {
  type: 'user'
  message: any
  uuid?: string
  session_id?: string
  isReplay?: true
}

export type StdoutMessage = {
  type: string
  [key: string]: any
}

export type StdinMessage = {
  type: string
  [key: string]: any
}
