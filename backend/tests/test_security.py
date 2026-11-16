"""Abuse protection: rate limits per browser and per IP, the IP the API trusts, and the anti-bot check.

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


def fresh_ip() -> str:
    """Rate-limit counters live an hour in Redis, so every test needs an address nobody used in earlier runs."""
    n = uuid.uuid4().int
    return f"100.{(n >> 16) % 256}.{(n >> 8) % 256}.{n % 254 + 1}"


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
    ip = fresh_ip()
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
    with TestClient(app, client=(fresh_ip(), 50000)) as other:
        assert other.post("/api/sessions", json=start, headers=browser()).status_code == 200


@needs_redis
def test_material_uploads_are_rate_limited(monkeypatch):
    monkeypatch.setattr(ratelimit, "settings", Settings(redis_url=REDIS, rate_uploads_per_hour=1, rate_ip_factor=1))
    monkeypatch.setattr(ratelimit, "_client", None)
    h = browser()
    text = {"text": "Limit fungsi adalah nilai yang didekati f(x) ketika x mendekati suatu titik. " * 8}
    with TestClient(app, client=(fresh_ip(), 50000)) as client:
        project = client.post("/api/projects", json={"title": "Kalkulus", "chapters": ["Limit"]}, headers=h).json()
        cid = project["chapters"][0]["id"]
        assert client.post(f"/api/chapters/{cid}/material", data=text, headers=h).status_code == 202
        assert client.post(f"/api/chapters/{cid}/material", data=text, headers=h).status_code == 429
        assert client.post(f"/api/chapters/{cid}/remap", headers=h).status_code == 429


# ---------------------------------------------------------------- Turnstile (anti-bot)
from app import turnstile  # noqa: E402

PROJECT = {"title": "Kalkulus", "chapters": ["Limit"]}


class Siteverify:
    """Stands in for Cloudflare's siteverify and records what the API sent."""

    def __init__(self, **answer):
        self.answer = {"success": True, "hostname": "app.ajarin.test", "action": "create_project", **answer}
        self.calls = []
        self.fail = None

    async def __call__(self, data):
        self.calls.append(data)
        if self.fail:
            raise self.fail
        return dict(self.answer)


@pytest.fixture
def cf(monkeypatch):
    monkeypatch.setattr(turnstile, "settings", Settings(
        turnstile_secret="0x4AAAAAAA-secret", turnstile_site_key="0x4AAAAAAA-site",
        turnstile_hostnames=["app.ajarin.test"], redis_url=""))
    fake = Siteverify()
    monkeypatch.setattr(turnstile, "_post", fake)
    return fake


def test_turnstile_is_off_without_a_secret():
    with TestClient(app) as client:
        assert client.post("/api/projects", json=PROJECT, headers=browser()).status_code == 201
        assert client.get("/api/config").json() == {"turnstile_site_key": ""}
        assert client.get("/api/health").json()["turnstile"] is False


def test_expensive_actions_need_a_token_and_cloudflare_says_yes(cf):
    with TestClient(app, client=("203.0.113.9", 4000)) as client:
        assert client.get("/api/config").json() == {"turnstile_site_key": "0x4AAAAAAA-site"}
        r = client.post("/api/projects", json=PROJECT, headers=browser())
        assert r.status_code == 403 and r.headers["X-Human-Check"] == "required"
        assert cf.calls == []  # no token: Cloudflare is not even asked

        r = client.post("/api/projects", json=PROJECT, headers={**browser(), "X-Turnstile-Token": "tok-1"})
        assert r.status_code == 201, r.text
        sent = cf.calls[-1]
        assert sent["secret"] == "0x4AAAAAAA-secret" and sent["response"] == "tok-1"
        assert sent["remoteip"] == "203.0.113.9" and len(sent["idempotency_key"]) == 36


@pytest.mark.parametrize("answer, status, reason", [
    ({"success": False, "error-codes": ["invalid-input-response"]}, 403, "failed"),
    ({"action": "upload"}, 403, "failed"),            # a token made for another action
    ({"hostname": "evil.example"}, 403, "failed"),    # a token made on another site
])
def test_wrong_tokens_are_refused(cf, answer, status, reason):
    cf.answer.update(answer)
    with TestClient(app) as client:
        r = client.post("/api/projects", json=PROJECT, headers={**browser(), "X-Turnstile-Token": "tok"})
    assert r.status_code == status and r.headers["X-Human-Check"] == reason


