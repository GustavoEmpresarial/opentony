"""Shared provider response and SSE helpers."""

import json
from typing import Any, Iterator


def build_anthropic_response(
    *,
    message_id: str,
    text: str,
    model: str,
    input_tokens: int = 0,
    output_tokens: int = 0,
) -> dict:
    """Build the Anthropic-style message shape expected by OpenTony.

    Args:
        message_id: Response identifier.
        text: Assistant text content.
        model: Model identifier used for the request.
        input_tokens: Provider-reported input token count.
        output_tokens: Provider-reported output token count.

    Returns:
        A response dictionary in Anthropic message format.
    """
    return {
        "id": message_id,
        "type": "message",
        "role": "assistant",
        "content": [{"type": "text", "text": text}],
        "model": model,
        "stop_reason": "end_turn",
        "stop_sequence": None,
        "usage": {
            "input_tokens": input_tokens,
            "output_tokens": output_tokens,
        },
    }


def sse_event(event: str, payload: dict[str, Any] | None = None) -> str:
    """Format an SSE event line with an optional JSON payload."""
    if payload is None:
        return f"event: {event}\n"
    return f"data: {json.dumps(payload)}\n\n"


def stream_start_events(message_id: str, model: str) -> Iterator[str]:
    """Yield the common Anthropic-style SSE stream prelude."""
    yield sse_event("message_start")
    yield sse_event(
        "data",
        {
            "type": "message_start",
            "message": {
                "id": message_id,
                "type": "message",
                "role": "assistant",
                "content": [],
                "model": model,
                "stop_reason": None,
                "usage": {"input_tokens": 0, "output_tokens": 0},
            },
        },
    )
    yield sse_event("content_block_start")
    yield sse_event(
        "data",
        {
            "type": "content_block_start",
            "index": 0,
            "content_block": {"type": "text", "text": ""},
        },
    )


def stream_delta_events(delta_text: str) -> Iterator[str]:
    """Yield an Anthropic-style SSE text delta."""
    yield sse_event("content_block_delta")
    yield sse_event(
        "data",
        {
            "type": "content_block_delta",
            "index": 0,
            "delta": {"type": "text_delta", "text": delta_text},
        },
    )


def stream_stop_events(output_tokens: int = 0) -> Iterator[str]:
    """Yield the common Anthropic-style SSE stream ending."""
    yield sse_event("content_block_stop")
    yield sse_event("data", {"type": "content_block_stop", "index": 0})
    yield sse_event("message_delta")
    yield sse_event(
        "data",
        {
            "type": "message_delta",
            "delta": {"stop_reason": "end_turn", "stop_sequence": None},
            "usage": {"output_tokens": output_tokens},
        },
    )
    yield sse_event("message_stop")
    yield sse_event("data", {"type": "message_stop"})
