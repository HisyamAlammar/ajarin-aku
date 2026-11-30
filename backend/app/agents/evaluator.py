"""Evaluator agent: judges each explanation against the human-reviewed rubric and the course material.

It never talks to the student. Its verdicts are the only thing that may change Bobo's knowledge state.
"""
from __future__ import annotations

import json

from ..llm import LLMError, Message, Provider, SystemPart
from ..models import ConceptVerdict, EvaluationResult, SessionState

SYSTEM = """You are the evaluator in a learning-by-teaching app. A university student is explaining a topic to an AI peer.
Judge ONLY the student's latest message, using the earlier messages as context.

For EVERY concept in the rubric return exactly one verdict:
- "correct": the latest message explains the concept accurately and sufficiently for the criterion.
- "partial": the latest message touches the concept but is incomplete or vague.
- "incorrect": the latest message states something wrong about the concept.
- "not_addressed": the latest message does not talk about the concept.

Rules:
- Base every verdict on the reference material and the criterion, not on general knowledge beyond it.
- evidence_quote must be copied word for word from the student's latest message (max 25 words), or "" when not_addressed.
- note is one short sentence in Indonesian.
- For the planted misconception, report "corrected" only if the student clearly explains the correct idea, "reinforced" if the student agrees with or repeats the wrong belief, otherwise "not_addressed".
- A message that is only a string of keywords or fragments, with no sentence that says how or why (for example
  "pivot kiri kanan rekursi gabung" for quicksort), explains nothing yet: every verdict is "not_addressed" and the
  misconception is "not_addressed". Never credit a concept just because its keyword appears.
- A short sentence still counts when it states the idea, e.g. "datanya harus diurutkan dulu" can be "correct".
- Be strict but fair. Informal Indonesian wording is fine if the meaning is correct."""


def topic_context(topic: dict) -> str:
    """Everything about the topic. It is identical on every turn of a session, so it is sent as a cached block."""
    rubric = [{"concept_id": c["id"], "label": c["label"], "criterion": c["criterion"]} for c in topic["concepts"]]
    return "\n".join(
        [
            f"TOPIC: {topic['title']}",
            "",
            "REFERENCE MATERIAL:",
            topic["material"],
            "",
            "RUBRIC:",
            json.dumps(rubric, ensure_ascii=False, indent=1),
            "",
            f"PLANTED MISCONCEPTION (held by the AI peer, concept '{topic['misconception']['concept']}'): {topic['misconception']['belief']}",
        ]
    )


def build_system(topic: dict) -> list[SystemPart]:
    return [SystemPart(SYSTEM), SystemPart(topic_context(topic), cache=True)]


def build_prompt(state: SessionState, student_text: str) -> str:
    recent = [f"{m.role.upper()}: {m.text}" for m in state.history[-6:]]
    return "\n".join(
        [
            "EARLIER CONVERSATION:",
            *(recent or ["(none)"]),
            "",
            "STUDENT'S LATEST MESSAGE:",
            student_text,
        ]
    )


def clean(topic: dict, result: EvaluationResult, student_text: str) -> EvaluationResult:
    """Keep exactly one verdict per known concept and drop quotes that are not really in the student's text."""
    ids = [c["id"] for c in topic["concepts"]]
    by_id: dict[str, ConceptVerdict] = {}
    for v in result.verdicts:
        if v.concept_id in ids and v.concept_id not in by_id:
            if v.evidence_quote and v.evidence_quote.lower() not in student_text.lower():
                v = v.model_copy(update={"evidence_quote": ""})
            by_id[v.concept_id] = v
    verdicts = [
        by_id.get(cid) or ConceptVerdict(concept_id=cid, verdict="not_addressed", evidence_quote="", note="")
        for cid in ids
    ]
    return EvaluationResult(verdicts=verdicts, misconception=result.misconception)


async def evaluate(provider: Provider, topic: dict, state: SessionState, student_text: str) -> EvaluationResult:
    result = await provider.json(
        build_system(topic), [Message("user", build_prompt(state, student_text))], EvaluationResult
    )
    ids = {c["id"] for c in topic["concepts"]}
    if result.verdicts and not any(v.concept_id in ids for v in result.verdicts):
        # e.g. verdicts keyed by concept label or index: clean() would quietly grade every concept "not_addressed"
        # and the turn would count. Failing lets the orchestrator refuse the turn without counting it.
        raise LLMError(f"evaluator used no rubric concept id: {[v.concept_id[:40] for v in result.verdicts[:5]]}")
    return clean(topic, result, student_text)