def test_cloudflare_unreachable_means_try_again_not_free_pass(cf):
    cf.fail = RuntimeError("timeout")
    with TestClient(app) as client:
        r = client.post("/api/projects", json=PROJECT, headers={**browser(), "X-Turnstile-Token": "tok"})
    assert r.status_code == 503 and r.headers["X-Human-Check"] == "unavailable"


def test_each_protected_route_asks_for_its_own_action(cf):
    """Starting a session checks for a start_session token; the turns themselves need none."""
    cf.answer["action"] = "start_session"
    with TestClient(app) as client:
        h = browser()
        r = client.post("/api/sessions", json={"topic_id": "binary-search", "confidence": 4}, headers=h)
        assert r.status_code == 403
        r = client.post("/api/sessions", json={"topic_id": "binary-search", "confidence": 4},
                        headers={**h, "X-Turnstile-Token": "tok"})
        assert r.status_code == 200
        sid = r.json()["state"]["id"]
        assert client.post(f"/api/sessions/{sid}/turns", json={"text": "Halo Bobo"}, headers=h).status_code == 200


@needs_redis
def test_a_token_works_once(cf, monkeypatch):
    monkeypatch.setattr(ratelimit, "settings", Settings(redis_url=REDIS))
    monkeypatch.setattr(ratelimit, "_client", None)
    token = f"tok-{uuid.uuid4()}"
    with TestClient(app) as client:
        h = {**browser(), "X-Turnstile-Token": token}
        assert client.post("/api/projects", json=PROJECT, headers=h).status_code == 201
        r = client.post("/api/projects", json=PROJECT, headers=h)
        assert r.status_code == 403 and r.headers["X-Human-Check"] == "failed"
    assert len(cf.calls) == 1


def test_production_refuses_cloudflare_test_keys():
    s = Settings(turnstile_secret="1x0000000000000000000000000000000AA", turnstile_site_key="1x00000000000000000000AA")
    assert any("test key" in p for p in s.production_problems())
    half = Settings(turnstile_secret="0x4AAA-secret", turnstile_site_key="")
    assert any("TURNSTILE_SITE_KEY" in p for p in half.production_problems())


# ---------------------------------------------------------------- sessions belong to the browser that started them
def test_a_session_link_is_not_enough_to_read_or_play_it():
    start = {"topic_id": "binary-search", "confidence": 4}
    with TestClient(app) as client:
        mine, other = browser(), browser()
        sid = client.post("/api/sessions", json=start, headers=mine).json()["state"]["id"]
        say = {"text": "Binary search membagi dua daftar yang sudah urut."}
        assert client.post(f"/api/sessions/{sid}/turns", json=say, headers=mine).status_code == 200
        for method, path, body in [
            ("get", f"/api/sessions/{sid}", None),
            ("get", f"/api/sessions/{sid}/report", None),
            ("get", f"/api/sessions/{sid}/transfer-question", None),
            ("post", f"/api/sessions/{sid}/turns", say),
            ("post", f"/api/sessions/{sid}/transfer", {"answer": 0}),
            ("post", f"/api/sessions/{sid}/review/finish", None),
        ]:
            r = getattr(client, method)(path, headers=other, **({"json": body} if body else {}))
            assert r.status_code == 404, (path, r.status_code)       # same answer as a session that does not exist
            assert client.get(f"/api/sessions/{sid}", headers=mine).status_code == 200
        # No browser id at all is refused outright.
        assert client.get(f"/api/sessions/{sid}").status_code == 400
        # Nothing the stranger tried changed the session.
        assert client.get(f"/api/sessions/{sid}", headers=mine).json()["state"]["turns"] == 1


# ---------------------------------------------------------------- one turn = one pair of AI calls
import asyncio  # noqa: E402

from app import llm, orchestrator  # noqa: E402
from app.agents import bobo, evaluator  # noqa: E402
from app.deps import store as app_store  # noqa: E402
from app.models import EvaluationResult  # noqa: E402
from app.store import Conflict  # noqa: E402


