"""Builds one provider per agent from the settings, with an optional fallback.

Automatic choice when an agent has no *_PROVIDER set:
- Bobo uses the local model when LOCAL_BASE_URL is set, with Claude (or Gemini) as fallback.
- Otherwise the first key that is set wins: ANTHROPIC_API_KEY, then GEMINI_API_KEY, then OPENAI_API_KEY.
- No key at all: offline mode (rule-based agents in app/agents/offline.py).
"""
from __future__ import annotations

import asyncio
import logging

from ..config import AGENTS, Settings
from .anthropic import JSON_MODES, AnthropicProvider
from .base import LLMError, Message, Provider, SystemPart, T
from .gemini import GeminiProvider
from .openai_compat import OpenAICompatProvider

log = logging.getLogger("ajarin.llm")

KINDS = ("anthropic", "local", "openai", "gemini", "offline")
DEFAULT_ANTHROPIC_MODEL = {"bobo": "claude-haiku-5-5", "evaluator": "claude-sonnet-5-5", "extractor": "claude-sonnet-5-5"}
DEFAULT_EFFORT = {"bobo": "low", "evaluator": "medium", "extractor": "high"}
DEFAULT_TIMEOUT = {"local": 12.0, "anthropic": 45.0, "openai": 30.0, "gemini": 30.0}
EXTRACTOR_MIN_TIMEOUT = 120.0


class ConfigError(Exception):
    """An agent asks for a provider whose credentials are missing (an error only when APP_ENV=production)."""


class WithFallback:
    """Tries the primary provider within its timeout; on any failure, the fallback answers instead."""

    def __init__(self, primary: Provider, fallback: Provider, timeout: float) -> None:
        self.primary, self.fallback, self.timeout = primary, fallback, timeout
        self.label = primary.label

    async def _run(self, method: str, *args, **kwargs):
        try:
            return await asyncio.wait_for(getattr(self.primary, method)(*args, **kwargs), self.timeout)
        except (LLMError, asyncio.TimeoutError) as e:
            log.warning("%s failed (%s); using fallback %s", self.primary.label, e or "timeout", self.fallback.label)
            return await getattr(self.fallback, method)(*args, **kwargs)

    async def text(self, system: list[SystemPart], messages: list[Message], *, temperature: float) -> str:
        return await self._run("text", system, messages, temperature=temperature)

    async def json(self, system: list[SystemPart], messages: list[Message], schema: type[T]) -> T:
        return await self._run("json", system, messages, schema)


def _has_credentials(kind: str, s: Settings) -> bool:
    return {
        "anthropic": bool(s.anthropic_api_key),
        "local": bool(s.local_base_url),
        "openai": bool(s.openai_api_key and s.openai_model),
        "gemini": bool(s.gemini_api_key),
        "offline": True,
    }[kind]


def _auto_kind(agent: str, s: Settings) -> str:
    if agent == "bobo" and s.local_base_url:
        return "local"
    for kind in ("anthropic", "gemini", "openai"):
        if _has_credentials(kind, s):
            return kind
    return "offline"


def _split(spec: str) -> tuple[str, str]:
    kind, _, model = spec.partition(":")
    return kind.strip(), model.strip()


def _timeout(agent: str, kind: str, s: Settings) -> float:
    t = s.agent(agent).timeout or DEFAULT_TIMEOUT.get(kind, 30.0)
    return max(t, EXTRACTOR_MIN_TIMEOUT) if agent == "extractor" and not s.agent(agent).timeout else t


