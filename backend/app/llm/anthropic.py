"""Claude through the Messages API (raw HTTPS, no SDK).

- Structured outputs: `output_config.format` with a JSON schema, so the Evaluator always returns valid JSON.
  Some Anthropic-compatible gateways (Command Code Provider API) ignore that field, so `json_mode` can also put the
  schema in the system prompt ("prompt", or "both" = field + prompt). Every mode gets one retry with the validation error.
- Prompt caching: system parts marked `cache=True` (material + rubric) get a cache breakpoint.
- Effort: `output_config.effort` trades thinking depth for speed and cost; tune it with the evals.
Docs: https://platform.claude.com/docs/en/build-with-claude/structured-outputs
"""
from __future__ import annotations

import base64

import httpx
from pydantic import ValidationError

from .base import LLMError, Message, SystemPart, T, normalize_turns, parse_json, schema_hint, strict_schema
from .usage import record

JSON_MODES = ("schema", "prompt", "both")


def _problem(error: LLMError, limit: int = 1500) -> str:
    """What was wrong with a reply, for the retry. Pydantic repeats the whole offending object as `input` in every
    error (three copies of a long map for three missing fields); the model already sees its reply, so leave it out."""
    cause = error.__cause__
    if isinstance(cause, ValidationError):
        text = "; ".join(f"{'.'.join(map(str, d['loc'])) or 'reply'}: {d['msg']}" for d in cause.errors()[:8])
    else:
        text = str(error)
    return text[:limit]


class AnthropicProvider:
    def __init__(self, *, model: str, api_key: str, base_url: str, version: str, effort: str,
                 timeout: float, max_tokens_text: int = 2048, max_tokens_json: int = 8192,
                 json_mode: str = "schema", transport: httpx.AsyncBaseTransport | None = None) -> None:
        if json_mode not in JSON_MODES:
            raise ValueError(f"json_mode must be one of {JSON_MODES}, got {json_mode!r}")
        self.model = model
        self.label = f"anthropic:{model}"
        self._key = api_key
        self._url = base_url.rstrip("/") + "/v1/messages"
        self._version = version
        self._effort = effort
        self._timeout = timeout
        self._max_text = max_tokens_text
        self._max_json = max_tokens_json
        self._json_mode = json_mode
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
        if not body.get("output_config"):
            body.pop("output_config", None)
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
        if self._json_mode != "schema":
            # Appended after the cached parts, so the cache prefix (material + rubric) stays the same.
            system = [*system, SystemPart(schema_hint(schema))]
        body = self._body(system, messages, self._max_json)
        if self._json_mode != "prompt":
            body["output_config"]["format"] = {"type": "json_schema", "schema": strict_schema(schema)}
        reply = await self._post(body)
        try:
            return parse_json(reply, schema)
        except LLMError as first:
            body["messages"] = body["messages"] + [
                {"role": "assistant", "content": reply},
                {"role": "user", "content": f"That JSON did not match the required schema ({_problem(first)}). "
                                            "Reply again with only the corrected JSON object."},
            ]
            return parse_json(await self._post(body), schema)
