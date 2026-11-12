"""Thin wrapper around the Gemini API (google-genai SDK)."""
from __future__ import annotations

import asyncio
from functools import lru_cache
from typing import TypeVar

from pydantic import BaseModel

from .config import settings

T = TypeVar("T", bound=BaseModel)
TIMEOUT_SECONDS = 30


@lru_cache
def _client():
    from google import genai

    return genai.Client(api_key=settings.gemini_api_key)


async def generate_text(model: str, system: str, contents: list[dict], temperature: float = 0.7) -> str:
    from google.genai import types

    config = types.GenerateContentConfig(system_instruction=system, temperature=temperature)
    response = await asyncio.wait_for(
        _client().aio.models.generate_content(model=model, contents=contents, config=config),
        TIMEOUT_SECONDS,
    )
    return (response.text or "").strip()


async def generate_json(model: str, system: str, prompt: str, schema: type[T], temperature: float = 0.0) -> T:
    from google.genai import types

    config = types.GenerateContentConfig(
        system_instruction=system,
        temperature=temperature,
        response_mime_type="application/json",
        response_schema=schema,
    )
    response = await asyncio.wait_for(
        _client().aio.models.generate_content(model=model, contents=prompt, config=config),
        TIMEOUT_SECONDS,
    )
    parsed = getattr(response, "parsed", None)
    if isinstance(parsed, schema):
        return parsed
    return schema.model_validate_json(response.text or "{}")
