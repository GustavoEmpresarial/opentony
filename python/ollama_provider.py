"""Backward-compatible shim for the Ollama provider module."""

import warnings

import httpx

warnings.warn(
    "ollama_provider is deprecated; use providers.ollama instead",
    DeprecationWarning,
    stacklevel=2,
)

from providers.ollama import (  # noqa: E402,F401
    OLLAMA_BASE_URL,
    OllamaProvider,
    anthropic_to_ollama_messages,
    check_ollama_running,
    list_ollama_models,
    normalize_ollama_model,
    ollama_chat,
    ollama_chat_stream,
)
