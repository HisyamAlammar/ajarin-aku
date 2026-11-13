"""Abuse protection: rate limits per browser and per IP, and the IP the API trusts.

Redis-backed tests are skipped unless TEST_REDIS_URL is set (CI sets it).
"""
import os
import uuid

for name in ("ANTHROPIC_API_KEY", "LOCAL_BASE_URL", "OPENAI_API_KEY", "GEMINI_API_KEY",
             "BOBO_PROVIDER", "EVALUATOR_PROVIDER", "EXTRACTOR_PROVIDER"):
    os.environ[name] = ""
os.environ["STORE"] = "memory"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import ratelimit  # noqa: E402
from app.config import Settings  # noqa: E402
from app.main import app  # noqa: E402

REDIS = os.getenv("TEST_REDIS_URL", "")
needs_redis = pytest.mark.skipif(not REDIS, reason="TEST_REDIS_URL not set")


def browser() -> dict:
    return {"X-Ajarin-Client": uuid.uuid4().hex}


# ---------------------------------------------------------------- rate limits
def test_ipv6_is_counted_per_64_and_ipv4_as_is():
    assert ratelimit.ip_key("2001:db8:1:2:aaaa::1") == ratelimit.ip_key("2001:db8:1:2:ffff::9") == "2001:db8:1:2::/64"
    assert ratelimit.ip_key("2001:db8:1:3::1") != ratelimit.ip_key("2001:db8:1:2::1")
    assert ratelimit.ip_key("203.0.113.7") == "203.0.113.7"
    assert ratelimit.ip_key("::ffff:203.0.113.7") == "203.0.113.7"
    assert ratelimit.ip_key("not an ip") == "not an ip"


@pytest.fixture
def limits(monkeypatch):
    """Redis limits of 2 sessions per hour per browser, and 3x that per IP."""
    monkeypatch.setattr(ratelimit, "settings", Settings(redis_url=REDIS, rate_sessions_per_hour=2, rate_ip_factor=3))
    monkeypatch.setattr(ratelimit, "_client", None)
    yield
    ratelimit._client = None


@needs_redis
def test_each_browser_has_its_own_quota_under_a_shared_ip_ceiling(limits):
    ip = f"198.51.100.{uuid.uuid4().int % 250}"
    start = {"topic_id": "binary-search", "confidence": 4}
    with TestClient(app, client=(ip, 50000)) as client:
        a, b = browser(), browser()
        assert [client.post("/api/sessions", json=start, headers=a).status_code for _ in range(3)] == [200, 200, 429]
        # A classmate behind the same campus address still gets their own quota...
        assert [client.post("/api/sessions", json=start, headers=b).status_code for _ in range(2)] == [200, 200]
        # ...until the address as a whole has made 3 x 2 attempts (refused ones count too), whatever browser id is sent.
        assert client.post("/api/sessions", json=start, headers=browser()).status_code == 200
        r = client.post("/api/sessions", json=start, headers=browser())
        assert r.status_code == 429 and "Retry-After" in r.headers
    # Another address is not affected.
    with TestClient(app, client=(f"192.0.2.{uuid.uuid4().int % 250}", 50000)) as other:
        assert other.post("/api/sessions", json=start, headers=browser()).status_code == 200


@needs_redis
def test_material_uploads_are_rate_limited(monkeypatch):
    monkeypatch.setattr(ratelimit, "settings", Settings(redis_url=REDIS, rate_uploads_per_hour=1, rate_ip_factor=1))
    monkeypatch.setattr(ratelimit, "_client", None)
    h = browser()
    text = {"text": "Limit fungsi adalah nilai yang didekati f(x) ketika x mendekati suatu titik. " * 8}
    with TestClient(app, client=(f"203.0.113.{uuid.uuid4().int % 250}", 50000)) as client:
        project = client.post("/api/projects", json={"title": "Kalkulus", "chapters": ["Limit"]}, headers=h).json()
        cid = project["chapters"][0]["id"]
        assert client.post(f"/api/chapters/{cid}/material", data=text, headers=h).status_code == 202
        assert client.post(f"/api/chapters/{cid}/material", data=text, headers=h).status_code == 429
        assert client.post(f"/api/chapters/{cid}/remap", headers=h).status_code == 429

