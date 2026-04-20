"""Backward-compatible shim for the Atomic Chat provider module."""

import warnings

import httpx

warnings.warn(
    "atomic_chat_provider is deprecated; use providers.atomic_chat instead",
    DeprecationWarning,
    stacklevel=2,
)

from providers.atomic_chat import (  # noqa: E402,F401
    ATOMIC_CHAT_BASE_URL,
    AtomicChatProvider,
    atomic_chat,
    atomic_chat_stream,
    check_atomic_chat_running,
    list_atomic_chat_models,
)
