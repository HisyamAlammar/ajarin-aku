"""Session report: confidence calibration, per-concept verdicts with evidence, transfer result, what to re-read."""
from __future__ import annotations

from .models import SessionState

STATUS_LABEL = {
    "unknown": "Belum dijelaskan",
    "partial": "Paham sebagian",
    "understood": "Dijelaskan dengan benar",
    "misconception": "Masih keliru",
}
CONCEPT_WEIGHT = 70  # points for explaining all concepts
TRANSFER_WEIGHT = 30  # points for the unaided question


def _reread(concept: dict) -> str:
    text = concept.get("reread") or concept["label"]
    pages = concept.get("pages") or []
    if pages:
        text += " (materi hal. " + ", ".join(str(p) for p in pages) + ")"
    return text


def build_report(topic: dict, state: SessionState) -> dict:
    points = {"understood": 1.0, "partial": 0.5}
    n = len(topic["concepts"])
    concept_score = sum(points.get(state.status[c["id"]], 0) for c in topic["concepts"]) / n
    score = round(concept_score * CONCEPT_WEIGHT + (TRANSFER_WEIGHT if state.transfer_correct else 0))
    confidence_pct = round((state.confidence - 1) / 6 * 100)
    gap = confidence_pct - score

    if gap > 20:
        verdict = ("overconfident", "Kamu terlalu yakin",
                   f"Keyakinanmu {gap} poin di atas hasil terukur. Ini tanda ilusi paham: materinya terasa jelas sampai harus dijelaskan.")
    elif gap < -20:
        verdict = ("underconfident", "Kamu lebih paham dari dugaanmu",
                   f"Hasil terukurmu {-gap} poin di atas keyakinan awal.")
    else:
        verdict = ("calibrated", "Keyakinanmu sudah tepat",
                   "Selisih keyakinan dan hasil terukur kecil. Rasa pahammu bisa dipercaya untuk topik ini.")

    mis_id = topic["misconception"]["concept"]
    concepts = []
    for c in topic["concepts"]:
        st = state.status[c["id"]]
        note = None
        if c["id"] == mis_id:
            note = ("Miskonsepsi Bobo berhasil diluruskan" if state.misconception_fixed
                    else "Penjelasanmu justru memperkuat miskonsepsi Bobo" if state.misconception_reinforced
                    else "Miskonsepsi Bobo belum disentuh")
        evidence = state.evidence.get(c["id"]) or []
        concepts.append({
            "id": c["id"],
            "label": c["label"],
            "status": st,
            "status_label": STATUS_LABEL[st],
            "misconception_note": note,
            "evidence": evidence[-1] if evidence else None,
            "pages": c.get("pages", []),
        })

    return {
        "topic": topic["title"],
        "confidence_pct": confidence_pct,
        "score_pct": score,
        "calibration": {"code": verdict[0], "title": verdict[1], "detail": verdict[2]},
        "concepts": concepts,
        "transfer": {"answered": state.transfer_answer is not None, "correct": state.transfer_correct,
                     "explanation": topic["transfer"].get("explanation")},
        "reread": [_reread(c) for c in topic["concepts"] if state.status[c["id"]] != "understood"],
        "turns": state.turns,
        "confidence": state.confidence,
        "misconception": {"concept": mis_id, "belief": topic["misconception"]["belief"],
                          "fixed": state.misconception_fixed, "reinforced": state.misconception_reinforced},
    }
