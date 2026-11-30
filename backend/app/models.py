"""Data shapes shared by the API, the agents and the store."""
from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal

from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints, model_validator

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

    @model_validator(mode="before")
    @classmethod
    def _verdicts_keyed_by_concept(cls, data):
        """Gateways that do not enforce the schema sometimes send {"verdicts": {"<concept_id>": {...}}}.
        The key is the concept id; every other field is still validated as usual."""
        if isinstance(data, dict) and isinstance(data.get("verdicts"), dict):
            items = data["verdicts"]
            # Only when unambiguous: an empty dict or an inner concept_id that disagrees with its key stays an error,
            # so the provider retries instead of silently grading every concept "not_addressed".
            if items and all(isinstance(v, dict) and v.get("concept_id", cid) == cid for cid, v in items.items()):
                data = {**data, "verdicts": [{**v, "concept_id": cid} for cid, v in items.items()]}
        return data


# ---------- Material map: what the Extractor proposes and the student checks before teaching ----------
class Source(BaseModel):
    page: int = Field(description="Page number from the [hal. N] marker where the quote appears; 0 for pasted text.")
    quote: str = Field(description="Words copied exactly from the material, at most 25 words.")


class ExtractedConcept(BaseModel):
    label: str = Field(description="Concept name in Indonesian, at most 6 words.")
    short: str = Field(description="1 to 3 word chip label in Indonesian.")
    explanation: str = Field(description="One or two sentences in Indonesian: what the concept means, based on the material.")
    criterion: str = Field(description="In Indonesian: what a student must explain for the concept to count as understood.")
    keywords: list[str] = Field(description="3 to 6 lowercase words or short phrases that appear in the material for this concept.")
    sources: list[Source] = Field(description="1 or 2 exact quotes from the material that support this concept.")


class ExtractedMisconception(BaseModel):
    concept_index: int = Field(description="0-based index into concepts.")
    belief: str = Field(description="The wrong belief in Indonesian, as a student would say it.")
    why_common: str = Field(description="One sentence in Indonesian on why students often believe this.")
    probe: str = Field(description="A casual Indonesian question the confused peer would ask that exposes the belief.")


class ExtractedTransfer(BaseModel):
    question: str = Field(description="An application question in Indonesian, answerable from the material, not a recall question.")
    options: list[str] = Field(description="Exactly 4 answer options in Indonesian.")
    answer: int = Field(description="0-based index of the correct option.")
    explanation: str = Field(description="Why the correct option is right, in Indonesian, 1 to 3 sentences.")


class ExtractedMap(BaseModel):
    title: str = Field(description="Short chapter title in Indonesian.")
    summary: str = Field(description="Two sentences in Indonesian summarising the material.")
    concepts: list[ExtractedConcept] = Field(description="4 to 8 core concepts a student must be able to explain, in teaching order.")
    misconceptions: list[ExtractedMisconception] = Field(description="2 or 3 common misconceptions about these concepts.")
    transfer: ExtractedTransfer


# Every field of a map has a ceiling. A student edits the map and the API stores every approved version, so
# without ceilings one browser could fill the database and make every later view of the chapter heavy
# (and, since approved maps feed the Evaluator prompt, push prompts to the model's context limit).
# A map at the ceiling is about 70 KB.
Short = Annotated[str, StringConstraints(max_length=60)]
Option = Annotated[str, StringConstraints(max_length=300)]
MAX_MAP_VERSIONS = 30


class MapSource(Source):
    page: int = Field(ge=0, le=100000, description="Page number from the [hal. N] marker; 0 for pasted text.")
    quote: str = Field(max_length=400, description="Words copied exactly from the material.")
    verified: bool = False  # True when the quote was found word for word in the uploaded material


class MapConcept(BaseModel):
    id: str = Field(max_length=20)
    label: str = Field(min_length=1, max_length=120)
    short: str = Field(min_length=1, max_length=40)
    explanation: str = Field(default="", max_length=2000)
    criterion: str = Field(min_length=1, max_length=600)
    keywords: list[Short] = Field(default_factory=list, max_length=12)
    sources: list[MapSource] = Field(default_factory=list, max_length=6)


class MapMisconception(BaseModel):
    concept_id: str = Field(max_length=20)
    belief: str = Field(min_length=1, max_length=400)
    why_common: str = Field(default="", max_length=600)
    probe: str = Field(min_length=1, max_length=400)


class TransferQuestion(BaseModel):
    question: str = Field(min_length=1, max_length=1000)
    options: list[Option] = Field(min_length=2, max_length=6)
    answer: int = Field(ge=0)
    explanation: str = Field(default="", max_length=1000)


