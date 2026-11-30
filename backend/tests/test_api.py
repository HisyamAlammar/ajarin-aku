"""API tests in offline mode with the in-memory store (no API key, no cloud needed).

Run: cd backend && python -m pytest -q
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
from app.models import ConceptVerdict, EvaluationResult  # noqa: E402

ME = {"X-Ajarin-Client": "test-owner-aaaaaaaa"}
client = TestClient(app, headers=ME)


def start(confidence=6):
    r = client.post("/api/sessions", json={"topic_id": "binary-search", "confidence": confidence})
    assert r.status_code == 200, r.text
    return r.json()


def say(sid, text):
    r = client.post(f"/api/sessions/{sid}/turns", json={"text": text})
    assert r.status_code == 200, r.text
    return r.json()


def test_health_and_topics():
    health = client.get("/api/health").json()
    assert health["offline"] is True
    assert health["agents"]["bobo"] == {"provider": "offline"}
    topics = client.get("/api/topics").json()
    assert topics[0]["id"] == "binary-search" and len(topics[0]["concepts"]) == 5


def test_session_starts_with_planted_misconception():
    s = start()
    assert s["state"]["status"]["sorted"] == "misconception"
    assert all(v == "unknown" for k, v in s["state"]["status"].items() if k != "sorted")


def test_wrong_explanation_reinforces_then_correction_fixes():
    sid = start()["state"]["id"]
    out = say(sid, "Nggak harus urut kok, bisa dipakai di array apa aja.")
    assert out["state"]["misconception_reinforced"] is True
    assert out["state"]["status"]["sorted"] == "misconception"
    assert out["mood"] == "proud"
    out = say(sid, "Binary search hanya bisa dipakai kalau array sudah terurut.")
    assert out["state"]["status"]["sorted"] == "understood"
    assert out["state"]["misconception_fixed"] is True


def test_full_session_and_report():
    sid = start(confidence=7)["state"]["id"]
    for text in [
        "Kita mulai dari elemen di tengah array, lalu bandingkan dengan angka yang dicari.",
        "Kalau target lebih kecil dari elemen tengah, buang separuh kanan. Kalau lebih besar, buang separuh kiri.",
        "Binary search hanya bisa dipakai kalau array sudah terurut.",
        "Kita berhenti kalau low > high, artinya target tidak ditemukan.",
        "Karena tiap langkah membuang separuh data, kompleksitasnya O(log n).",
    ]:
        out = say(sid, text)
    assert all(v == "understood" for v in out["state"]["status"].values())
    q = client.get(f"/api/sessions/{sid}/transfer-question").json()
    assert "answer" not in q
    t = client.post(f"/api/sessions/{sid}/transfer", json={"answer": 3}).json()
    assert t["correct"] is True and len(t["trace"]) == 3
    rep = client.get(f"/api/sessions/{sid}/report").json()
    assert rep["score_pct"] == 100 and rep["confidence_pct"] == 100
    assert rep["calibration"]["code"] == "calibrated"
    assert rep["reread"] == []
    # teaching is closed after the transfer question
    assert client.post(f"/api/sessions/{sid}/turns", json={"text": "halo"}).status_code == 409


def test_overconfident_report():
    sid = start(confidence=7)["state"]["id"]
    say(sid, "Pokoknya cari aja satu per satu.")
    client.post(f"/api/sessions/{sid}/transfer", json={"answer": 1})
    rep = client.get(f"/api/sessions/{sid}/report").json()
    assert rep["calibration"]["code"] == "overconfident"
    assert len(rep["reread"]) == 5


def test_validation_and_not_found():
    assert client.post("/api/sessions", json={"confidence": 9}).status_code == 422
    assert client.post("/api/sessions/nope/turns", json={"text": "x"}).status_code == 404
    sid = start()["state"]["id"]
    assert client.post(f"/api/sessions/{sid}/transfer", json={"answer": 3}).status_code == 409  # no teaching yet


class FakeBobo:
    label = "fake:bobo"

    async def text(self, system, messages, *, temperature):
        joined = "\n".join(p.text for p in system)
        assert "Kamu Bobo" in joined and "REFERENCE MATERIAL" not in joined  # Bobo never sees the material
        assert messages[-1].role == "user" and messages[-1].text == "Kita mulai dari tengah array."
        return "Oke, jadi mulai dari tengah. Terus gimana kalau angkanya nggak ada?"


class FakeEvaluator:
    label = "fake:evaluator"

    async def json(self, system, messages, schema):
        cached = [p for p in system if p.cache]
        assert len(cached) == 1 and "REFERENCE MATERIAL" in cached[0].text  # material sits in the cached block
        assert "STUDENT'S LATEST MESSAGE" in messages[-1].text
        return EvaluationResult(
            verdicts=[
                ConceptVerdict(concept_id="mid", verdict="correct", evidence_quote="mulai dari tengah", note="ok"),
                ConceptVerdict(concept_id="halve", verdict="partial", evidence_quote="kutipan karangan", note="x"),
                ConceptVerdict(concept_id="bogus", verdict="correct", evidence_quote="", note="x"),
            ],
            misconception="not_addressed",
        )


@pytest.mark.anyio
async def test_online_path_runs_agents_in_parallel_and_cleans_output():
    """Fake providers check the online orchestration without network access."""
    llm.override("bobo", FakeBobo())
    llm.override("evaluator", FakeEvaluator())
    try:
        from app.main import store

        state = await orchestrator.start(store, "binary-search", 4, owner="test-owner-aaaaaaaa")
        out = await orchestrator.run_turn(store, state.id, "Kita mulai dari tengah array.")
    finally:
        llm.reset()
    assert out.offline is False
    assert out.bobo.startswith("Oke, jadi mulai dari tengah")
    assert out.state.status["mid"] == "understood"
    assert out.state.status["halve"] == "partial"
    halve = next(v for v in out.verdicts if v.concept_id == "halve")
    assert halve.evidence_quote == ""  # invented quote removed
    assert all(v.concept_id != "bogus" for v in out.verdicts)


@pytest.mark.anyio
async def test_failing_agents():
    class Broken:
        label = "broken"

        async def text(self, *a, **k):
            raise llm.LLMError("down")

        async def json(self, *a, **k):
            raise llm.LLMError("down")

    from app.main import store

    state = await orchestrator.start(store, "binary-search", 4, owner="test-owner-aaaaaaaa")
    llm.override("bobo", Broken())
    llm.override("evaluator", Broken())
    try:
        with pytest.raises(orchestrator.SessionError):
            await orchestrator.run_turn(store, state.id, "Kita mulai dari tengah array.")
        saved = await store.get(state.id)
        assert saved.turns == 0 and saved.busy_until is None  # not counted, free to send again
        llm.reset()
        llm.override("bobo", Broken())  # only Bobo is down: rule-based reply, the turn counts
        out = await orchestrator.run_turn(store, state.id, "Kita mulai dari tengah array.")
    finally:
        llm.reset()
    assert out.bobo and out.state.turns == 1


@pytest.mark.anyio
async def test_seeing_the_solo_question_closes_teaching():
    from app.main import store

    state = await orchestrator.start(store, "binary-search", 4, owner="test-owner-aaaaaaaa")
    with pytest.raises(orchestrator.SessionError):
        await orchestrator.open_transfer(store, state.id)  # nothing taught yet
    await orchestrator.run_turn(store, state.id, "Kita mulai dari tengah array.")
    assert (await orchestrator.open_transfer(store, state.id)).phase == "transfer"
    assert (await orchestrator.open_transfer(store, state.id)).phase == "transfer"  # reload is fine
    with pytest.raises(orchestrator.SessionError):
        await orchestrator.run_turn(store, state.id, "Satu penjelasan lagi.")
    assert "correct" in await orchestrator.answer_transfer(store, state.id, 3)


@pytest.fixture
def anyio_backend():
    return "asyncio"
