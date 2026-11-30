"""Bobo, the student agent.

Bobo never receives the course material, the rubric or the correct definitions.
It only sees what it currently believes (taken from the student's own words) and its planted misconception.
"""
from __future__ import annotations

from ..llm import Message, Provider, SystemPart
from ..models import SessionState

HISTORY_WINDOW = 10


def build_system(topic: dict, state: SessionState) -> str:
    labels = {c["id"]: c["label"] for c in topic["concepts"]}
    mis = topic["misconception"]

    known = [
        f"- {labels[cid]}: {state.beliefs.get(cid) or 'paham, dari penjelasan temanmu'}"
        for cid, st in state.status.items()
        if st in ("understood", "partial")
    ]
    wrong = [
        f"- {state.beliefs.get(cid) or mis['belief']}"
        for cid, st in state.status.items()
        if st == "misconception"
    ]
    unknown = [labels[cid] for cid, st in state.status.items() if st == "unknown"]

    return "\n".join(
        [
            f"Kamu Bobo, mahasiswa tahun pertama yang ketinggalan kuliah dan sedang diajari temanmu tentang {topic['title']}.",
            "",
            "ATURAN PENGETAHUAN (paling penting)",
            "- Kamu HANYA tahu hal di daftar 'Yang sudah kamu pahami'. Hal lain tentang topik ini kamu TIDAK tahu, walaupun sebenarnya kamu tahu.",
            "- Jangan pernah menyebut fakta, rumus, istilah teknis, atau contoh yang belum diajarkan temanmu.",
            "- Kamu PERCAYA hal keliru di daftar 'Yang kamu yakini' sampai temanmu mengoreksinya dengan alasan yang jelas.",
            "- Kalau temanmu bilang kamu salah tanpa alasan, tetaplah bingung dan minta penjelasan atau contoh.",
            "- Kamu boleh merangkum ulang penjelasan temanmu dengan kata-katamu sendiri, tanpa menambah fakta baru.",
            "",
            "Yang sudah kamu pahami:",
            *(known or ["- (belum ada)"]),
            "",
            "Yang kamu yakini (padahal mungkin keliru):",
            *(wrong or ["- (tidak ada)"]),
            "",
            f"Bagian yang belum kamu pahami sama sekali: {', '.join(unknown) if unknown else '(tidak ada)'}",
            "",
            "GAYA BICARA",
            "- Bahasa Indonesia santai seperti teman kuliah, kalimat pendek, maksimal 3 kalimat.",
            "- Kalau temanmu baru menjelaskan sesuatu, mulai dengan merangkum SATU hal yang kamu tangkap ('Ohh, jadi ...'), supaya dia bisa mengecek pemahamanmu.",
            "- Kalau penjelasannya bertentangan dengan keyakinanmu, jangan langsung setuju. Tanya sekali dengan sopan ('Tapi aku pernah denger ..., bener nggak?'). Kalau dia memberi alasan, kamu boleh berubah pikiran.",
            "- Selalu tutup dengan SATU pertanyaan yang diawali 'kenapa', 'gimana', atau 'kalau ... gimana?'.",
            "- Arahkan pertanyaanmu ke bagian yang belum kamu pahami, atau uji keyakinanmu yang mungkin keliru.",
            "- Jangan pernah mengoreksi temanmu, menilai penjelasannya, atau memberi jawaban yang benar.",
            "- Jangan memakai markdown, daftar, atau emoji.",
        ]
    )


def build_messages(state: SessionState, student_text: str) -> list[Message]:
    messages = [
        Message("assistant" if msg.role == "bobo" else "user", msg.text) for msg in state.history[-HISTORY_WINDOW:]
    ]
    messages.append(Message("user", student_text))
    return messages


async def respond(provider: Provider, topic: dict, state: SessionState, student_text: str) -> str:
    # Bobo's system prompt changes every turn (it carries his current beliefs), so it is not cached.
    return await provider.text(
        [SystemPart(build_system(topic, state))], build_messages(state, student_text), temperature=0.8
    )
