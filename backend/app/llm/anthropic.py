"""Claude through the Messages API (raw HTTPS, no SDK).

- Structured outputs: `output_config.format` with a JSON schema, so the Evaluator always returns valid JSON.
- Prompt caching: system parts marked `cache=True` (material + rubric) get a cache breakpoint.
- Effort: `output_config.effort` trades thinking depth for speed and cost; tune it with the evals.
Docs: https://platform.claude.com/docs/en/build-with-claude/structured-outputs
"""
from __future__ import annotations

import base64

import httpx

from .base import LLMError, Message, SystemPart, T, normalize_turns, parse_json, strict_schema
from .usage import record


class AnthropicProvider:
    def __init__(self, *, model: str, api_key: str, base_url: str, version: str, effort: str,
                 timeout: float, max_tokens_text: int = 2048, max_tokens_json: int = 8192,
                 transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.model = model
        self.label = f"anthropic:{model}"
        self._key = api_key
        self._url = base_url.rstrip("/") + "/v1/messages"
        self._version = version
        self._effort = effort
        self._timeout = timeout
        self._max_text = max_tokens_text
        self._max_json = max_tokens_json
        self._transport = transport

    def _system(self, parts: list[SystemPart]) -> list[dict]:
        blocks = []
        for p in parts:
            if not p.text:
                continue
            block = {"type": "text", "text": p.text}
            if p.cache:
                block["cache_control"] = {"type": "ephemeral"}
            blocks.append(block)
        return blocks

    @staticmethod
    def _content(m: Message):
        if not m.pdf:
            return m.text
        doc = {"type": "document", "source": {"type": "base64", "media_type": "application/pdf",
                                              "data": base64.b64encode(m.pdf).decode()}}
        return [doc, {"type": "text", "text": m.text}]

    def _body(self, system: list[SystemPart], messages: list[Message], max_tokens: int) -> dict:
        body = {
            "model": self.model,
            "max_tokens": max_tokens,
            "system": self._system(system),
            "messages": [{"role": m.role, "content": self._content(m)} for m in normalize_turns(messages)],
            "output_config": {},
        }
        if self._effort:
            body["output_config"]["effort"] = self._effort
        return body

    async def _post(self, body: dict) -> str:
        if not body["output_config"]:
            body.pop("output_config")
        headers = {"x-api-key": self._key, "anthropic-version": self._version, "content-type": "application/json"}
        try:
            async with httpx.AsyncClient(timeout=self._timeout, transport=self._transport) as client:
                r = await client.post(self._url, headers=headers, json=body)
        except httpx.HTTPError as e:
            raise LLMError(f"{self.label}: {type(e).__name__}: {e}") from e
        if r.status_code >= 400:
            raise LLMError(f"{self.label}: HTTP {r.status_code}: {r.text[:300]}")
        data = r.json()
        u = data.get("usage") or {}
        record(self.label, u.get("input_tokens", 0), u.get("output_tokens", 0),
               u.get("cache_read_input_tokens", 0), u.get("cache_creation_input_tokens", 0))
        if data.get("stop_reason") in ("refusal", "max_tokens"):
            raise LLMError(f"{self.label}: stopped with {data['stop_reason']}")
        text = "".join(b.get("text", "") for b in data.get("content", []) if b.get("type") == "text").strip()
        if not text:
            raise LLMError(f"{self.label}: empty reply")
        return text

    async def text(self, system: list[SystemPart], messages: list[Message], *, temperature: float) -> str:
        # temperature is not sent: thinking models choose their own sampling.
        return await self._post(self._body(system, messages, self._max_text))

    async def json(self, system: list[SystemPart], messages: list[Message], schema: type[T]) -> T:
        body = self._body(system, messages, self._max_json)
        body["output_config"]["format"] = {"type": "json_schema", "schema": strict_schema(schema)}
        return parse_json(await self._post(body), schema)
