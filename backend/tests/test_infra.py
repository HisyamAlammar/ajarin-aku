"""PostgreSQL store, Redis rate limit and production checks.

The database tests need a real PostgreSQL and Redis; they are skipped unless these are set:
    TEST_DATABASE_URL=postgresql://user:pass@localhost:5432/test_db
    TEST_REDIS_URL=redis://localhost:6379/15
CI starts both as services (see .github/workflows/ci.yml).
"""
import os
import uuid

import pytest

from app import orchestrator, ratelimit
from app.config import AgentConfig, Settings
from app.store import Conflict, PostgresStore

pytestmark = pytest.mark.anyio
DB = os.getenv("TEST_DATABASE_URL", "")
REDIS = os.getenv("TEST_REDIS_URL", "")
needs_db = pytest.mark.skipif(not DB, reason="TEST_DATABASE_URL not set")
needs_redis = pytest.mark.skipif(not REDIS, reason="TEST_REDIS_URL not set")


@pytest.fixture
def anyio_backend():
    return "asyncio"


@pytest.fixture
async def pg():
    store = PostgresStore(DB)
    pool = await store.pool()
    await pool.execute("TRUNCATE sessions CASCADE")
    yield store
    await store.close()


@needs_db
async def test_postgres_session_roundtrip_and_turn_log(pg):
    state = await orchestrator.start(pg, "binary-search", 5, owner="test-owner-aaaaaaaa")
    out = await orchestrator.run_turn(pg, state.id, "Binary search hanya bisa dipakai kalau array sudah terurut.")
    assert out.state.status["sorted"] == "understood"
    again = await pg.get(state.id)
    assert again.version == 2 and again.turns == 1  # one save claims the turn, one stores it and again.history[-1].role == "bobo"
    pool = await pg.pool()
    record = await pool.fetchval("SELECT record FROM turns WHERE session_id = $1 AND number = 1", state.id)
    assert '"offline": true' in record and '"usage": []' in record


@needs_db
async def test_postgres_refuses_stale_save(pg):
    state = await orchestrator.start(pg, "binary-search", 5, owner="test-owner-aaaaaaaa")
    first = await pg.get(state.id)
    second = await pg.get(state.id)
    await pg.save(first, expected_version=0)
    with pytest.raises(Conflict):
        await pg.save(second, expected_version=0)
    assert (await pg.get(state.id)).version == 1


@needs_db
async def test_postgres_missing_session_and_ping(pg):
    assert await pg.get(str(uuid.uuid4())) is None
    assert await pg.ping() is True


@needs_db
async def test_migrations_run_once(pg):
    from app.db import migrate

    assert await migrate(await pg.pool()) == []  # already applied by the fixture


@needs_redis
async def test_rate_limit_blocks_after_the_limit(monkeypatch):
    from fastapi import HTTPException

    monkeypatch.setattr(ratelimit, "settings", Settings(redis_url=REDIS))
    monkeypatch.setattr(ratelimit, "_client", None)
    key = f"test-{uuid.uuid4()}"
    for _ in range(3):
        await ratelimit.hit("turn", key, limit=3, window_seconds=60)
    with pytest.raises(HTTPException) as err:
        await ratelimit.hit("turn", key, limit=3, window_seconds=60)
    assert err.value.status_code == 429 and "Retry-After" in err.value.headers
    assert await ratelimit.ping() is True
    await ratelimit.close()


async def test_rate_limit_is_off_without_redis(monkeypatch):
    monkeypatch.setattr(ratelimit, "settings", Settings(redis_url=""))
    monkeypatch.setattr(ratelimit, "_client", None)
    for _ in range(50):
        await ratelimit.hit("turn", "x", limit=1, window_seconds=60)
    assert await ratelimit.ping() is None


