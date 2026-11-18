"""Daily AI budget, the in-process rate-limit fallback when Redis is down, and mapping a chapter that gets deleted.

Redis-backed tests are skipped unless TEST_REDIS_URL is set (CI sets it).
"""
import asyncio
import os
import uuid

for name in ("ANTHROPIC_API_KEY", "LOCAL_BASE_URL", "OPENAI_API_KEY", "GEMINI_API_KEY",
             "BOBO_PROVIDER", "EVALUATOR_PROVIDER", "EXTRACTOR_PROVIDER"):
    os.environ[name] = ""
os.environ["STORE"] = "memory"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import budget, extract, llm, orchestrator, ratelimit  # noqa: E402
from app.config import Settings  # noqa: E402
from app.llm.registry import WithFallback  # noqa: E402
from app.main import app  # noqa: E402
from app.models import Chapter, EvaluationResult, Project  # noqa: E402
from app.store import MemoryStore  # noqa: E402

REDIS = os.getenv("TEST_REDIS_URL", "")
needs_redis = pytest.mark.skipif(not REDIS, reason="TEST_REDIS_URL not set")
SONNET = "anthropic:claude-sonnet-5-5"


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
def daily(monkeypatch):
    """Budget of $0.01 a day, a fresh day, no Redis."""
    s = Settings(ai_daily_budget_usd=0.01, redis_url="")
    monkeypatch.setattr(budget, "settings", s)
    monkeypatch.setattr(ratelimit, "settings", s)
    monkeypatch.setattr(ratelimit, "_client", None)
    day = f"test-{uuid.uuid4().hex[:8]}"
    monkeypatch.setattr(budget, "today", lambda: day)
    budget._spent.clear()
    yield s
    budget._spent.clear()
    llm.reset()


class Paid:
    label = SONNET

    async def text(self, *a, **k):
        return "Oke, aku catat."

    async def json(self, system, messages, schema):
        return EvaluationResult(verdicts=[], misconception="not_addressed")


class Local(Paid):
    label = "local:qwen3:8b"


# ---------------------------------------------------------------- prices
def test_prices_follow_the_published_rates():
    assert budget.price(SONNET, 1_000_000, 1_000_000) == pytest.approx(12.0)
    assert budget.price("anthropic:claude-haiku-5-5", 10_000, 10_000, 10_000, 10_000) == pytest.approx(0.00735)
    assert budget.price("anthropic:claude-haiku-5-5", 200_000, 0) == pytest.approx(0.1)  # long prompt: higher tier
    assert budget.price("local:qwen3:8b", 10**9, 10**9) == 0
    assert budget.price("gemini:gemini-3.8-flash", 1_000_000, 1_000_000) == pytest.approx(12.0)  # AI_PRICE_OTHER 2,10


def test_every_model_call_is_priced_and_counted(daily):
    with llm.collect_usage() as rows:
        from app.llm.usage import record

        record("anthropic:claude-haiku-5-5", 1000, 100)
        record("local:qwen3:8b", 5000, 500)
    assert rows[0]["usd"] == pytest.approx(0.00015) and rows[1]["usd"] == 0
    assert budget.spent_today() == pytest.approx(0.00015)
    assert budget.state() == "ok"


# ---------------------------------------------------------------- switching off
@pytest.mark.anyio
async def test_used_up_budget_switches_paid_models_off_until_the_next_day(daily, monkeypatch):
    llm.override("evaluator", Paid())
    llm.override("bobo", WithFallback(Local(), Paid(), timeout=5))
    assert llm.provider_for("evaluator").label == SONNET

    budget.charge(SONNET, 5_000, 0)  # $0.01: today's budget is used up
    assert budget.exhausted() and budget.state() == "exhausted"
    assert llm.provider_for("evaluator") is None  # offline mode
    assert llm.provider_for("bobo").label == "local:qwen3:8b"  # the local model is free; its paid fallback is dropped

    store = MemoryStore()
    state = await orchestrator.start(store, "binary-search", 4, owner="test-owner-aaaaaaaa")
    out = await orchestrator.run_turn(store, state.id, "Binary search hanya bisa dipakai kalau array sudah terurut.")
    assert out.offline is True and out.bobo  # no error for the student
    assert TestClient(app).get("/api/health").json()["ai_budget"] == "exhausted"

    monkeypatch.setattr(budget, "today", lambda: "another-day")
    assert not budget.exhausted() and llm.provider_for("evaluator").label == SONNET


def test_no_budget_means_no_limit(monkeypatch):
    monkeypatch.setattr(budget, "settings", Settings(ai_daily_budget_usd=0))
    budget._spent.clear()
    budget.charge(SONNET, 10_000_000, 1_000_000)
    assert not budget.exhausted() and budget.state() == "off"
    budget._spent.clear()


@needs_redis
@pytest.mark.anyio
async def test_spend_is_shared_through_redis(daily, monkeypatch):
    s = Settings(ai_daily_budget_usd=0.01, redis_url=REDIS)
    monkeypatch.setattr(budget, "settings", s)
    monkeypatch.setattr(ratelimit, "settings", s)
    monkeypatch.setattr(ratelimit, "_client", None)
    budget.charge(SONNET, 3_000, 0)  # $0.006
    await asyncio.gather(*list(budget._tasks))
    budget._spent.clear()  # another API process, or a restart
    assert budget.spent_today() == 0
    await budget.refresh()
    assert budget.spent_today() == pytest.approx(0.006) and not budget.exhausted()
    budget.charge(SONNET, 2_000, 0)
    await asyncio.gather(*list(budget._tasks))
    assert budget.exhausted()
    await ratelimit.client().delete(budget._key(budget.today()))
    await ratelimit.close()


# ---------------------------------------------------------------- Redis down
@pytest.mark.anyio
async def test_rate_limit_still_counts_when_redis_is_down(monkeypatch):
    from fastapi import HTTPException

    class Down:
        def pipeline(self, **k):
            raise ConnectionError("redis is down")

    monkeypatch.setattr(ratelimit, "_client", Down())
    monkeypatch.setattr(ratelimit, "settings", Settings(redis_url="redis://nowhere"))
    key = uuid.uuid4().hex
    for _ in range(3):
        await ratelimit.hit("turn", key, limit=3, window_seconds=60)
    with pytest.raises(HTTPException) as err:
        await ratelimit.hit("turn", key, limit=3, window_seconds=60)
    assert err.value.status_code == 429


# ---------------------------------------------------------------- mapping a deleted chapter
@pytest.mark.anyio
async def test_mapping_does_not_bring_back_a_deleted_chapter():
    store = MemoryStore()
    p = Project(id="p" * 16, owner="owner-abcdefghijklmnop", title="Kalkulus")
    await store.save_project(p)
    ch = Chapter(id="c" * 16, project_id=p.id, position=0, title="Limit", status="mapping", steps=extract.fresh_steps())
    await store.save_chapter(ch)
    started, release = asyncio.Event(), asyncio.Event()

    class Slow:
        label = SONNET

        async def json(self, system, messages, schema):
            started.set()
            await release.wait()
            raise llm.LLMError("too late anyway")

    llm.override("extractor", Slow())
    try:
        job = asyncio.create_task(extract.run(store, ch.id, extract.read_text("Limit fungsi. " * 50, "catatan")))
        await started.wait()
        await store.delete_chapter(ch.id)  # the student deletes the chapter while the AI is still mapping it
        release.set()
        await job
    finally:
        llm.reset()
    assert await store.get_chapter(ch.id) is None
    assert await store.list_chapters(p.id) == []
