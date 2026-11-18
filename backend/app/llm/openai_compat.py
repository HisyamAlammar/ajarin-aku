"""Any OpenAI-compatible chat endpoint: Ollama or llama.cpp on the team's laptop, DeepSeek, OpenAI.

json_mode:
- "schema": send the JSON schema (`response_format` json_schema). Ollama and OpenAI support this.
- "object": plain JSON mode plus the schema written into the prompt. Use this for endpoints without schema support.
A reply that does not match the schema gets one retry with the validation error.
"""
from __future__ import annotations

import httpx

from .base import (LLMError, Message, SystemPart, T, joined_system, normalize_turns, parse_json, refuse_pdf,
                   schema_hint, strict_schema, strip_think)
from .usage import record


class OpenAICompatProvider:
    def __init__(self, *, kind: str, model: str, base_url: str, api_key: str, json_mode: str, timeout: float,
                 max_tokens: int = 2048, transport: httpx.AsyncBaseTransport | None = None) -> None:
        self.model = model
        self.label = f"{kind}:{model}"
        self._url = base_url.rstrip("/") + "/chat/completions"
        self._key = api_key
        self._json_mode = json_mode
        self._timeout = timeout
        self._max_tokens = max_tokens
        self._transport = transport

    def _messages(self, system: list[SystemPart], messages: list[Message], extra_system: str = "") -> list[dict]:
        refuse_pdf(self.label, messages)
        sys_text = joined_system(system) + (f"\n\n{extra_system}" if extra_system else "")
        return [{"role": "system", "content": sys_text}] + [
            {"role": m.role, "content": m.text} for m in normalize_turns(messages)
        ]

    async def _post(self, body: dict) -> str:
        headers = {"content-type": "application/json"}
        if self._key:
            headers["authorization"] = f"Bearer {self._key}"
        try:
            async with httpx.AsyncClient(timeout=self._timeout, transport=self._transport) as client:
                r = await client.post(self._url, headers=headers, json=body)
        except httpx.HTTPError as e:
            raise LLMError(f"{self.label}: {type(e).__name__}: {e}") from e
        if r.status_code >= 400:
            raise LLMError(f"{self.label}: HTTP {r.status_code}: {r.text[:300]}")
        data = r.json()
        u = data.get("usage") or {}
        record(self.label, u.get("prompt_tokens", 0), u.get("completion_tokens", 0))
        try:
            text = data["choices"][0]["message"].get("content") or ""
        except (KeyError, IndexError) as e:
            raise LLMError(f"{self.label}: unexpected reply shape") from e
        text = strip_think(text)
        if not text:
            raise LLMError(f"{self.label}: empty reply")
        return text

    async def text(self, system: list[SystemPart], messages: list[Message], *, temperature: float) -> str:
        return await self._post({
            "model": self.model,
            "messages": self._messages(system, messages),
            "temperature": temperature,
            "max_tokens": self._max_tokens,
        })

    async def json(self, system: list[SystemPart], messages: list[Message], schema: type[T]) -> T:
        if self._json_mode == "schema":
            fmt = {"type": "json_schema", "json_schema": {"name": schema.__name__, "schema": strict_schema(schema), "strict": True}}
            msgs = self._messages(system, messages)
        else:
            fmt = {"type": "json_object"}
            msgs = self._messages(system, messages, schema_hint(schema))
        body = {"model": self.model, "messages": msgs, "temperature": 0, "max_tokens": self._max_tokens, "response_format": fmt}
        reply = await self._post(body)
        try:
            return parse_json(reply, schema)
        except LLMError as first:
            body["messages"] = msgs + [
                {"role": "assistant", "content": reply},
                {"role": "user", "content": f"That JSON was invalid ({first}). Reply again with only the corrected JSON."},
            ]
            return parse_json(await self._post(body), schema)