def test_parallel_turns_buy_only_one_pair_of_ai_calls(monkeypatch):
    calls = {"evaluator": 0, "bobo": 0}

    async def slow_evaluate(provider, topic, state, text):
        calls["evaluator"] += 1
        await asyncio.sleep(0.2)
        return evaluator.clean(topic, EvaluationResult(verdicts=[], misconception="not_addressed"), text)

    async def slow_respond(provider, topic, state, text):
        calls["bobo"] += 1
        await asyncio.sleep(0.2)
        return "Hmm, aku masih bingung."

    monkeypatch.setattr(llm, "provider_for", lambda role: object())
    monkeypatch.setattr(evaluator, "evaluate", slow_evaluate)
    monkeypatch.setattr(bobo, "respond", slow_respond)

    async def scenario():
        state = await orchestrator.start(app_store, "binary-search", 4, owner="turn-race-owner-aaaa")
        results = await asyncio.gather(
            *[orchestrator.run_turn(app_store, state.id, "Binary search membagi dua daftar.") for _ in range(8)],
            return_exceptions=True)
        ok = [r for r in results if not isinstance(r, BaseException)]
        refused = [r for r in results if isinstance(r, (orchestrator.SessionError, Conflict))]
        assert len(ok) == 1 and len(refused) == 7, results
        after = await app_store.get(state.id)
        assert after.turns == 1 and after.busy_until is None
        # Right after the claim is released the next turn is allowed.
        await orchestrator.run_turn(app_store, state.id, "Lalu dia cek elemen tengah.")
        # A request that dies mid-way (client gone, server shutting down) gives the session back at once
        # instead of locking it for 90 seconds.
        task = asyncio.create_task(orchestrator.run_turn(app_store, state.id, "Terus apa?"))
        await asyncio.sleep(0.05)
        assert (await app_store.get(state.id)).busy_until is not None
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert (await app_store.get(state.id)).busy_until is None

    asyncio.run(scenario())
    assert calls == {"evaluator": 3, "bobo": 3}


def test_transfer_waits_for_a_turn_in_flight():
    async def scenario():
        state = await orchestrator.start(app_store, "binary-search", 4, owner="turn-lock-owner-aaaa")
        state.turns = 1
        state.busy_until = orchestrator.now() + orchestrator.TURN_LOCK
        await app_store.save(state, state.version)
        with pytest.raises(orchestrator.SessionError):
            await orchestrator.answer_transfer(app_store, state.id, 0)
        # A claim left behind by a dead request expires by itself.
        state = await app_store.get(state.id)
        state.busy_until = orchestrator.now() - orchestrator.TURN_LOCK
        await app_store.save(state, state.version)
        assert (await orchestrator.answer_transfer(app_store, state.id, 0))["answer"] is not None

    asyncio.run(scenario())


# ---------------------------------------------------------------- concept maps have ceilings
from test_projects import ME as PROJECT_ME  # noqa: E402
from test_projects import client as projects_client  # noqa: E402
from test_projects import new_project, upload_text  # noqa: E402


def _mapped_chapter():
    cid = new_project(["Limit"])["chapters"][0]["id"]
    return cid, upload_text(cid)["chapter"]["map"]


def test_oversized_map_fields_are_refused_before_anything_is_stored():
    cid, mp = _mapped_chapter()
    put = lambda m: projects_client.put(f"/api/chapters/{cid}/map", json={"map": m}, headers=PROJECT_ME)  # noqa: E731
    assert put(mp).status_code == 200

    def broken(change):
        m = {**mp, "concepts": [dict(c) for c in mp["concepts"]], "transfer": dict(mp["transfer"])}
        change(m)
        return put(m).status_code

    assert broken(lambda m: m["concepts"][0].update(explanation="x" * 2001)) == 422
    assert broken(lambda m: m["concepts"][0].update(keywords=["kata"] * 13)) == 422
    assert broken(lambda m: m["concepts"][0].update(keywords=["k" * 61])) == 422
    assert broken(lambda m: m["concepts"][0].update(sources=[{"page": 1, "quote": "q"}] * 7)) == 422
    assert broken(lambda m: m["concepts"][0].update(sources=[{"page": 1, "quote": "q" * 401}])) == 422
    assert broken(lambda m: m.update(summary="s" * 2001)) == 422
    assert broken(lambda m: m.update(title="t" * 201)) == 422
    assert broken(lambda m: m.update(warnings=["w"] * 11)) == 422
    assert broken(lambda m: m.update(misconceptions=[mp["misconceptions"][0]] * 7)) == 422
    assert broken(lambda m: m["transfer"].update(explanation="e" * 1001)) == 422
    assert broken(lambda m: m["transfer"].update(options=["o" * 301, "b"])) == 422
    assert broken(lambda m: m["concepts"][0].update(id="k" * 21)) == 422
    # A map at the ceilings is still accepted: ordinary editing never meets these limits.
    fat = {**mp, "concepts": [dict(c, explanation="x" * 2000, keywords=["k" * 60] * 12) for c in mp["concepts"]]}
    assert put(fat).status_code == 200


