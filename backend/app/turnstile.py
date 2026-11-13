"""Cloudflare Turnstile: proof that a person, not a script, started an expensive action.

The web app runs the (usually invisible) Turnstile widget right before such a request and sends the one-time token
in the X-Turnstile-Token header. The API checks it with Cloudflare's siteverify before doing any work.
Protected: starting a teaching session or a "Bobo lupa" reminder, uploading or re-mapping material, creating a
project. Not protected: teaching turns (tokens live 5 minutes and work once; turns are rate limited instead).

With TURNSTILE_SECRET_KEY empty the check is off (development). Cloudflare's test keys work on localhost:
site key 1x00000000000000000000AA with secret 1x0000000000000000000000000000000AA always passes.
Docs: https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
"""
from __future__ import annotations

import hashlib
import logging
import uuid

import httpx
from fastapi import HTTPException, Request

from . import ratelimit
from .config import settings

log = logging.getLogger("ajarin.turnstile")

VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
HEADER = "X-Turnstile-Token"
MAX_TOKEN = 2048
TEST_SECRETS = ("1x0000000000000000000000000000000AA", "2x0000000000000000000000000000000AA",
                "3x0000000000000000000000000000000AA")

_http: httpx.AsyncClient | None = None


def enabled() -> bool:
    return bool(settings.turnstile_secret)


def site_key() -> str:
    """The public key the web app renders the widget with; empty when the check is off."""
    return settings.turnstile_site_key if enabled() else ""


async def _post(data: dict) -> dict:
    """One call to siteverify. Separate so tests can replace it."""
    global _http
    if _http is None:
        _http = httpx.AsyncClient(timeout=httpx.Timeout(6.0, connect=3.0))
    r = await _http.post(VERIFY_URL, data=data)
    r.raise_for_status()
    return r.json()


async def close() -> None:
    global _http
    if _http is not None:
        await _http.aclose()
        _http = None


def _refuse(message: str, reason: str, status: int = 403) -> HTTPException:
    # X-Human-Check tells the web app to run the widget again (failed) rather than show a dead end.
    return HTTPException(status, message, headers={"X-Human-Check": reason})


async def _first_use(token: str) -> bool:
    """Tokens are single use, but Cloudflare may accept two near-simultaneous uses. Remember each token for its
    5-minute life in Redis. Without Redis (development) or if Redis fails, rely on Cloudflare's own check."""
    r = ratelimit.client()
    if r is None or settings.turnstile_secret in TEST_SECRETS:  # test keys always hand out the same dummy token
        return True
    key = "ts:" + hashlib.sha256(token.encode()).hexdigest()[:40]
    try:
        return bool(await r.set(key, "1", nx=True, ex=310))
    except Exception as e:
        log.warning("turnstile replay guard skipped (%s)", e)
        return True


async def check(request: Request, action: str) -> None:
    if not enabled():
        return
    token = request.headers.get(HEADER, "")
    if not token:
        raise _refuse("Pemeriksaan anti-bot belum dijalankan. Muat ulang halaman, lalu coba lagi.", "required")
    if len(token) > MAX_TOKEN:
        raise _refuse("Token anti-bot tidak valid. Coba lagi.", "failed")
    if not await _first_use(token):
        raise _refuse("Token anti-bot sudah terpakai. Coba lagi.", "failed")
    data = {"secret": settings.turnstile_secret, "response": token,
            "remoteip": ratelimit.client_ip(request), "idempotency_key": str(uuid.uuid4())}
    try:
        result = await _post(data)
    except Exception as e:  # network trouble or a 5xx from Cloudflare: refuse rather than spend AI budget blindly
        log.warning("turnstile siteverify failed (%s)", e)
        raise _refuse("Pemeriksaan anti-bot sedang tidak bisa dihubungi. Coba lagi sebentar lagi.", "unavailable", 503)
    codes = result.get("error-codes") or []
    if not result.get("success"):
        log.info("turnstile refused action=%s codes=%s", action, codes)
        raise _refuse("Pemeriksaan anti-bot gagal. Coba lagi; kalau terus gagal, muat ulang halaman.", "failed")
    # Test keys leave out "action" and always answer hostname example.com; real keys return both.
    if "action" in result and result["action"] != action:
        log.warning("turnstile action mismatch: expected %s, got %s", action, result.get("action"))
        raise _refuse("Pemeriksaan anti-bot tidak cocok dengan tindakan ini. Coba lagi.", "failed")
    hosts = settings.turnstile_hostnames
    if hosts and result.get("hostname") not in hosts:
        log.warning("turnstile hostname %s not in %s", result.get("hostname"), hosts)
        raise _refuse("Pemeriksaan anti-bot berasal dari situs lain.", "failed")


def human(action: str):
    """FastAPI dependency: require a valid Turnstile token made for this action."""
    async def dependency(request: Request) -> None:
        await check(request, action)
    dependency.__name__ = f"human_{action}"
    return dependency
