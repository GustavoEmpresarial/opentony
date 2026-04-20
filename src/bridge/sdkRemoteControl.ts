import type { ContentBlockParam } from '@anthropic-ai/sdk/resources/messages.mjs'
import type { UUID } from 'crypto'
import { getRemoteSessionUrl } from '../constants/product.js'
import type { SDKMessage } from '../entrypoints/agentSdkTypes.js'
import type { SDKControlResponse } from '../entrypoints/sdk/controlTypes.js'
import { buildBridgeConnectUrl } from './bridgeStatusUtil.js'
import { extractInboundMessageFields } from './inboundMessages.js'
import type { BridgeState, ReplBridgeHandle } from './replBridge.js'

export function buildRemoteControlEnabledPayload(
  handle: Pick<
    ReplBridgeHandle,
    'bridgeSessionId' | 'environmentId' | 'sessionIngressUrl'
  >,
): {
  session_url: string
  connect_url: string
  environment_id: string
} {
  return {
    session_url: getRemoteSessionUrl(
      handle.bridgeSessionId,
      handle.sessionIngressUrl,
    ),
    connect_url: buildBridgeConnectUrl(
      handle.environmentId,
      handle.sessionIngressUrl,
    ),
    environment_id: handle.environmentId,
  }
}

export function createSdkRemoteControlCallbacks({
  enqueuePrompt,
  onPermissionResponse,
  onInterrupt,
  onSetModel,
  onSetMaxThinkingTokens,
  onStateChange,
}: {
  enqueuePrompt: (
    content: string | Array<ContentBlockParam>,
    uuid?: UUID,
  ) => void
  onPermissionResponse: (response: SDKControlResponse) => void
  onInterrupt: () => void
  onSetModel: (model: string | undefined) => void
  onSetMaxThinkingTokens: (maxTokens: number | null) => void
  onStateChange: (state: BridgeState, detail?: string) => void
}): {
  callbacks: {
    onInboundMessage(msg: SDKMessage): void
    onPermissionResponse(response: SDKControlResponse): void
    onInterrupt(): void
    onSetModel(model: string | undefined): void
    onSetMaxThinkingTokens(maxTokens: number | null): void
    onStateChange(state: BridgeState, detail?: string): void
  }
  getFailureDetail(): string | undefined
} {
  let bridgeFailureDetail: string | undefined

  return {
    callbacks: {
      onInboundMessage(msg) {
        const fields = extractInboundMessageFields(msg)
        if (!fields) return
        enqueuePrompt(fields.content, fields.uuid)
      },
      onPermissionResponse,
      onInterrupt,
      onSetModel,
      onSetMaxThinkingTokens,
      onStateChange(state, detail) {
        if (state === 'failed') {
          bridgeFailureDetail = detail
        }
        onStateChange(state, detail)
      },
    },
    getFailureDetail() {
      return bridgeFailureDetail
    },
  }
}
