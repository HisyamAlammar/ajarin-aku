"""Data shapes shared by the API, the agents and the store."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from pydantic import BaseModel, Field

Status = Literal["unknown", "partial", "understood", "misconception"]
Verdict = Literal["correct", "partial", "incorrect", "not_addressed"]
MisconceptionOutcome = Literal["corrected", "reinforced", "not_addressed"]
Phase = Literal["teaching", "transfer", "done"]


def now() -> datetime:
    return datetime.now(timezone.utc)


# ---------- Evaluator output (also the Gemini structured-output schema) ----------
class ConceptVerdict(BaseModel):
    concept_id: str = Field(description="One of the concept ids given in the rubric.")
    verdict: Verdict = Field(description="How the student's latest explanation covers this concept.")
    evidence_quote: str = Field(description="Exact words from the student's explanation that support the verdict, or empty.")
    note: str = Field(description="One short sentence explaining the verdict, in Indonesian.")


class EvaluationResult(BaseModel):
    verdicts: list[ConceptVerdict]
    misconception: MisconceptionOutcome = Field(
        description="Whether this explanation corrected, reinforced, or did not address the planted misconception."
    )


# ---------- Session state (versioned in the store) ----------
class Message(BaseModel):
    role: Literal["bobo", "student"]
    text: str
    at: datetime = Field(default_factory=now)


class SessionState(BaseModel):
    id: str
    topic_id: str
    confidence: int = Field(ge=1, le=7)
    phase: Phase = "teaching"
    status: dict[str, Status]
    beliefs: dict[str, str] = Field(default_factory=dict)
    evidence: dict[str, list[str]] = Field(default_factory=dict)
    misconception_fixed: bool = False
    misconception_reinforced: bool = False
    history: list[Message] = Field(default_factory=list)
    turns: int = 0
    transfer_answer: int | None = None
    transfer_correct: bool | None = None
    version: int = 0
    created_at: datetime = Field(default_factory=now)
    updated_at: datetime = Field(default_factory=now)


# ---------- API payloads ----------
class CreateSessionIn(BaseModel):
    topic_id: str = "binary-search"
    confidence: int = Field(ge=1, le=7)


class TurnIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)


class TransferIn(BaseModel):
    answer: int


class PublicState(BaseModel):
    id: str
    topic_id: str
    phase: Phase
    status: dict[str, Status]
    turns: int
    misconception_fixed: bool
    misconception_reinforced: bool


class TurnOut(BaseModel):
    bobo: str
    mood: str
    verdicts: list[ConceptVerdict]
    state: PublicState
    offline: bool


def public(state: SessionState) -> PublicState:
    return PublicState(
        id=state.id,
        topic_id=state.topic_id,
        phase=state.phase,
        status=state.status,
        turns=state.turns,
        misconception_fixed=state.misconception_fixed,
        misconception_reinforced=state.misconception_reinforced,
    )
