"""
atomic_chat_provider.py
-----------------------
Adds native Atomic Chat support to OpenTony.
Lets OpenTony route requests to any locally-running model via
Atomic Chat (Apple Silicon only) at 127.0.0.1:1337.

Atomic Chat exposes an OpenAI-compatible API, so messages are forwarded
directly without translation.

Usage (.env):
    PREFERRED_PROVIDER=atomic-chat
    ATOMIC_CHAT_BASE_URL=http://127.0.0.1:1337
"""

import json
import logging
from typing import Any
from typing import AsyncIterator

import httpx

from config import ATOMIC_CHAT_BASE_URL
from providers.base import BaseProvider
from providers.utils import (
    build_anthropic_response,
    stream_delta_events,
    stream_start_events,
    stream_stop_events,
)

logger = logging.getLogger(__name__)


class AtomicChatProvider(BaseProvider):
    """Atomic Chat provider adapter."""

    def __init__(self, base_url: str = ATOMIC_CHAT_BASE_URL) -> None:
        """Initialize an Atomic Chat provider.

        Args:
            base_url: Base URL for the Atomic Chat API.
        """
        self.base_url = base_url

    def _api_url(self, path: str) -> str:
        """Build a v1 API URL for Atomic Chat."""
        return f"{self.base_url}/v1{path}"

    async def is_running(self) -> bool:
        """Return whether Atomic Chat is reachable."""
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                resp = await client.get(self._api_url("/models"))
                return resp.status_code == 200
        except Exception:
            return False

    async def list_models(self) -> list[str]:
        """Return model IDs reported by Atomic Chat."""
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(self._api_url("/models"))
                resp.raise_for_status()
                data = resp.json()
                return [m["id"] for m in data.get("data", [])]
        except (httpx.HTTPError, ValueError, KeyError, Exception) as exc:
            logger.warning(f"Could not list Atomic Chat models: {exc}")
            return []

    async def chat(
        self,
        messages: list[dict],
        model: str,
        **kwargs: Any,
    ) -> dict:
        """Send a non-streaming Atomic Chat request."""
        return await atomic_chat(
            model=model,
            messages=messages,
            base_url=self.base_url,
            **kwargs,
        )

    async def chat_stream(
        self,
        messages: list[dict],
        model: str,
        **kwargs: Any,
    ) -> AsyncIterator[str]:
        """Send a streaming Atomic Chat request."""
        async for event in atomic_chat_stream(
            model=model,
            messages=messages,
            base_url=self.base_url,
            **kwargs,
        ):
            yield event


def _api_url(path: str) -> str:
    """Build a v1 API URL using the module-level Atomic Chat base URL."""
    return f"{ATOMIC_CHAT_BASE_URL}/v1{path}"


async def check_atomic_chat_running() -> bool:
    """Return whether Atomic Chat is reachable."""
    return await AtomicChatProvider().is_running()


async def list_atomic_chat_models() -> list[str]:
    """Return model IDs reported by Atomic Chat."""
    return await AtomicChatProvider().list_models()


async def atomic_chat(
    model: str,
    messages: list[dict],
    system: str | None = None,
    max_tokens: int = 4096,
    temperature: float = 1.0,
    base_url: str = ATOMIC_CHAT_BASE_URL,
) -> dict:
    """Send a non-streaming Atomic Chat request."""
    chat_messages = list(messages)
    if system:
        chat_messages.insert(0, {"role": "system", "content": system})

    payload = {
        "model": model,
        "messages": chat_messages,
        "max_tokens": max_tokens,
        "temperature": temperature,
        "stream": False,
    }

    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(f"{base_url}/v1/chat/completions", json=payload)
        resp.raise_for_status()
        data = resp.json()

    choice = data.get("choices", [{}])[0]
    assistant_text = choice.get("message", {}).get("content", "")
    usage = data.get("usage", {})

    return build_anthropic_response(
        message_id=data.get("id", "msg_atomic_chat"),
        text=assistant_text,
        model=model,
        input_tokens=usage.get("prompt_tokens", 0),
        output_tokens=usage.get("completion_tokens", 0),
    )


async def atomic_chat_stream(
    model: str,
    messages: list[dict],
    system: str | None = None,
    max_tokens: int = 4096,
    temperature: float = 1.0,
    base_url: str = ATOMIC_CHAT_BASE_URL,
) -> AsyncIterator[str]:
    """Send a streaming Atomic Chat request."""
    # TODO(opentony): Public integration point — verify before removing.
    chat_messages = list(messages)
    if system:
        chat_messages.insert(0, {"role": "system", "content": system})

    payload = {
        "model": model,
        "messages": chat_messages,
        "max_tokens": max_tokens,
        "temperature": temperature,
        "stream": True,
    }

    for event in stream_start_events("msg_atomic_chat_stream", model):
        yield event

    async with httpx.AsyncClient(timeout=120.0) as client:
        async with client.stream("POST", f"{base_url}/v1/chat/completions", json=payload) as resp:
            resp.raise_for_status()
            async for line in resp.aiter_lines():
                if not line or not line.startswith("data: "):
                    continue
                raw = line[len("data: "):]
                if raw.strip() == "[DONE]":
                    break
                try:
                    chunk = json.loads(raw)
                    delta = chunk.get("choices", [{}])[0].get("delta", {})
                    delta_text = delta.get("content", "")
                    if delta_text:
                        for event in stream_delta_events(delta_text):
                            yield event

                    finish_reason = chunk.get("choices", [{}])[0].get("finish_reason")
                    if finish_reason:
                        usage = chunk.get("usage", {})
                        for event in stream_stop_events(usage.get("completion_tokens", 0)):
                            yield event
                        break
                except json.JSONDecodeError:
                    continue
