"""Runs one teaching turn: Bobo and the evaluator work in parallel, then the rules below update Bobo's state.

Bobo answers from the state as it was BEFORE this turn. The new state is used from the next turn on.
"""
from __future__ import annotations

import asyncio
import logging
import uuid
from datetime import timedelta

from . import budget, llm
from .agents import bobo, evaluator, offline
from .config import settings
from .models import Basis, EvaluationResult, Message, SessionState, TurnOut, VerdictOut, now, public
from .store import Conflict, Store
from .topics import get_topic


def topic_of(state: SessionState) -> dict:
    """Chapter sessions carry a snapshot of their approved map; demo sessions load the topic file."""
    return state.topic or get_topic(state.topic_id)


def max_turns(topic: dict) -> int:
    return topic.get("max_turns") or settings.max_turns


def with_basis(topic: dict, v) -> VerdictOut:
    """A verdict plus what it was checked against: the material pages, and the quote once the concept is correct
    (a verified quote first). Built-in topics have no pages; their quote is the rubric criterion."""
    c = next((c for c in topic["concepts"] if c["id"] == v.concept_id), None)
    if c is None:
        return VerdictOut(**v.model_dump())
    sources = sorted(c.get("sources") or [], key=lambda s: not s.get("verified"))
    quote, verified = "", False
    if v.verdict == "correct":
        if sources:
            quote, verified = sources[0]["quote"], bool(sources[0].get("verified"))
        elif not c.get("pages"):
            quote = c.get("criterion", "")
    return VerdictOut(**v.model_dump(), basis=Basis(pages=c.get("pages", []), quote=quote, verified=verified))


def public_topic(topic: dict) -> dict:
    """What the student may see while teaching: never the material, the rubric criteria or the transfer answer."""
    return {
        "id": topic["id"], "title": topic["title"], "course": topic.get("course", ""),
        "concepts": [{"id": c["id"], "label": c["label"], "short": c["short"], "pages": c.get("pages", [])}
                     for c in topic["concepts"]],
        "misconception_concept": topic["misconception"]["concept"],
        "belief": topic["misconception"]["belief"],  # Bobo states it in his opening line
    }

log = logging.getLogger("ajarin-aku")


class SessionError(Exception):
    """A request that does not fit the session's current phase."""


# A turn costs two AI calls. It claims the session first, so parallel requests cannot each buy their own calls.
# The claim ends when the turn is saved, or by itself after this long if the request died on the way.
TURN_LOCK = timedelta(seconds=90)


def _busy(state: SessionState) -> bool:
    return bool(state.busy_until and state.busy_until > now())


def new_state(topic: dict, confidence: int) -> SessionState:
    status = {c["id"]: "unknown" for c in topic["concepts"]}
    mis = topic["misconception"]
    status[mis["concept"]] = "misconception"
    return SessionState(
        id=uuid.uuid4().hex[:16],
        topic_id=topic["id"],
        confidence=confidence,
        status=status,
        beliefs={mis["concept"]: mis["belief"]},
        evidence={c["id"]: [] for c in topic["concepts"]},
        history=[Message(role="bobo", text=topic["opening"])],
    )


def apply_evaluation(topic: dict, state: SessionState, result: EvaluationResult) -> None:
    """The only place where Bobo's knowledge changes."""
    mis_id = topic["misconception"]["concept"]
    for v in result.verdicts:
        cid, before = v.concept_id, state.status[v.concept_id]
        if v.verdict == "correct":
            state.status[cid] = "understood"
            if v.evidence_quote:
                state.beliefs[cid] = v.evidence_quote
            if cid == mis_id and before == "misconception":
                state.misconception_fixed = True
        elif v.verdict == "partial" and before == "unknown":
            state.status[cid] = "partial"
            if v.evidence_quote:
                state.beliefs[cid] = v.evidence_quote
        elif v.verdict == "incorrect":
            state.status[cid] = "misconception"
            if v.evidence_quote:
                state.beliefs[cid] = v.evidence_quote
            if cid == mis_id:
                state.misconception_reinforced = True
        weaker = before == "understood" and v.verdict == "partial"  # keep the quote that earned "understood"
        if v.evidence_quote and v.verdict != "not_addressed" and not weaker:
            state.evidence.setdefault(cid, []).append(v.evidence_quote)

    if result.misconception == "corrected" and state.status[mis_id] == "misconception":
        state.status[mis_id] = "understood"
        state.misconception_fixed = True
    elif result.misconception == "reinforced":
        state.status[mis_id] = "misconception"
        state.misconception_reinforced = True


