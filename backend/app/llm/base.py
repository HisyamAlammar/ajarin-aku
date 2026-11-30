"""Shared shapes for every model provider.

Agents talk to a Provider; they never know whether it is Claude, a local model on the team's laptop, or Gemini.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass
from typing import Literal, Protocol, TypeVar

from pydantic import BaseModel, ValidationError

T = TypeVar("T", bound=BaseModel)


class LLMError(Exception):
    """The provider failed, refused, timed out, or returned something unusable."""


@dataclass(frozen=True)
class SystemPart:
    """One piece of the system prompt. `cache=True` marks text that stays the same across turns
    (course material, rubric), so providers with prompt caching can reuse it cheaply."""

    text: str
    cache: bool = False


@dataclass(frozen=True)
class Message:
    role: Literal["user", "assistant"]
    text: str
    pdf: bytes | None = None  # only Claude reads PDFs directly; other providers refuse such a message


class Provider(Protocol):
    label: str  # "anthropic:claude-sonnet-5-5", shown in /api/health and logs

    async def text(self, system: list[SystemPart], messages: list[Message], *, temperature: float) -> str: ...

    async def json(self, system: list[SystemPart], messages: list[Message], schema: type[T]) -> T: ...


def normalize_turns(messages: list[Message]) -> list[Message]:
    """Most chat APIs want alternating roles that start with the user. Merge repeats and add a neutral opener if needed."""
    out: list[Message] = []
    for m in messages:
        if not m.text.strip():
            continue
        if out and out[-1].role == m.role and not (m.pdf or out[-1].pdf):
            out[-1] = Message(m.role, f"{out[-1].text}\n\n{m.text}")
        else:
            out.append(m)
    if not out or out[0].role != "user":
        out.insert(0, Message("user", "(sesi dimulai)"))
    return out


def refuse_pdf(label: str, messages: list[Message]) -> None:
    if any(m.pdf for m in messages):
        raise LLMError(f"{label} cannot read PDF files; use a Claude provider for scanned material")


def joined_system(system: list[SystemPart]) -> str:
    return "\n\n".join(p.text for p in system if p.text)


# JSON-schema keywords that strict structured-output modes reject or that add noise.
_DROP_KEYS = {"title", "default", "minLength", "maxLength", "minimum", "maximum", "exclusiveMinimum",
              "exclusiveMaximum", "multipleOf", "pattern", "format", "minItems", "maxItems"}


def strict_schema(model: type[BaseModel]) -> dict:
    """Pydantic schema rewritten for strict JSON modes: refs inlined, every property required,
    no extra properties, and unsupported constraints removed (pydantic still validates the reply afterwards)."""
    raw = model.model_json_schema()
    defs = raw.pop("$defs", {})

    def walk(node):
        if isinstance(node, list):
            return [walk(x) for x in node]
        if not isinstance(node, dict):
            return node
        if "$ref" in node:
            return walk(dict(defs[node["$ref"].rsplit("/", 1)[-1]]))
        out = {k: walk(v) for k, v in node.items() if k not in _DROP_KEYS}
        if out.get("type") == "object" and "properties" in out:
            out["additionalProperties"] = False
            out["required"] = list(out["properties"])
        return out

    return walk(raw)


_FENCE = re.compile(r"^```(?:json)?\s*|\s*```$", re.MULTILINE)
_THINK = re.compile(r"<think>.*?</think>", re.DOTALL | re.IGNORECASE)


def strip_think(text: str) -> str:
    """Some local models (Qwen3 and others) print their reasoning in <think> tags before the answer."""
    return _THINK.sub("", text).strip()


def parse_json(text: str, schema: type[T]) -> T:
    cleaned = _FENCE.sub("", strip_think(text)).strip()
    start, end = cleaned.find("{"), cleaned.rfind("}")
    if start == -1 or end == -1:
        raise LLMError(f"no JSON object in reply: {text[:200]!r}")
    raw = cleaned[start : end + 1]
    try:
        return schema.model_validate_json(raw)
    except ValidationError as e:
        # Gateways without enforced schemas sometimes wrap the object in one outer key ({"result": {...}}).
        try:
            data = json.loads(raw)
        except ValueError:
            data = None
        # Only a key that is not one of the schema's own fields counts as a wrapper; otherwise a schema whose fields
        # all have defaults would turn {"score": {...}} into an object of defaults and hide the wrong reply.
        if isinstance(data, dict) and len(data) == 1 and next(iter(data)) not in schema.model_fields:
            inner = next(iter(data.values()))
            if isinstance(inner, dict):
                try:
                    return schema.model_validate(inner)
                except ValidationError:
                    pass
        raise LLMError(f"reply does not match {schema.__name__}: {e.errors()[:3]}") from e


def schema_hint(schema: type[BaseModel]) -> str:
    """For providers that only have a plain JSON mode: describe the shape in the prompt."""
    return (
        "Reply with ONE JSON object only, no prose and no code fences, matching this JSON schema:\n"
        + json.dumps(strict_schema(schema), ensure_ascii=False)
    )
