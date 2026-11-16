"""Rate limits in Redis. They protect the AI budget: every teaching turn and every material upload costs tokens.

Fixed windows (a counter per browser and per IP address per minute/hour).
Without REDIS_URL the limits are off, which is fine for development.
If Redis is down the request is allowed and a warning is logged, so a Redis outage never blocks students.
"""
from __future__ import annotations

import ipaddress
import logging
import re
import time

from fastapi import HTTPException, Request

from .config import settings

log = logging.getLogger("ajarin.ratelimit")
_client = None
_CLIENT = re.compile(r"^[A-Za-z0-9_-]{16,64}$")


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
    """The visitor's address. Caddy replaces X-Forwarded-For with the one address it determined (CF-Connecting-IP
    behind Cloudflare Tunnel, the TCP peer otherwise) and uvicorn runs with --proxy-headers, so request.client is
    the visitor and cannot be faked with a header."""
    return request.client.host if request.client else "unknown"


def ip_key(ip: str) -> str:
    """Rate-limit key for an address. One IPv6 subscriber usually gets a whole /64, so counting single
    IPv6 addresses would let one device rotate through billions of them; count the /64 instead."""
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return ip[:64]
    if addr.version == 6:
        if addr.ipv4_mapped is not None:
            return str(addr.ipv4_mapped)
        return str(ipaddress.ip_network(f"{addr}/64", strict=False))
    return str(addr)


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


def _browser(request: Request) -> str | None:
    cid = request.headers.get("x-ajarin-client", "")
    return cid if _CLIENT.match(cid) else None


async def _limit(request: Request, bucket: str, per_browser: int, window_seconds: int) -> None:
    """Two counters. Per browser (the X-Ajarin-Client id, later the logged-in user), the real quota. Per IP address,
    a ceiling several times higher, because a whole class on campus Wi-Fi or a mobile network shares one address,
    and because a browser id is free to make up."""
    ip = ip_key(client_ip(request))
    await hit(f"{bucket}-ip", ip, per_browser * settings.rate_ip_factor, window_seconds)
    await hit(bucket, _browser(request) or f"ip:{ip}", per_browser, window_seconds)


async def limit_turns(request: Request) -> None:
    await _limit(request, "turn", settings.rate_turns_per_minute, 60)


async def limit_sessions(request: Request) -> None:
    await _limit(request, "session", settings.rate_sessions_per_hour, 3600)


async def limit_edits(request: Request) -> None:
    """Saving and approving concept maps: each save writes up to ~70 KB, each approval keeps a version forever."""
    await _limit(request, "edit", settings.rate_edits_per_hour, 3600)


async def limit_uploads(request: Request) -> None:
    """Material uploads and re-mapping: each one runs the Extractor over the whole material."""
    await _limit(request, "upload", settings.rate_uploads_per_hour, 3600)
