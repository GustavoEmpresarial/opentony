"""Base provider contract for OpenTony Python provider utilities."""

from abc import ABC, abstractmethod
from typing import Any, AsyncIterator


class BaseProvider(ABC):
    """Abstract base class for local provider adapters."""

    base_url: str

    @abstractmethod
    async def is_running(self) -> bool:
        """Return whether the provider endpoint is reachable."""

    @abstractmethod
    async def list_models(self) -> list[str]:
        """Return available model identifiers."""

    @abstractmethod
    async def chat(self, messages: list[dict], model: str, **kwargs: Any) -> dict:
        """Send a non-streaming chat request."""

    @abstractmethod
    async def chat_stream(
        self,
        messages: list[dict],
        model: str,
        **kwargs: Any,
    ) -> AsyncIterator[str]:
        """Send a streaming chat request."""
