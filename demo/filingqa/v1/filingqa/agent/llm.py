"""Thin wrapper around the Anthropic Messages API.

Keeps SDK details (client construction, error types, response parsing) out of
the orchestrator and gives tests one seam to replace with a fake object that
has the same ``create_message`` method.
"""
from __future__ import annotations

from typing import Any

import anthropic


class LLMError(RuntimeError):
    """The model call failed or returned something that cannot be used as an answer."""


class ClaudeClient:
    def __init__(self, api_key: str, model: str, max_tokens: int = 16000) -> None:
        if not api_key:
            raise LLMError("ANTHROPIC_API_KEY is not set")
        self.model = model
        self.max_tokens = max_tokens
        self._client = anthropic.Anthropic(api_key=api_key)

    def create_message(
        self,
        *,
        system: str,
        messages: list[dict[str, Any]],
        tools: list[dict[str, Any]] | None = None,
        allow_tools: bool = True,
    ) -> Any:
        """Sends one Messages API request and returns the response object.

        When ``allow_tools`` is False the tool definitions are still sent (the
        conversation may already contain tool calls) but ``tool_choice`` is
        "none", so the model has to answer in text.
        """
        request: dict[str, Any] = {
            "model": self.model,
            "max_tokens": self.max_tokens,
            "system": system,
            "messages": messages,
        }
        if tools:
            request["tools"] = tools
            request["tool_choice"] = {"type": "auto" if allow_tools else "none"}
        try:
            response = self._client.messages.create(**request)
        except anthropic.APIConnectionError as exc:
            raise LLMError(f"Could not reach the Anthropic API: {exc}") from exc
        except anthropic.RateLimitError as exc:
            raise LLMError("Anthropic API rate limit reached; try again shortly") from exc
        except anthropic.APIStatusError as exc:
            raise LLMError(f"Anthropic API error {exc.status_code}: {exc.message}") from exc

        if response.stop_reason == "refusal":
            raise LLMError("The model declined to answer this request")
        if response.stop_reason == "max_tokens":
            raise LLMError("The answer was cut off by the max_tokens limit")
        return response


def text_of(response: Any) -> str:
    """Concatenates the text blocks of a response (ignores tool_use and thinking blocks)."""
    return "".join(block.text for block in response.content if block.type == "text").strip()