def test_a_chapter_keeps_at_most_30_map_versions_and_only_approves_with_a_map():
    cid, mp = _mapped_chapter()
    approve = lambda: projects_client.post(f"/api/chapters/{cid}/map/approve", json={}, headers=PROJECT_ME)  # noqa: E731
    assert [approve().status_code for _ in range(30)] == [200] * 30
    r = approve()
    assert r.status_code == 409 and "30 versi" in r.json()["detail"]
    versions = projects_client.get(f"/api/chapters/{cid}", headers=PROJECT_ME).json()["versions"]
    assert len(versions) == 30
    # A chapter that has no map yet cannot be approved, whatever body is sent.
    empty = new_project(["Kosong"])["chapters"][0]["id"]
    assert projects_client.post(f"/api/chapters/{empty}/map/approve", json={"map": mp}, headers=PROJECT_ME).status_code == 409


@needs_redis
def test_saving_and_approving_maps_is_rate_limited(monkeypatch):
    monkeypatch.setattr(ratelimit, "settings", Settings(redis_url=REDIS, rate_edits_per_hour=4, rate_ip_factor=50))
    monkeypatch.setattr(ratelimit, "_client", None)
    with TestClient(app, client=(fresh_ip(), 50000)) as c:
        h = browser()
        pid = c.post("/api/projects", json={"title": "K", "chapters": ["Limit"]}, headers=h).json()["chapters"][0]["id"]
        text = {"text": "Limit fungsi adalah nilai yang didekati f(x) ketika x mendekati titik c. " * 8}
        c.post(f"/api/chapters/{pid}/material", data=text, headers=h)
        mp = c.get(f"/api/chapters/{pid}", headers=h).json()["chapter"]["map"]
        codes = [c.put(f"/api/chapters/{pid}/map", json={"map": mp}, headers=h).status_code for _ in range(4)]  # creating the project was the 1st edit
        assert codes == [200, 200, 200, 429]
        assert c.post(f"/api/chapters/{pid}/map/approve", json={}, headers=h).status_code == 429


def test_oversized_json_bodies_are_refused_at_once():
    with TestClient(app) as c:
        h = {**browser(), "Content-Type": "application/json"}
        big = '{"title": "' + "x" * 1_100_000 + '", "chapters": []}'
        r = c.post("/api/projects", content=big, headers=h)
        assert r.status_code == 413 and r.json()["detail"] == "Isian terlalu besar."
        # Uploads keep their own, larger cap (checked in extract.py), so the middleware leaves them alone.
        r = c.post("/api/chapters/abc/material", data={"text": "x" * 1_100_000}, headers=browser())
        assert r.status_code != 413


# ---------------------------------------------------------------- PDF parsing must not block the event loop
def test_pdf_parsing_runs_in_a_thread(monkeypatch):
    from app import extract
    seen = {}
    real = extract.read_pdf

    def spy(data, name):
        try:
            asyncio.get_running_loop()
            seen["on_event_loop"] = True    # the parser would block every other request
        except RuntimeError:
            seen["on_event_loop"] = False   # a worker thread has no running loop
        return real(data, name)

    monkeypatch.setattr(extract, "read_pdf", spy)
    from test_projects import make_pdf
    pdf = make_pdf(["Limit fungsi adalah nilai yang didekati f(x) ketika x mendekati titik c. " * 3,
                    "Limit ada jika limit kiri sama dengan limit kanan. Fungsi kontinu jika nilainya sama dengan limitnya."])
    cid = new_project(["Limit"])["chapters"][0]["id"]
    r = projects_client.post(f"/api/chapters/{cid}/material", files={"file": ("a.pdf", pdf, "application/pdf")},
                             headers=PROJECT_ME)
    assert r.status_code == 202, r.text
    assert seen == {"on_event_loop": False}


# ---------------------------------------------------------------- the browser id is never stored
def test_only_a_hash_of_the_browser_id_is_stored():
    from app.identity import owner_of
    raw = "raw-browser-id-" + uuid.uuid4().hex[:16]
    with TestClient(app) as c:
        pid = c.post("/api/projects", json={"title": "Rahasia", "chapters": ["a"]}, headers={"X-Ajarin-Client": raw}).json()["project"]["id"]
        sid = c.post("/api/sessions", json={"topic_id": "binary-search", "confidence": 4}, headers={"X-Ajarin-Client": raw}).json()["state"]["id"]

        async def stored():
            return (await app_store.get_project(pid)).owner, (await app_store.get(sid)).owner
        project_owner, session_owner = asyncio.run(stored())
    assert project_owner == session_owner == owner_of(raw)
    assert raw not in project_owner and project_owner.startswith("b_") and len(project_owner) == 42
    assert owner_of("short") is None and owner_of("") is None and owner_of("bad id with spaces!!") is None