class MaterialMap(BaseModel):
    title: str = Field(max_length=200)
    summary: str = Field(default="", max_length=2000)
    concepts: list[MapConcept] = Field(min_length=1, max_length=12)
    misconceptions: list[MapMisconception] = Field(default_factory=list, max_length=6)
    chosen_misconception: int = Field(default=0, ge=0, le=5)
    transfer: TransferQuestion
    generated_by: str = Field(default="", max_length=60)  # provider label, or "offline" for the rule-based map
    warnings: list[Option] = Field(default_factory=list, max_length=10)


# ---------- Projects (a course) and chapters (one material each) ----------
ChapterStatus = Literal["empty", "mapping", "draft", "ready", "failed"]


class MaterialInfo(BaseModel):
    kind: Literal["pdf", "text"]
    name: str
    pages: int
    chars: int
    scanned: bool = False  # PDF without a text layer: the map comes from the page images
    file: str | None = None  # object key of the original PDF in R2 (private bucket); None when not stored
    uploaded_at: datetime = Field(default_factory=now)


class Step(BaseModel):
    key: str
    label: str
    state: Literal["waiting", "running", "done", "failed", "skipped"] = "waiting"
    detail: str = ""


class Chapter(BaseModel):
    id: str
    project_id: str
    position: int
    title: str
    status: ChapterStatus = "empty"
    material: MaterialInfo | None = None
    map: MaterialMap | None = None  # the draft being checked, or the approved map
    map_version: int = 0  # number of approved versions
    steps: list[Step] = Field(default_factory=list)
    error: str | None = None
    created_at: datetime = Field(default_factory=now)
    updated_at: datetime = Field(default_factory=now)


class Project(BaseModel):
    id: str
    owner: str
    title: str
    course: str = ""
    color: str = "teal"
    created_at: datetime = Field(default_factory=now)
    updated_at: datetime = Field(default_factory=now)


class MapVersion(BaseModel):
    chapter_id: str
    version: int
    map: MaterialMap
    approved_at: datetime = Field(default_factory=now)


# ---------- Session state (versioned in the store) ----------
class Message(BaseModel):
    role: Literal["bobo", "student"]
    text: str
    at: datetime = Field(default_factory=now)


class SessionState(BaseModel):
    id: str
    topic_id: str
    topic: dict | None = None  # snapshot of the approved map for chapter sessions; demo topics load from files
    owner: str = ""
    project_id: str | None = None
    chapter_id: str | None = None
    map_version: int | None = None
    confidence: int = Field(ge=1, le=7)
    phase: Phase = "teaching"
    status: dict[str, Status]
    beliefs: dict[str, str] = Field(default_factory=dict)
    evidence: dict[str, list[str]] = Field(default_factory=dict)
    misconception_fixed: bool = False
    misconception_reinforced: bool = False
    history: list[Message] = Field(default_factory=list)
    turns: int = 0
    # turns graded by the keyword rules instead of the AI evaluator; None = not recorded (session made before this field)
    offline_turns: int | None = None
    transfer_answer: int | None = None
    transfer_correct: bool | None = None
    kind: Literal["teach", "review"] = "teach"  # review: "Bobo lupa", a short re-teach from memory
    review_ok: bool | None = None
    ended_at: datetime | None = None
    busy_until: datetime | None = None  # a turn is being answered until then (see orchestrator.run_turn)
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
    chapter_id: str | None = None
    phase: Phase
    status: dict[str, Status]
    turns: int
    misconception_fixed: bool
    misconception_reinforced: bool
    kind: Literal["teach", "review"] = "teach"
    review_ok: bool | None = None
    offline_turns: int | None = None


class Basis(BaseModel):
    """What a verdict was checked against, so the student can see the grading is tied to their own material.
    The quote is shown only once the concept is correct: before that, the page is enough to look it up, and
    the student still has to explain in their own words."""
    pages: list[int] = []
    quote: str = ""
    verified: bool = False  # the quote was found word for word in the uploaded material


class VerdictOut(ConceptVerdict):
    basis: Basis | None = None


class TurnOut(BaseModel):
    bobo: str
    mood: str
    verdicts: list[VerdictOut]
    state: PublicState
    offline: bool


def public(state: SessionState) -> PublicState:
    return PublicState(
        id=state.id,
        topic_id=state.topic_id,
        chapter_id=state.chapter_id,
        phase=state.phase,
        status=state.status,
        turns=state.turns,
        misconception_fixed=state.misconception_fixed,
        misconception_reinforced=state.misconception_reinforced,
        kind=state.kind,
        review_ok=state.review_ok,
        offline_turns=state.offline_turns,
    )