def mood_for(before: dict[str, str], state: SessionState, result: EvaluationResult) -> str:
    if result.misconception == "reinforced":
        return "proud"
    if any(st == "understood" and before.get(cid) != "understood" for cid, st in state.status.items()):
        return "happy"
    if any(v.verdict == "incorrect" for v in result.verdicts):
        return "confused"
    if any(v.verdict == "partial" for v in result.verdicts):
        return "thinking"
    return "confused" if all(v.verdict == "not_addressed" for v in result.verdicts) else "neutral"


async def start(store: Store, topic_id: str, confidence: int, *, owner: str) -> SessionState:
    topic = get_topic(topic_id)
    state = new_state(topic, confidence)
    state.owner = owner
    await store.create(state)
    return state


async def start_topic(store: Store, topic: dict, confidence: int, *, owner: str, project_id: str, chapter_id: str,
                      map_version: int) -> SessionState:
    state = new_state(topic, confidence)
    state.topic, state.owner, state.project_id = topic, owner, project_id
    state.chapter_id, state.map_version = chapter_id, map_version
    await store.create(state)
    return state


async def start_review(store: Store, topic: dict, *, owner: str, project_id: str, chapter_id: str,
                       map_version: int) -> SessionState:
    """'Bobo lupa': a short session in which the student re-teaches a few concepts of a mastered chapter."""
    state = new_state(topic, 4)  # confidence is not asked for a reminder
    state.kind, state.topic, state.owner, state.project_id = "review", topic, owner, project_id
    state.chapter_id, state.map_version = chapter_id, map_version
    await store.create(state)
    return state


async def finish_review(store: Store, session_id: str) -> SessionState:
    state = await store.get(session_id)
    if state is None:
        raise KeyError(session_id)
    if state.kind != "review":
        raise SessionError("Ini bukan sesi pengingat.")
    if state.phase == "done":
        raise SessionError("Sesi pengingat ini sudah selesai.")
    if state.turns < 1:
        raise SessionError("Ingatkan Bobo minimal satu kali dulu.")
    if _busy(state):
        raise SessionError("Bobo masih menjawab giliran terakhirmu. Tunggu sebentar.")
    expected = state.version
    state.phase = "done"
    state.ended_at = now()
    state.review_ok = all(st == "understood" for st in state.status.values())
    return await store.save(state, expected)


async def _release(store: Store, state: SessionState) -> None:
    """Give the session back after a turn that died before it could be saved (best effort)."""
    try:
        state.busy_until = None
        await store.save(state, state.version)
    except Exception:
        pass  # the claim expires on its own


