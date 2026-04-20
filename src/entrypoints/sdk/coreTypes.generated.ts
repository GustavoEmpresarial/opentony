import type { z } from 'zod/v4'
import type {
  AccountInfoSchema,
  AgentDefinitionSchema,
  AgentInfoSchema,
  ApiKeySourceSchema,
  ConfigScopeSchema,
  FastModeStateSchema,
  HookEventSchema,
  HookInputSchema,
  HookJSONOutputSchema,
  McpServerConfigForProcessTransportSchema,
  McpServerStatusSchema,
  ModelInfoSchema,
  ModelUsageSchema,
  OutputFormatSchema,
  PermissionModeSchema,
  PermissionResultSchema,
  PermissionUpdateSchema,
  PromptRequestSchema,
  PromptResponseSchema,
  RewindFilesResultSchema,
  SDKAPIRetryMessageSchema,
  SDKAssistantMessageErrorSchema,
  SDKAssistantMessageSchema,
  SDKAuthStatusMessageSchema,
  SDKCompactBoundaryMessageSchema,
  SDKElicitationCompleteMessageSchema,
  SDKFilesPersistedEventSchema,
  SDKHookProgressMessageSchema,
  SDKHookResponseMessageSchema,
  SDKHookStartedMessageSchema,
  SDKLocalCommandOutputMessageSchema,
  SDKMessageSchema,
  SDKPartialAssistantMessageSchema,
  SDKPermissionDenialSchema,
  SDKPostTurnSummaryMessageSchema,
  SDKPromptSuggestionMessageSchema,
  SDKRateLimitEventSchema,
  SDKRateLimitInfoSchema,
  SDKResultErrorSchema,
  SDKResultMessageSchema,
  SDKResultSuccessSchema,
  SDKSessionInfoSchema,
  SDKSessionStateChangedMessageSchema,
  SDKStatusMessageSchema,
  SDKStatusSchema,
  SDKStreamlinedTextMessageSchema,
  SDKStreamlinedToolUseSummaryMessageSchema,
  SDKSystemMessageSchema,
  SDKTaskNotificationMessageSchema,
  SDKTaskProgressMessageSchema,
  SDKTaskStartedMessageSchema,
  SDKToolProgressMessageSchema,
  SDKToolUseSummaryMessageSchema,
  SDKUserMessageReplaySchema,
  SDKUserMessageSchema,
  SettingSourceSchema,
  SdkBetaSchema,
  SdkPluginConfigSchema,
  SlashCommandSchema,
  ThinkingConfigSchema,
} from './coreSchemas.js'

export type ModelUsage = z.infer<ReturnType<typeof ModelUsageSchema>>
export type OutputFormat = z.infer<ReturnType<typeof OutputFormatSchema>>
export type ApiKeySource = z.infer<ReturnType<typeof ApiKeySourceSchema>>
export type ConfigScope = z.infer<ReturnType<typeof ConfigScopeSchema>>
export type SdkBeta = z.infer<ReturnType<typeof SdkBetaSchema>>
export type ThinkingConfig = z.infer<ReturnType<typeof ThinkingConfigSchema>>
export type McpServerConfigForProcessTransport = z.infer<
  ReturnType<typeof McpServerConfigForProcessTransportSchema>
>
export type McpServerStatus = z.infer<ReturnType<typeof McpServerStatusSchema>>
export type PermissionUpdate = z.infer<ReturnType<typeof PermissionUpdateSchema>>
export type PermissionResult = z.infer<ReturnType<typeof PermissionResultSchema>>
export type PermissionMode = z.infer<ReturnType<typeof PermissionModeSchema>>
export type HookEvent = z.infer<ReturnType<typeof HookEventSchema>>
export type HookInput = z.infer<ReturnType<typeof HookInputSchema>>
export type HookJSONOutput = z.infer<ReturnType<typeof HookJSONOutputSchema>>
export type PromptRequest = z.infer<ReturnType<typeof PromptRequestSchema>>
export type PromptResponse = z.infer<ReturnType<typeof PromptResponseSchema>>
export type SlashCommand = z.infer<ReturnType<typeof SlashCommandSchema>>
export type AgentInfo = z.infer<ReturnType<typeof AgentInfoSchema>>
export type ModelInfo = z.infer<ReturnType<typeof ModelInfoSchema>>
export type AccountInfo = z.infer<ReturnType<typeof AccountInfoSchema>>
export type AgentDefinition = z.infer<ReturnType<typeof AgentDefinitionSchema>>
export type SettingSource = z.infer<ReturnType<typeof SettingSourceSchema>>
export type SdkPluginConfig = z.infer<ReturnType<typeof SdkPluginConfigSchema>>
export type RewindFilesResult = z.infer<ReturnType<typeof RewindFilesResultSchema>>
export type SDKAssistantMessageError = z.infer<
  ReturnType<typeof SDKAssistantMessageErrorSchema>