def _build(agent: str, kind: str, model: str, s: Settings) -> Provider | None:
    if kind not in KINDS:
        raise ConfigError(f"{agent.upper()}_PROVIDER={kind!r} is not one of {', '.join(KINDS)}")
    if kind == "offline":
        return None
    if not _has_credentials(kind, s):
        missing = {"anthropic": "ANTHROPIC_API_KEY", "local": "LOCAL_BASE_URL",
                   "openai": "OPENAI_API_KEY and OPENAI_MODEL", "gemini": "GEMINI_API_KEY"}[kind]
        raise ConfigError(f"{agent} is set to {kind}, but {missing} is empty")
    timeout = _timeout(agent, kind, s)
    if kind == "anthropic":
        if s.anthropic_json_mode not in JSON_MODES:
            raise ConfigError(f"ANTHROPIC_JSON_MODE must be one of {', '.join(JSON_MODES)}, got {s.anthropic_json_mode!r}")
        return AnthropicProvider(
            model=model or DEFAULT_ANTHROPIC_MODEL[agent], api_key=s.anthropic_api_key, base_url=s.anthropic_base_url,
            version=s.anthropic_version, effort=s.agent(agent).effort or DEFAULT_EFFORT[agent], timeout=timeout,
            json_mode=s.anthropic_json_mode,
        )
    if kind == "local":
        return OpenAICompatProvider(kind="local", model=model or s.local_model, base_url=s.local_base_url,
                                    api_key=s.local_api_key, json_mode=s.local_json_mode, timeout=timeout)
    if kind == "openai":
        return OpenAICompatProvider(kind="openai", model=model or s.openai_model, base_url=s.openai_base_url,
                                    api_key=s.openai_api_key, json_mode=s.openai_json_mode, timeout=timeout)
    return GeminiProvider(model=model or s.gemini_model, api_key=s.gemini_api_key, timeout=timeout)


def build_agent(agent: str, s: Settings) -> Provider | None:
    cfg = s.agent(agent)
    kind = cfg.provider or _auto_kind(agent, s)
    try:
        primary = _build(agent, kind, cfg.model, s)
    except ConfigError as e:
        if s.production:
            raise
        # The reason is logged: "not configured yet" alone hides a typo such as ANTHROPIC_JSON_MODE=promt.
        log.warning("%s: provider %s is not configured yet (%s), using offline mode", agent, kind, e, exc_info=False)
        return None
    if primary is None:
        return None

    fb_spec = cfg.fallback
    if not fb_spec and kind == "local":
        fb_spec = next((k for k in ("anthropic", "gemini", "openai") if _has_credentials(k, s)), "none")
    if not fb_spec or fb_spec == "none":
        return primary
    fb_kind, fb_model = _split(fb_spec)
    try:
        fallback = _build(agent, fb_kind, fb_model, s)
    except ConfigError as e:
        if s.production:
            raise
        log.warning("%s: fallback %s is not configured yet (%s)", agent, fb_kind, e)
        return primary
    return WithFallback(primary, fallback, _timeout(agent, kind, s)) if fallback else primary


class Registry:
    def __init__(self) -> None:
        self._settings: Settings | None = None
        self._providers: dict[str, Provider | None] = {}
        self._overrides: dict[str, Provider | None] = {}

    def configure(self, s: Settings) -> None:
        self._settings = s
        self._providers = {agent: build_agent(agent, s) for agent in AGENTS}

    def _ensure(self) -> None:
        if self._settings is None:
            from ..config import settings

            self.configure(settings)

    def provider_for(self, agent: str) -> Provider | None:
        """The provider for one agent right now. Once today's AI budget is used up, only a free (local) model is
        returned, else None (offline mode); see budget.py."""
        from .. import budget

        if agent in self._overrides:
            return budget.gate(self._overrides[agent])
        self._ensure()
        return budget.gate(self._providers.get(agent))

    def override(self, agent: str, provider: Provider | None) -> None:
        """For tests and evals: force one agent onto a given provider (None = offline)."""
        self._overrides[agent] = provider

    def reset(self) -> None:
        self._overrides.clear()

    def describe(self) -> dict:
        out = {}
        for agent in AGENTS:
            p = self.provider_for(agent)
            if p is None:
                out[agent] = {"provider": "offline"}
            elif isinstance(p, WithFallback):
                out[agent] = {"provider": p.primary.label, "fallback": p.fallback.label}
            else:
                out[agent] = {"provider": p.label}
        return out


registry = Registry()
