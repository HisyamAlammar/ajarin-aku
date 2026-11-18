"""Per-IP rate limits in Redis. They protect the AI budget: every teaching turn costs tokens.

Fixed windows (a counter per IP per minute/hour). Without REDIS_URL the limits are off, which is fine for development.
If Redis is down the request is allowed and a warning is logged, so a Redis outage never blocks students.
"""
from __future__ import annotations

import logging
import time

from fastapi import HTTPException, Request

from .config import settings

log = logging.getLogger("ajarin.ratelimit")
_client = None


def client():
    global _client
    if _client is None and settings.redis_url:
        import redis.asyncio as redis  # imported lazily so development needs no Redis

        _client = redis.from_url(settings.redis_url, socket_timeout=2, socket_connect_timeout=2)
    return _client


async def ping() -> bool | None:
    """None when Redis is not configured."""
    r = client()
    if r is None:
        return None
    try:
        return bool(await r.ping())
    except Exception:
        return False


async def close() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


def client_ip(request: Request) -> str:
    # Caddy sets X-Forwarded-For; uvicorn runs with --proxy-headers, so request.client is the real visitor.
    return request.client.host if request.client else "unknown"


async def hit(bucket: str, key: str, limit: int, window_seconds: int) -> None:
    if limit <= 0:
        return
    r = client()
    if r is None:
        return
    slot = int(time.time() // window_seconds)
    name = f"rl:{bucket}:{key}:{slot}"
    try:
        async with r.pipeline(transaction=True) as pipe:
            count, _ = await pipe.incr(name).expire(name, window_seconds + 5).execute()
    except Exception as e:
        log.warning("rate limit check skipped (%s)", e)
        return
    if count > limit:
        retry = window_seconds - int(time.time()) % window_seconds
        raise HTTPException(429, "Terlalu banyak permintaan. Tunggu sebentar, lalu coba lagi.",
                            headers={"Retry-After": str(retry)})


async def limit_turns(request: Request) -> None:
    await hit("turn", client_ip(request), settings.rate_turns_per_minute, 60)


async def limit_sessions(request: Request) -> None:
    await hit("session", client_ip(request), settings.rate_sessions_per_hour, 3600)