>
export type SDKStatus = z.infer<ReturnType<typeof SDKStatusSchema>>
export type SDKUserMessage = z.infer<ReturnType<typeof SDKUserMessageSchema>>
export type SDKUserMessageReplay = z.infer<
  ReturnType<typeof SDKUserMessageReplaySchema>
>
export type SDKRateLimitInfo = z.infer<ReturnType<typeof SDKRateLimitInfoSchema>>
export type SDKAssistantMessage = z.infer<
  ReturnType<typeof SDKAssistantMessageSchema>
>
export type SDKRateLimitEvent = z.infer<
  ReturnType<typeof SDKRateLimitEventSchema>
>
export type SDKStreamlinedTextMessage = z.infer<
  ReturnType<typeof SDKStreamlinedTextMessageSchema>
>
export type SDKStreamlinedToolUseSummaryMessage = z.infer<
  ReturnType<typeof SDKStreamlinedToolUseSummaryMessageSchema>
>
export type SDKPermissionDenial = z.infer<
  ReturnType<typeof SDKPermissionDenialSchema>
>
export type SDKResultSuccess = z.infer<ReturnType<typeof SDKResultSuccessSchema>>
export type SDKResultError = z.infer<ReturnType<typeof SDKResultErrorSchema>>
export type SDKResultMessage = z.infer<ReturnType<typeof SDKResultMessageSchema>>
export type SDKSystemMessage = z.infer<ReturnType<typeof SDKSystemMessageSchema>>
export type SDKPartialAssistantMessage = z.infer<
  ReturnType<typeof SDKPartialAssistantMessageSchema>
>
export type SDKCompactBoundaryMessage = z.infer<
  ReturnType<typeof SDKCompactBoundaryMessageSchema>
>
export type SDKStatusMessage = z.infer<ReturnType<typeof SDKStatusMessageSchema>>
export type SDKPostTurnSummaryMessage = z.infer<
  ReturnType<typeof SDKPostTurnSummaryMessageSchema>
>
export type SDKAPIRetryMessage = z.infer<
  ReturnType<typeof SDKAPIRetryMessageSchema>
>
export type SDKLocalCommandOutputMessage = z.infer<
  ReturnType<typeof SDKLocalCommandOutputMessageSchema>
>
export type SDKHookStartedMessage = z.infer<
  ReturnType<typeof SDKHookStartedMessageSchema>
>
export type SDKHookProgressMessage = z.infer<
  ReturnType<typeof SDKHookProgressMessageSchema>
>
export type SDKHookResponseMessage = z.infer<
  ReturnType<typeof SDKHookResponseMessageSchema>
>
export type SDKToolProgressMessage = z.infer<
  ReturnType<typeof SDKToolProgressMessageSchema>
>
export type SDKAuthStatusMessage = z.infer<
  ReturnType<typeof SDKAuthStatusMessageSchema>
>
export type SDKFilesPersistedEvent = z.infer<
  ReturnType<typeof SDKFilesPersistedEventSchema>
>
export type SDKTaskNotificationMessage = z.infer<
  ReturnType<typeof SDKTaskNotificationMessageSchema>
>
export type SDKTaskStartedMessage = z.infer<
  ReturnType<typeof SDKTaskStartedMessageSchema>
>
export type SDKSessionStateChangedMessage = z.infer<
  ReturnType<typeof SDKSessionStateChangedMessageSchema>
>
export type SDKTaskProgressMessage = z.infer<
  ReturnType<typeof SDKTaskProgressMessageSchema>
>
export type SDKToolUseSummaryMessage = z.infer<
  ReturnType<typeof SDKToolUseSummaryMessageSchema>
>
export type SDKElicitationCompleteMessage = z.infer<
  ReturnType<typeof SDKElicitationCompleteMessageSchema>
>
export type SDKPromptSuggestionMessage = z.infer<
  ReturnType<typeof SDKPromptSuggestionMessageSchema>
>
export type SDKSessionInfo = z.infer<ReturnType<typeof SDKSessionInfoSchema>>
export type SDKMessage = z.infer<ReturnType<typeof SDKMessageSchema>>
