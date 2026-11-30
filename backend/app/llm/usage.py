"""Token usage per call, collected per turn so the cost of a session can be measured."""
from __future__ import annotations

import logging
from contextlib import contextmanager
from contextvars import ContextVar

log = logging.getLogger("ajarin.llm")
_sink: ContextVar[list[dict] | None] = ContextVar("llm_usage", default=None)


@contextmanager
def collect_usage():
    """Everything recorded inside this block (including tasks started inside it) lands in the yielded list."""
    rows: list[dict] = []
    token = _sink.set(rows)
    try:
        yield rows
    finally:
        _sink.reset(token)


def record(label: str, input_tokens: int = 0, output_tokens: int = 0, cache_read: int = 0, cache_write: int = 0) -> None:
    from .. import budget  # imported here: budget imports the Redis client, usage is imported by every provider

    cost = budget.charge(label, input_tokens, output_tokens, cache_read, cache_write)
    row = {"provider": label, "input": input_tokens, "output": output_tokens, "cache_read": cache_read,
           "cache_write": cache_write, "usd": round(cost, 6)}
    log.info("llm usage %s", row)
    rows = _sink.get()
    if rows is not None:
        rows.append(row)
