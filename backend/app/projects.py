"""Projects and chapters: turning an approved map into a teaching topic, and summarising progress.

A project is one course (for example "Kalkulus I"). Each chapter carries one material, its concept map,
every approved version of that map, and the sessions taught with it.
"""
from __future__ import annotations

import uuid
from datetime import datetime, timedelta

from .config import settings
from .models import Chapter, MapVersion, MaterialMap, Project, SessionState, now
from .orchestrator import topic_of
from .report import build_report

MASTERY_SCORE = 80
MAX_MATERIAL_CHARS = 150_000
REVIEW_TURNS = 8
REVIEW_CONCEPTS = 3  # the misconception concept plus two others

LEARNING_LABEL = {
    "empty": "Belum ada materi",
    "mapping": "Sedang dipetakan",
    "draft": "Peta perlu dicek",
    "failed": "Pemetaan gagal",
    "ready": "Siap diajarkan",
    "practice": "Perlu diulang",
    "mastered": "Dikuasai",
    "review_due": "Bobo lupa!",
    "remembered": "Diingat",
}
NEXT_ACTION = {
    "empty": "Unggah materi",
    "mapping": "Tunggu pemetaan",
    "draft": "Cek peta materi",
    "failed": "Unggah ulang materi",
    "ready": "Ajari Bobo",
    "practice": "Ajari ulang",
    "review_due": "Ingatkan Bobo",
}
MASTERED = ("mastered", "review_due", "remembered")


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
            "sources": [{"page": s.page, "quote": s.quote, "verified": s.verified} for s in c.sources[:3]],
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


def review_topic(base: dict, last_status: dict[str, str] | None, stage: int) -> dict:
    """A reminder session: Bobo half-forgot the chapter and relapses into his old wrong belief.

    Asks about the misconception concept plus the weakest concepts of the last teaching session, rotating
    through the strong ones on later reminders so each reminder checks something different.
    """
    mis = base["misconception"]["concept"]
    others = [c for c in base["concepts"] if c["id"] != mis]
    weak = [c for c in others if (last_status or {}).get(c["id"]) != "understood"]
    strong = [c for c in others if c not in weak]
    if strong:
        k = stage % len(strong)
        strong = strong[k:] + strong[:k]
    picked = {mis} | {c["id"] for c in (weak + strong)[:REVIEW_CONCEPTS - 1]}
    concepts = [c for c in base["concepts"] if c["id"] in picked]
    names = ", ".join(c["label"].lower() for c in concepts if c["id"] != mis)
    return {
        **base,
        "id": f"{base['id']}-review",
        "kind": "review",
        "max_turns": REVIEW_TURNS,
        "concepts": concepts,
        "opening": (f"Aduh, aku lupa-lupa ingat soal {base['title']}. Yang dulu kamu jelasin soal {names} udah samar banget. "
                    f"Terus aku malah kepikiran lagi: {base['misconception']['belief']} Bener nggak sih? "
                    "Ingetin aku dong, tanpa buka catatan ya."),
    }


def _when(s: SessionState) -> datetime:
    return s.ended_at or s.updated_at


def review_plan(sessions: list[SessionState], at: datetime | None = None) -> dict | None:
    """When Bobo forgets a mastered chapter, worked out from its sessions (newest first).

    The clock starts at the latest mastering session. Each successful reminder moves to the next, longer gap
    (settings.review_days); a failed one comes back after settings.review_retry_days.
    """
    teach = [s for s in sessions if s.kind == "teach" and s.phase == "done"]
    if not teach:
        return None
    latest = session_summary(teach[0])
    if not (latest["score_pct"] >= MASTERY_SCORE and latest["transfer_correct"]):
        return None
    anchor = _when(teach[0])
    reviews = sorted((s for s in sessions if s.kind == "review" and s.phase == "done" and _when(s) > anchor), key=_when)
    stage, last_ok = 0, None
    for r in reviews:
        anchor, last_ok = _when(r), bool(r.review_ok)
        if r.review_ok:
            stage += 1
    days = settings.review_days or (2.0,)
    gap = settings.review_retry_days if last_ok is False else days[min(stage, len(days) - 1)]
    due_at = anchor + timedelta(days=gap)
    return {"stage": stage, "due_at": due_at, "due": (at or now()) >= due_at, "last_ok": last_ok,
            "reviews": len(reviews), "steps": len(days)}


def session_summary(state: SessionState) -> dict:
    out = {
        "id": state.id,
        "kind": state.kind,
        "created_at": state.created_at,
        "phase": state.phase,
        "turns": state.turns,
        "map_version": state.map_version,
        "confidence_pct": round((state.confidence - 1) / 6 * 100),
        "done": state.phase == "done",
        "offline_turns": state.offline_turns,  # None: not recorded (older session)
    }
    if state.kind == "review":
        out.update({"review_ok": state.review_ok, "concepts": len(state.status),
                    "understood": sum(1 for v in state.status.values() if v == "understood")})
        return out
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
    done = [s for s in summaries if s["done"] and s["kind"] == "teach"]
    status = chapter.status
    plan = None
    if status == "ready" and done:
        latest = done[0]
        status = "mastered" if latest["score_pct"] >= MASTERY_SCORE and latest["transfer_correct"] else "practice"
        if status == "mastered":
            plan = review_plan(sessions)
            if plan and plan["due"]:
                status = "review_due"
            elif plan and plan["stage"] >= 1 and plan["last_ok"] is not False:
                status = "remembered"
    resume = None
    latest_session = sessions[0] if sessions else None
    if (chapter.status == "ready" and latest_session and latest_session.phase != "done"
            and latest_session.map_version == chapter.map_version):
        action = "Lanjutkan mengajar"
        if latest_session.kind == "review":
            action = "Lanjutkan pengingat"
        elif latest_session.phase == "transfer":
            action = "Lanjutkan uji mandiri"
        resume = {"session_id": latest_session.id, "action": action}
    return {
        "status": status,
        "label": "Perlu diingatkan lagi" if status == "mastered" and plan and plan["last_ok"] is False else LEARNING_LABEL[status],
        "resume": resume,
        "sessions": len(summaries),
        "sessions_done": len(done),
        "last_score": done[0]["score_pct"] if done else None,
        "best_score": max((s["score_pct"] for s in done), default=None),
        "last_at": summaries[0]["created_at"] if summaries else None,
        "review": plan,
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
    """Resume the most recent unfinished session, then due reminders, then the first unfinished chapter."""
    ongoing = [c for c in cards if c["learning"].get("resume")]
    if ongoing:
        card = max(ongoing, key=lambda c: c["learning"]["last_at"])
        resume = card["learning"]["resume"]
        return {**resume, "chapter_id": card["id"], "title": card["title"], "status": card["learning"]["status"],
                "label": f"{resume['action']}: {card['title']}"}
    due = [c for c in cards if c["learning"]["status"] == "review_due"]
    for card in due + cards:
        st = card["learning"]["status"]
        if st in NEXT_ACTION:
            return {"chapter_id": card["id"], "title": card["title"], "status": st,
                    "action": NEXT_ACTION[st], "label": f"{NEXT_ACTION[st]}: {card['title']}"}
    return None


def stats(cards: list[dict]) -> dict:
    count = lambda *sts: sum(1 for c in cards if c["learning"]["status"] in sts)  # noqa: E731
    return {
        "chapters": len(cards),
        "mapped": count("ready", "practice", *MASTERED),
        "practiced": count("practice", *MASTERED),
        "mastered": count(*MASTERED),
        "remembered": count("remembered"),
        "review_due": count("review_due"),
        "needs_check": count("draft", "failed"),
    }
