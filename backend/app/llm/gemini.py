"""Gemini through the google-genai SDK. Kept so the team can switch to Google models if the competition asks for them."""
from __future__ import annotations

import asyncio
from functools import lru_cache

from .base import LLMError, Message, SystemPart, T, joined_system, normalize_turns, parse_json, refuse_pdf
from .usage import record


@lru_cache
def _client(api_key: str):
    from google import genai  # imported lazily: only needed when a Gemini provider is configured

    return genai.Client(api_key=api_key)


class GeminiProvider:
    def __init__(self, *, model: str, api_key: str, timeout: float) -> None:
        self.model = model
        self.label = f"gemini:{model}"
        self._key = api_key
        self._timeout = timeout

    def _contents(self, messages: list[Message]) -> list[dict]:
        refuse_pdf(self.label, messages)
        return [
            {"role": "model" if m.role == "assistant" else "user", "parts": [{"text": m.text}]}
            for m in normalize_turns(messages)
        ]

    async def _call(self, contents, config):
        try:
            response = await asyncio.wait_for(
                _client(self._key).aio.models.generate_content(model=self.model, contents=contents, config=config),
                self._timeout,
            )
        except Exception as e:  # SDK errors have no common base class
            raise LLMError(f"{self.label}: {type(e).__name__}: {e}") from e
        meta = getattr(response, "usage_metadata", None)
        record(self.label, getattr(meta, "prompt_token_count", 0) or 0, getattr(meta, "candidates_token_count", 0) or 0,
               getattr(meta, "cached_content_token_count", 0) or 0)
        return response

    async def text(self, system: list[SystemPart], messages: list[Message], *, temperature: float) -> str:
        from google.genai import types

        config = types.GenerateContentConfig(system_instruction=joined_system(system), temperature=temperature)
        response = await self._call(self._contents(messages), config)
        text = (response.text or "").strip()
        if not text:
            raise LLMError(f"{self.label}: empty reply")
        return text

    async def json(self, system: list[SystemPart], messages: list[Message], schema: type[T]) -> T:
        from google.genai import types

        config = types.GenerateContentConfig(
            system_instruction=joined_system(system), temperature=0.0,
            response_mime_type="application/json", response_schema=schema,
        )
        response = await self._call(self._contents(messages), config)
        parsed = getattr(response, "parsed", None)
        if isinstance(parsed, schema):
            return parsed
        return parse_json(response.text or "", schema)
