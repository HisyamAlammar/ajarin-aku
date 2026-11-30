"""B-1: how many turns of a session were graded by the keyword rules instead of the AI evaluator.

The count is stored per session so the report can say "graded by keyword rules" truthfully after a reload,
even when the AI was only partly available (budget used up mid-session). It never changes the grading.
"""
import os

for name in ("ANTHROPIC_API_KEY", "LOCAL_BASE_URL", "OPENAI_API_KEY", "GEMINI_API_KEY",
             "BOBO_PROVIDER", "EVALUATOR_PROVIDER", "EXTRACTOR_PROVIDER"):
    os.environ[name] = ""
os.environ["STORE"] = "memory"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import llm, orchestrator  # noqa: E402
from app.main import app  # noqa: E402
from app.models import ConceptVerdict, EvaluationResult, SessionState  # noqa: E402
from app.projects import session_summary  # noqa: E402

OWNER = "test-owner-offline-turns"
client = TestClient(app, headers={"X-Ajarin-Client": OWNER})


class FakeEvaluator:
    label = "fake:evaluator"

    async def json(self, system, messages, schema):
        return EvaluationResult(
            verdicts=[ConceptVerdict(concept_id="mid", verdict="correct", evidence_quote="", note="ok")],
            misconception="not_addressed",
        )


def test_offline_session_counts_every_turn():
    s = client.post("/api/sessions", json={"topic_id": "binary-search", "confidence": 4}).json()
    assert s["state"]["offline_turns"] is None  # nothing graded yet
    sid = s["state"]["id"]
    out = client.post(f"/api/sessions/{sid}/turns", json={"text": "Kita mulai dari elemen tengah array."}).json()
    assert out["offline"] is True and out["state"]["offline_turns"] == 1
    out = client.post(f"/api/sessions/{sid}/turns", json={"text": "Binary search hanya untuk array terurut."}).json()
    assert out["state"]["turns"] == 2 and out["state"]["offline_turns"] == 2
    assert client.get(f"/api/sessions/{sid}").json()["state"]["offline_turns"] == 2  # survives a reload
    client.post(f"/api/sessions/{sid}/transfer", json={"answer": 3})
    rep = client.get(f"/api/sessions/{sid}/report").json()
    assert rep["offline_turns"] == 2 and rep["turns"] == 2


@pytest.mark.anyio
async def test_ai_turns_count_zero_and_mixed_sessions_count_only_rule_turns():
    from app.main import store

    state = await orchestrator.start(store, "binary-search", 4, owner=OWNER)
    llm.override("evaluator", FakeEvaluator())
    try:
        out = await orchestrator.run_turn(store, state.id, "Kita mulai dari tengah array.")
    finally:
        llm.reset()
    assert out.offline is False and out.state.offline_turns == 0
    # the AI goes away mid-session (e.g. budget used up): only the rule-graded turn is counted
    out = await orchestrator.run_turn(store, state.id, "Lalu buang separuh data.")
    assert out.offline is True and out.state.turns == 2 and out.state.offline_turns == 1
    saved = await store.get(state.id)
    assert saved.offline_turns == 1
    assert session_summary(saved)["offline_turns"] == 1


@pytest.mark.anyio
async def test_failed_evaluator_turn_is_not_counted():
    class Broken:
        label = "broken"

        async def json(self, *a, **k):
            raise llm.LLMError("down")

    from app.main import store

    state = await orchestrator.start(store, "binary-search", 4, owner=OWNER)
    llm.override("evaluator", Broken())
    try:
        with pytest.raises(orchestrator.SessionError):
            await orchestrator.run_turn(store, state.id, "Kita mulai dari tengah array.")
    finally:
        llm.reset()
    saved = await store.get(state.id)
    assert saved.turns == 0 and saved.offline_turns is None


def test_sessions_saved_before_the_field_stay_unknown():
    old = SessionState.model_validate({"id": "old1", "topic_id": "binary-search", "confidence": 4,
                                       "status": {"sorted": "misconception"}, "turns": 3})
    assert old.offline_turns is None  # unknown, not "zero": the frontend then falls back to the server mode
    assert session_summary(old)["offline_turns"] is None
