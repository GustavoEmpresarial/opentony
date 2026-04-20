"""Configuration helpers for OpenTony Python provider utilities."""

import os
import warnings


def _get(new_key: str, old_key: str | None = None, default: str | None = None) -> str | None:
    """Read a canonical env var with an optional deprecated fallback.

    Args:
        new_key: Preferred OpenTony environment variable name.
        old_key: Deprecated environment variable name, if one exists.
        default: Value to return when neither variable is set.

    Returns:
        The configured value or the provided default.
    """
    value = os.getenv(new_key)
    if value:
        return value
    if old_key:
        legacy_value = os.getenv(old_key)
        if legacy_value:
            warnings.warn(
                f"{old_key} is deprecated, use {new_key}",
                DeprecationWarning,
                stacklevel=2,
            )
            return legacy_value
    return default


def get_env(new_key: str, old_key: str | None = None, default: str | None = None) -> str | None:
    """Read an environment variable through the OpenTony compatibility layer.

    Args:
        new_key: Preferred environment variable name.
        old_key: Deprecated fallback variable name.
        default: Fallback value when no environment variable is present.

    Returns:
        The resolved environment value.
    """
    return _get(new_key, old_key, default)


OLLAMA_BASE_URL = _get(
    "TONY_OLLAMA_BASE_URL",
    "OLLAMA_BASE_URL",
    "http://localhost:11434",
)
ATOMIC_CHAT_BASE_URL = _get(
    "TONY_ATOMIC_CHAT_BASE_URL",
    "ATOMIC_CHAT_BASE_URL",
    "http://127.0.0.1:1337",
)
ROUTER_STRATEGY = _get("TONY_ROUTER_STRATEGY", "ROUTER_STRATEGY", "balanced")
ROUTER_FALLBACK = _get("TONY_ROUTER_FALLBACK", "ROUTER_FALLBACK", "true")
BIG_MODEL = _get("TONY_BIG_MODEL", "BIG_MODEL", "gpt-4.1")
SMALL_MODEL = _get("TONY_SMALL_MODEL", "SMALL_MODEL", "gpt-4.1-mini")