def test_production_lists_what_is_missing():
    agents = {a: AgentConfig() for a in ("bobo", "evaluator", "extractor")}
    bare = Settings(app_env="production", database_url="", store="memory", redis_url="", anthropic_api_key="",
                    gemini_api_key="", openai_api_key="", local_base_url="", agents=agents)
    problems = " | ".join(bare.production_problems())
    assert "DATABASE_URL" in problems and "REDIS_URL" in problems and "AI key" in problems
    assert "TURNSTILE_SECRET_KEY is empty" in problems and "ALLOWED_ORIGINS still lists localhost" in problems
    ready = Settings(app_env="production", database_url="postgresql://x", store="postgres", redis_url="redis://r",
                     anthropic_api_key="k", agents=agents, turnstile_secret="0x4AAA-secret",
                     turnstile_site_key="0x4AAA-site", turnstile_hostnames=["app.ajarin.test"],
                     allowed_origins=["https://app.ajarin.test"])
    assert ready.production_problems() == []
    # Secret without a hostname, or Turnstile left off on purpose:
    no_host = Settings(**{**ready.__dict__, "turnstile_hostnames": []})
    assert any("TURNSTILE_HOSTNAMES" in p for p in no_host.production_problems())
    optional = Settings(**{**ready.__dict__, "turnstile_secret": "", "turnstile_site_key": "", "turnstile_optional": True})
    assert optional.production_problems() == []


@needs_db
async def test_postgres_projects_chapters_versions_and_cascade(pg):
    from app.models import Chapter, MapConcept, MapVersion, MaterialMap, Project, TransferQuestion

    pool = await pg.pool()
    await pool.execute("TRUNCATE projects CASCADE")
    p = Project(id=uuid.uuid4().hex[:16], owner="owner-abcdefghijklmnop", title="Kalkulus I")
    await pg.save_project(p)
    ch = Chapter(id=uuid.uuid4().hex[:16], project_id=p.id, position=0, title="Limit")
    await pg.save_chapter(ch)
    await pg.set_material_text(ch.id, "[hal. 1]\nLimit fungsi ...")
    mp = MaterialMap(title="Limit", concepts=[MapConcept(id="k1", label="Limit", short="Limit", criterion="c")],
                     transfer=TransferQuestion(question="q", options=["a", "b"], answer=1))
    await pg.add_map_version(MapVersion(chapter_id=ch.id, version=1, map=mp))
    ch.title, ch.status, ch.map, ch.map_version = "Limit fungsi", "ready", mp, 1
    await pg.save_chapter(ch)

    assert [x.title for x in await pg.list_projects("owner-abcdefghijklmnop")] == ["Kalkulus I"]
    assert (await pg.get_chapter(ch.id)).title == "Limit fungsi"
    assert await pg.get_material_text(ch.id) == "[hal. 1]\nLimit fungsi ..."
    versions = await pg.list_map_versions(ch.id)
    assert versions[0].version == 1 and versions[0].map.transfer.answer == 1

    state = orchestrator.new_state(orchestrator.get_topic("binary-search"), 4)
    state.chapter_id, state.owner = ch.id, p.owner
    await pg.create(state)
    assert [s.id for s in await pg.list_sessions(ch.id)] == [state.id]

    await pg.delete_project(p.id)  # chapters, versions and sessions go with it
    assert await pg.get_chapter(ch.id) is None and await pg.list_map_versions(ch.id) == []
    assert await pg.get(state.id) is None


@needs_db
async def test_postgres_keeps_review_sessions(pg):
    topic = dict(orchestrator.get_topic("binary-search"), kind="review", max_turns=8)
    state = await orchestrator.start_review(pg, topic, owner="o" * 16, project_id="p", chapter_id=None, map_version=1)
    await orchestrator.run_turn(pg, state.id, "Binary search hanya bisa dipakai kalau array sudah terurut.")
    done = await orchestrator.finish_review(pg, state.id)
    again = await pg.get(state.id)
    assert again.kind == "review" and again.review_ok is done.review_ok is False and again.ended_at is not None
    assert orchestrator.max_turns(again.topic) == 8
