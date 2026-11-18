"""Daily AI budget (AI_DAILY_BUDGET_USD).

Every model call reports its tokens (llm/usage.py). Here they are priced and added to today's spend, counted per
day in Western Indonesia Time (WIB) and shared through Redis. Once today's spend reaches the budget, paid models are
switched off until midnight WIB: Bobo and the Evaluator answer in offline mode (rule-based) and new material gets the
simple offline map. Students keep working and nothing errors. A local model (Ollama) costs nothing and stays on.

The count can overshoot by the calls already running when the limit is reached (a few cents), so also set a spend
limit in the provider's console. Without Redis the count lives in this process only (fine for development).
"""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone

from . import ratelimit
from .config import settings

log = logging.getLogger("ajarin.budget")
WIB = timezone(timedelta(hours=7))

# USD per million tokens: input, output, cache read, cache write (5 minutes).
# Source: platform.claude.com/docs/en/about-claude/pricing (checked 18 Nov 2026).
PRICES = {
    "claude-haiku-5-5": (0.10, 0.50, 0.01, 0.125),
    "claude-sonnet-5-5": (2.00, 10.00, 0.10, 2.50),
    "claude-opus-5-5": (4.00, 20.00, 0.20, 5.00),
}
HAIKU_LONG = (0.50, 2.50, 0.05, 0.625)  # Haiku 5.5 when the prompt is over 100K tokens
FREE_KINDS = {"local", "offline"}
WARN_AT = (0.5, 0.8, 1.0)

_spent: dict[str, int] = {}  # micro-dollars per day (WIB) known to this process
_tasks: set[asyncio.Task] = set()


def today() -> str:
    return datetime.now(WIB).strftime("%Y-%m-%d")


def _key(day: str) -> str:
    return f"budget:{day}"


def is_free(label: str) -> bool:
    return label.partition(":")[0] in FREE_KINDS


def price(label: str, input_tokens: int = 0, output_tokens: int = 0, cache_read: int = 0, cache_write: int = 0) -> float:
    """Cost in USD of one call. Unknown paid models (Gemini, OpenAI-compatible) use AI_PRICE_OTHER."""
    kind, _, model = label.partition(":")
    if kind in FREE_KINDS:
        return 0.0
    p = next((v for k, v in PRICES.items() if model.startswith(k)), None)
    if p is None:
        i, o = settings.ai_price_other
        p = (i, o, i * 0.1, i * 1.25)
    elif model.startswith("claude-haiku-5-5") and input_tokens + cache_read + cache_write > 100_000:
        p = HAIKU_LONG
    return (input_tokens * p[0] + output_tokens * p[1] + cache_read * p[2] + cache_write * p[3]) / 1e6


def _limit() -> int:
    return round(settings.ai_daily_budget_usd * 1e6)


def _set(day: str, micro: int) -> None:
    before = _spent.get(day, 0)
    for d in [d for d in _spent if d != day]:
        _spent.pop(d)  # only today matters
    _spent[day] = max(before, micro)
    limit = _limit()
    if limit > 0:
        for share in WARN_AT:
            if before < limit * share <= _spent[day]:
                log.warning("AI budget: %.0f%% of today's $%.2f used ($%.4f)", share * 100, limit / 1e6, _spent[day] / 1e6)


def charge(label: str, input_tokens: int = 0, output_tokens: int = 0, cache_read: int = 0, cache_write: int = 0) -> float:
    """Adds one call to today's spend. Called from llm/usage.py for every model call; returns its cost in USD."""
    cost = price(label, input_tokens, output_tokens, cache_read, cache_write)
    micro = round(cost * 1e6)
    if micro <= 0:
        return cost
    day = today()
    _set(day, _spent.get(day, 0) + micro)
    r = ratelimit.client()
    if r is not None:
        try:
            task = asyncio.get_running_loop().create_task(_push(r, day, micro))
        except RuntimeError:  # no event loop (scripts): the in-process count is all there is
            return cost
        _tasks.add(task)
        task.add_done_callback(_tasks.discard)
    return cost


async def _push(r, day: str, micro: int) -> None:
    try:
        async with r.pipeline(transaction=True) as pipe:
            total, _ = await pipe.incrby(_key(day), micro).expire(_key(day), 3 * 86400).execute()
        _set(day, int(total))
    except Exception as e:
        log.warning("AI budget not saved to Redis (%s)", e)


async def refresh() -> None:
    """Reads today's spend from Redis (other processes and restarts). Called before every AI step; one GET."""
    r = ratelimit.client()
    if r is None or _limit() <= 0:
        return
    day = today()
    try:
        value = await r.get(_key(day))
    except Exception as e:
        log.warning("AI budget not read from Redis (%s)", e)
        return
    _set(day, int(value or 0))


def spent_today() -> float:
    return _spent.get(today(), 0) / 1e6


def exhausted() -> bool:
    limit = _limit()
    return limit > 0 and _spent.get(today(), 0) >= limit


def state() -> str:
    """For /api/health: off (no budget set), ok, or exhausted."""
    return "off" if _limit() <= 0 else "exhausted" if exhausted() else "ok"


def gate(provider):
    """The provider to use right now: unchanged within budget; once today's budget is used up, only its free part
    (a local model), or None, which means offline mode."""
    if provider is None or not exhausted():
        return provider
    from .llm.registry import WithFallback

    if isinstance(provider, WithFallback):
        return provider.primary if is_free(provider.primary.label) else None
    return provider if is_free(provider.label) else None
