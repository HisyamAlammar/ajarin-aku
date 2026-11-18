"""Projects and chapters: turning an approved map into a teaching topic, and summarising progress.

A project is one course (for example "Kalkulus I"). Each chapter carries one material, its concept map,
every approved version of that map, and the sessions taught with it.
"""
from __future__ import annotations

import uuid

from .models import Chapter, MapVersion, MaterialMap, Project, SessionState
from .orchestrator import topic_of
from .report import build_report

MASTERY_SCORE = 80
MAX_MATERIAL_CHARS = 150_000

LEARNING_LABEL = {
    "empty": "Belum ada materi",
    "mapping": "Sedang dipetakan",
    "draft": "Peta perlu dicek",
    "failed": "Pemetaan gagal",
    "ready": "Siap diajarkan",
    "practice": "Perlu diulang",
    "mastered": "Dikuasai",
}
NEXT_ACTION = {
    "empty": "Unggah materi",
    "mapping": "Tunggu pemetaan",
    "draft": "Cek peta materi",
    "failed": "Unggah ulang materi",
    "ready": "Ajari Bobo",
    "practice": "Ulangi sesi",
}


def new_id() -> str:
    return uuid.uuid4().hex[:16]


def validate_map(mp: MaterialMap) -> list[str]:
    """Problems that block approval. Returned in Indonesian for the map editor."""
    problems = []
    ids = [c.id for c in mp.concepts]
    if len(set(ids)) != len(ids):
        problems.append("Ada dua konsep dengan id yang sama.")
    if len(mp.concepts) < 2:
        problems.append("Peta butuh minimal 2 konsep supaya sesi mengajar bermakna.")
    for m in mp.misconceptions:
        if m.concept_id not in ids:
            problems.append(f"Miskonsepsi “{m.belief[:40]}” menunjuk konsep yang sudah dihapus.")
    if mp.misconceptions and not 0 <= mp.chosen_misconception < len(mp.misconceptions):
        problems.append("Pilih satu miskonsepsi yang akan dibawa Bobo.")
    if not 0 <= mp.transfer.answer < len(mp.transfer.options):
        problems.append("Jawaban soal uji mandiri harus salah satu pilihan.")
    if any(not o.strip() for o in mp.transfer.options):
        problems.append("Ada pilihan jawaban yang kosong.")
    return problems


def topic_from_map(chapter: Chapter, project: Project, version: MapVersion, material_text: str | None) -> dict:
    """Snapshot of one approved map in the shape the orchestrator and agents use."""
    mp = version.map
    concepts = [
        {
            "id": c.id, "label": c.label, "short": c.short, "criterion": c.criterion, "keywords": c.keywords,
            "explanation": c.explanation, "pages": sorted({s.page for s in c.sources if s.page}),
            "reread": c.explanation or c.label,
        }
        for c in mp.concepts
    ]
    ids = {c["id"] for c in concepts}
    mis = None
    if mp.misconceptions:
        idx = mp.chosen_misconception if 0 <= mp.chosen_misconception < len(mp.misconceptions) else 0
        mis = mp.misconceptions[idx]
    if mis and mis.concept_id in ids:
        misconception = {"concept": mis.concept_id, "belief": mis.belief, "probe": mis.probe}
    else:
        first = concepts[0]
        misconception = {"concept": first["id"],
                         "belief": f"{first['label']} itu nggak terlalu penting, cukup dihafal saja.",
                         "probe": f"Emang {first['label'].lower()} sepenting itu ya? Kenapa?"}
    if material_text:
        material = material_text[:MAX_MATERIAL_CHARS]
    else:  # scanned PDF: the map itself is the reference the student approved
        material = "\n".join([mp.summary] + [f"{c.label}: {c.explanation}" for c in mp.concepts]
                             + [f"[hal. {s.page}] {s.quote}" for c in mp.concepts for s in c.sources])
    return {
        "id": f"ch-{chapter.id}-v{version.version}",
        "title": chapter.title,
        "course": project.title,
        "estimated_minutes": 10,
        "concepts": concepts,
        "misconception": misconception,
        "opening": (f"Halo! Aku Bobo. Katanya kamu mau ngajarin aku {chapter.title}. Jujur aku belum banyak tahu. "
                    f"Yang aku yakini cuma ini: {misconception['belief']} Bener nggak? Jelasin dari awal dong."),
        "material": material,
        "material_source": f"Materi yang diunggah mahasiswa: {chapter.material.name}" if chapter.material else "",
        "transfer": {"kind": "choice", **mp.transfer.model_dump()},
    }


def session_summary(state: SessionState) -> dict:
    out = {
        "id": state.id,
        "created_at": state.created_at,
        "phase": state.phase,
        "turns": state.turns,
        "map_version": state.map_version,
        "confidence_pct": round((state.confidence - 1) / 6 * 100),
        "done": state.phase == "done",
    }
    if state.phase == "done":
        rep = build_report(topic_of(state), state)
        out.update({
            "score_pct": rep["score_pct"],
            "calibration": rep["calibration"]["code"],
            "calibration_title": rep["calibration"]["title"],
            "transfer_correct": bool(state.transfer_correct),
            "misconception_fixed": state.misconception_fixed,
            "understood": sum(1 for c in rep["concepts"] if c["status"] == "understood"),
            "concepts": len(rep["concepts"]),
        })
    return out


def learning(chapter: Chapter, sessions: list[SessionState]) -> dict:
    summaries = [session_summary(s) for s in sessions]
    done = [s for s in summaries if s["done"]]
    status = chapter.status
    if status == "ready" and done:
        latest = done[0]
        status = "mastered" if latest["score_pct"] >= MASTERY_SCORE and latest["transfer_correct"] else "practice"
    return {
        "status": status,
        "label": LEARNING_LABEL[status],
        "sessions": len(summaries),
        "sessions_done": len(done),
        "last_score": done[0]["score_pct"] if done else None,
        "best_score": max((s["score_pct"] for s in done), default=None),
        "last_at": summaries[0]["created_at"] if summaries else None,
    }


def chapter_card(chapter: Chapter, learn: dict) -> dict:
    return {
        "id": chapter.id,
        "title": chapter.title,
        "position": chapter.position,
        "status": chapter.status,
        "material": chapter.material.model_dump(mode="json") if chapter.material else None,
        "map_version": chapter.map_version,
        "concepts": len(chapter.map.concepts) if chapter.map else 0,
        "learning": learn,
        "updated_at": chapter.updated_at,
    }


def next_step(cards: list[dict]) -> dict | None:
    for card in cards:
        st = card["learning"]["status"]
        if st != "mastered":
            return {"chapter_id": card["id"], "title": card["title"], "status": st,
                    "action": NEXT_ACTION[st], "label": f"{NEXT_ACTION[st]}: {card['title']}"}
    return None


def stats(cards: list[dict]) -> dict:
    count = lambda *sts: sum(1 for c in cards if c["learning"]["status"] in sts)  # noqa: E731
    return {
        "chapters": len(cards),
        "mapped": count("ready", "practice", "mastered"),
        "practiced": count("practice", "mastered"),
        "mastered": count("mastered"),
        "needs_check": count("draft", "failed"),
    }
