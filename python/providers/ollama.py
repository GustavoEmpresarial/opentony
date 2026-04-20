"""
ollama_provider.py
------------------
Adds native Ollama support to OpenTony.
Lets OpenTony route requests to any locally-running Ollama model
(llama3, mistral, codellama, phi3, qwen2, deepseek-coder, etc.)
without needing an API key.

Usage (.env):
    PREFERRED_PROVIDER=ollama
    OLLAMA_BASE_URL=http://localhost:11434
    BIG_MODEL=codellama:34b
    SMALL_MODEL=llama3:8b
"""

import logging
from typing import Any
from typing import AsyncIterator

import httpx

from config import OLLAMA_BASE_URL
from providers.base import BaseProvider
from providers.utils import (
    build_anthropic_response,
    stream_delta_events,
    stream_start_events,
    stream_stop_events,
)

logger = logging.getLogger(__name__)


class OllamaProvider(BaseProvider):
    """Ollama provider adapter."""

    def __init__(self, base_url: str = OLLAMA_BASE_URL) -> None:
        """Initialize an Ollama provider.

        Args:
            base_url: Base URL for the Ollama API.
        """
        self.base_url = base_url

    async def is_running(self) -> bool:
        """Return whether Ollama is reachable."""
        try:
            async with httpx.AsyncClient(timeout=3.0) as client:
                resp = await client.get(f"{self.base_url}/api/tags")
                return resp.status_code == 200
        except Exception:
            return False

    async def list_models(self) -> list[str]:
        """Return model names reported by Ollama."""
        try:
            async with httpx.AsyncClient(timeout=5.0) as client:
                resp = await client.get(f"{self.base_url}/api/tags")
                resp.raise_for_status()
                data = resp.json()
                return [m["name"] for m in data.get("models", [])]
        except (httpx.HTTPError, ValueError, KeyError, Exception) as exc:
            logger.warning(f"Could not list Ollama models: {exc}")
            return []

    async def chat(
        self,
        messages: list[dict],
        model: str,
        **kwargs: Any,
    ) -> dict:
        """Send a non-streaming Ollama chat request."""
        return await ollama_chat(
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
        """Send a streaming Ollama chat request."""
        async for event in ollama_chat_stream(
            model=model,
            messages=messages,
            base_url=self.base_url,
            **kwargs,
        ):
            yield event


async def check_ollama_running() -> bool:
    """Return whether Ollama is reachable."""
    return await OllamaProvider().is_running()


async def list_ollama_models() -> list[str]:
    """Return model names reported by Ollama."""
    return await OllamaProvider().list_models()


def normalize_ollama_model(model_name: str) -> str:
    """Strip the optional Ollama provider prefix from a model name."""
    if model_name.startswith("ollama/"):
        return model_name[len("ollama/"):]
    return model_name


def _extract_ollama_image_data(block: dict) -> str | None:
    """Extract base64 image data from an Anthropic-style image block."""
    source = block.get("source")
    if not isinstance(source, dict):
        return None
    if source.get("type") != "base64":
        return None
    data = source.get("data")
    if isinstance(data, str) and data:
        return data
    return None


def anthropic_to_ollama_messages(messages: list[dict]) -> list[dict]:
    """Convert Anthropic-style messages to Ollama chat messages."""
    ollama_messages = []
    for msg in messages:
        role = msg.get("role", "user")
        content = msg.get("content", "")
        if isinstance(content, str):
            ollama_messages.append({"role": role, "content": content})
        elif isinstance(content, list):
            text_parts = []
            image_parts = []
            for block in content:
                if isinstance(block, dict):
                    if block.get("type") == "text":
                        text_parts.append(block.get("text", ""))
                    elif block.get("type") == "image":
                        image_data = _extract_ollama_image_data(block)
                        if image_data:
                            image_parts.append(image_data)
                        else:
                            text_parts.append("[image]")
                elif isinstance(block, str):
                    text_parts.append(block)
            ollama_message = {"role": role, "content": "\n".join(text_parts)}
            if image_parts:
                ollama_message["images"] = image_parts
            ollama_messages.append(ollama_message)
    return ollama_messages


async def ollama_chat(
    model: str,
    messages: list[dict],
    system: str | None = None,
    max_tokens: int = 4096,
    temperature: float = 1.0,
    base_url: str = OLLAMA_BASE_URL,
) -> dict:
    """Send a non-streaming Ollama chat request."""
    model = normalize_ollama_model(model)
    ollama_messages = anthropic_to_ollama_messages(messages)
    if system:
        ollama_messages.insert(0, {"role": "system", "content": system})
    payload = {
        "model": model,
        "messages": ollama_messages,
        "stream": False,
        "options": {"num_predict": max_tokens, "temperature": temperature},
    }
    async with httpx.AsyncClient(timeout=120.0) as client:
        resp = await client.post(f"{base_url}/api/chat", json=payload)
        resp.raise_for_status()
        data = resp.json()
    assistant_text = data.get("message", {}).get("content", "")
    return build_anthropic_response(
        message_id=f"msg_ollama_{data.get('created_at', 'unknown')}",
        text=assistant_text,
        model=model,
        input_tokens=data.get("prompt_eval_count", 0),
        output_tokens=data.get("eval_count", 0),
    )


async def ollama_chat_stream(
    model: str,
    messages: list[dict],
    system: str | None = None,
    max_tokens: int = 4096,
    temperature: float = 1.0,
    base_url: str = OLLAMA_BASE_URL,
) -> AsyncIterator[str]:
    """Send a streaming Ollama chat request."""
    # TODO(opentony): Public integration point — verify before removing.
    import json
    model = normalize_ollama_model(model)
    ollama_messages = anthropic_to_ollama_messages(messages)
    if system:
        ollama_messages.insert(0, {"role": "system", "content": system})
    payload = {
        "model": model,
        "messages": ollama_messages,
        "stream": True,
        "options": {"num_predict": max_tokens, "temperature": temperature},
    }
    for event in stream_start_events("msg_ollama_stream", model):
        yield event
    async with httpx.AsyncClient(timeout=120.0) as client:
        async with client.stream("POST", f"{base_url}/api/chat", json=payload) as resp:
            resp.raise_for_status()
            async for line in resp.aiter_lines():
                if not line:
                    continue
                try:
                    chunk = json.loads(line)
                    delta_text = chunk.get("message", {}).get("content", "")
                    if delta_text:
                        for event in stream_delta_events(delta_text):
                            yield event
                    if chunk.get("done"):
                        for event in stream_stop_events(chunk.get("eval_count", 0)):
                            yield event
                        break
                except json.JSONDecodeError:
                    continue