async def run_turn(store: Store, session_id: str, text: str) -> TurnOut:
    state = await store.get(session_id)
    if state is None:
        raise KeyError(session_id)
    if state.phase != "teaching":
        raise SessionError("Sesi mengajar sudah selesai.")
    topic = topic_of(state)
    limit = max_turns(topic)
    if state.turns >= limit:
        raise SessionError(f"Batas {limit} giliran tercapai. Lanjutkan ke langkah berikutnya.")

    if _busy(state):
        raise SessionError("Bobo masih menjawab giliran sebelumnya. Tunggu sebentar.")
    # Claim the turn before any AI call. The save only succeeds if nobody else saved since we read the state,
    # so of several parallel requests exactly one gets here (the others get Conflict, which the API answers with 409).
    state.busy_until = now() + TURN_LOCK
    state = await store.save(state, state.version)
    expected = state.version
    before = dict(state.status)

    await budget.refresh()
    eval_provider = llm.provider_for("evaluator")
    bobo_provider = llm.provider_for("bobo")

    async def judge() -> EvaluationResult:
        if eval_provider is None:
            return offline.evaluate(topic, state, text)
        return await evaluator.evaluate(eval_provider, topic, state, text)

    async def reply() -> str | None:
        if bobo_provider is None:
            return None
        return await bobo.respond(bobo_provider, topic, state, text)

    try:
        with llm.collect_usage() as usage:
            reply_text, result = await asyncio.gather(reply(), judge(), return_exceptions=True)
    except BaseException:
        await _release(store, state)
        raise
    failed = {"evaluator": isinstance(result, BaseException), "bobo": isinstance(reply_text, BaseException)}
    if failed["evaluator"]:
        log.warning("evaluator failed: %r", result)
        await _release(store, state)
        raise SessionError("Penilai sedang gangguan. Giliranmu tidak dihitung, coba kirim lagi.")
    if failed["bobo"]:
        log.warning("bobo failed: %r", reply_text)
    if failed["bobo"] or not reply_text:
        reply_text = None

    apply_evaluation(topic, state, result)
    state.busy_until = None
    state.turns += 1
    state.offline_turns = (state.offline_turns or 0) + (1 if eval_provider is None else 0)
    if reply_text is None:
        reply_text = offline.reply(topic, before, state, result)
    state.history.append(Message(role="student", text=text))
    state.history.append(Message(role="bobo", text=reply_text))

    state = await store.save(state, expected)
    await store.add_turn(
        state.id,
        state.turns,
        {
            "student": text,
            "bobo": reply_text,
            "verdicts": [v.model_dump() for v in result.verdicts],
            "misconception": result.misconception,
            "status_after": state.status,
            "offline": eval_provider is None,
            "providers": {"evaluator": getattr(eval_provider, "label", "offline"),
                          "bobo": getattr(bobo_provider, "label", "offline")},
            "failed": failed,
            "usage": usage,
            "at": now().isoformat(),
        },
    )
    return TurnOut(
        bobo=reply_text,
        mood=mood_for(before, state, result),
        verdicts=[with_basis(topic, v) for v in result.verdicts if v.verdict != "not_addressed"],
        state=public(state),
        offline=eval_provider is None,
    )


async def open_transfer(store: Store, session_id: str) -> SessionState:
    """Seeing the solo question ends teaching, so it cannot be read first and then taught to Bobo."""
    state = await store.get(session_id)
    if state is None:
        raise KeyError(session_id)
    if state.phase != "teaching":
        return state
    if state.kind == "review":
        raise SessionError("Sesi pengingat tidak punya uji mandiri.")
    if state.turns < 1:
        raise SessionError("Ajari Bobo minimal satu kali sebelum uji mandiri.")
    if _busy(state):
        raise SessionError("Bobo masih menjawab giliran terakhirmu. Tunggu sebentar.")
    state.phase = "transfer"
    try:
        return await store.save(state, state.version)
    except Conflict:
        fresh = await store.get(session_id)  # a second tab or a double request may have locked it first
        if fresh is None or fresh.phase == "teaching":
            raise
        return fresh


async def answer_transfer(store: Store, session_id: str, answer: int) -> dict:
    state = await store.get(session_id)
    if state is None:
        raise KeyError(session_id)
    if state.turns < 1:
        raise SessionError("Ajari Bobo minimal satu kali sebelum uji mandiri.")
    if state.transfer_answer is not None:
        raise SessionError("Uji mandiri sudah dijawab.")
    if _busy(state):
        raise SessionError("Bobo masih menjawab giliran terakhirmu. Tunggu sebentar.")
    topic = topic_of(state)
    transfer = topic["transfer"]
    expected = state.version
    state.transfer_answer = answer
    state.transfer_correct = answer == transfer["answer"]
    state.phase = "done"
    state.ended_at = now()
    await store.save(state, expected)
    out = {"correct": state.transfer_correct, "answer": transfer["answer"]}
    for key in ("trace", "explanation"):
        if key in transfer:
            out[key] = transfer[key]
    return out
