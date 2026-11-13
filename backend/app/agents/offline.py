"""Offline mode: rule-based Bobo and evaluator, used when no AI provider is configured.

It lets the team build and test the interface without spending API quota.
It only understands the binary-search topic and simple Indonesian phrasing. Never present it as the real AI.
"""
from __future__ import annotations

import re

from ..models import ConceptVerdict, EvaluationResult, SessionState

_NEG = re.compile(r"(tidak|nggak|ngga|gak|ga|tak|enggak|not|no)\s+(harus|perlu|wajib|usah|must|need)")


def _find(text: str) -> dict[str, tuple[str, str]]:
    t = text.lower()
    found: dict[str, tuple[str, str]] = {}
    if re.search(r"(urut|sorted|ascending|descending)", t):
        loose = re.search(r"(apa (aja|saja)|acak|random|sembarang)", t) and not re.search(r"(harus|wajib|syarat|hanya|cuma|must|only)", t)
        if _NEG.search(t) or loose:
            found["sorted"] = ("incorrect", "Menyatakan data tidak perlu terurut.")
        elif re.search(r"(harus|wajib|perlu|syarat|hanya|cuma|must|only|kalau|jika)", t):
            found["sorted"] = ("correct", "Menyebut syarat data harus terurut.")
        else:
            found["sorted"] = ("partial", "Menyebut urutan tanpa menjelaskan bahwa itu syarat.")
    elif re.search(r"(array|data)\s+(apa (aja|saja)|acak|random|sembarang)", t):
        found["sorted"] = ("incorrect", "Menyatakan bisa dipakai di data apa saja.")
    if re.search(r"(tengah|middle|\bmid\b)", t):
        found["mid"] = ("correct", "Menyebut pengecekan elemen tengah.")
    cmp_ = re.search(r"(bandingkan|banding|compare|lebih (kecil|besar)|<|>|sama dengan|cocok)", t)
    drop = re.search(r"(buang|abaikan|singkirkan|separuh|setengah|half|kiri|kanan|left|right|potong)", t)
    if cmp_ and drop:
        found["halve"] = ("correct", "Menjelaskan perbandingan lalu membuang separuh.")
    elif drop and re.search(r"(separuh|setengah|half|buang)", t):
        found["halve"] = ("partial", "Menyebut membuang separuh tanpa aturan perbandingannya.")
    if re.search(r"((low|kiri|l)\s*(>|melewati|lebih besar dari)\s*(high|kanan|h))|tidak (ada|ketemu|ditemukan)|not found|kosong", t):
        found["stop"] = ("correct", "Menjelaskan kondisi berhenti saat rentang kosong.")
    elif re.search(r"(berhenti|stop|selesai)", t):
        found["stop"] = ("partial", "Menyebut berhenti tanpa kondisinya.")
    if "log" in t:
        found["logn"] = ("correct", "Menyebut kompleksitas logaritmik.")
    elif re.search(r"o\s*\(\s*n\s*\)", t):
        found["logn"] = ("incorrect", "Menyebut O(n), padahal O(log n).")
    return found


def _find_by_keywords(topic: dict, text: str) -> dict[str, tuple[str, str]]:
    """Any other topic: count the concept's keywords from the approved map. Crude on purpose; offline mode only."""
    t = text.lower()
    found: dict[str, tuple[str, str]] = {}
    for c in topic["concepts"]:
        words = [k.lower() for k in c.get("keywords", []) if k.strip()]
        hits = sum(1 for k in words if k in t)
        if hits >= 2 or (words and hits == len(words)):
            found[c["id"]] = ("correct", f"Menyebut {hits} kata kunci konsep ini.")
        elif hits == 1:
            found[c["id"]] = ("partial", "Menyebut satu kata kunci konsep ini.")
    return found


def evaluate(topic: dict, state: SessionState, student_text: str) -> EvaluationResult:
    found = _find(student_text) if topic["id"] == "binary-search" else _find_by_keywords(topic, student_text)
    quote = student_text if len(student_text) <= 140 else student_text[:137] + "..."
    verdicts = []
    for c in topic["concepts"]:
        verdict, note = found.get(c["id"], ("not_addressed", ""))
        verdicts.append(
            ConceptVerdict(
                concept_id=c["id"],
                verdict=verdict,
                evidence_quote=quote if verdict != "not_addressed" else "",
                note=note,
            )
        )
    mis_id = topic["misconception"]["concept"]
    mis_verdict = found.get(mis_id, ("not_addressed", ""))[0]
    misconception = {"correct": "corrected", "incorrect": "reinforced"}.get(mis_verdict, "not_addressed")
    return EvaluationResult(verdicts=verdicts, misconception=misconception)


_BELIEF = {
    "sorted": "Oh, jadi datanya wajib urut dulu. Pantes waktu itu gagal di array acak!",
    "mid": "Oke, jadi mulainya dari elemen yang paling tengah, bukan dari depan.",
    "halve": "Jadi habis bandingin, setengah bagian langsung dibuang. Hemat banget.",
    "stop": "Sip, kalau batas kiri udah lewat batas kanan, berarti angkanya memang nggak ada.",
    "logn": "Wow, jadi tiap langkah datanya tinggal separuh, makanya O(log n).",
}
_PARTIAL = {
    "sorted": "Urut ya... tapi itu wajib atau cuma biar rapi aja?",
    "halve": "Buang separuh, oke. Tapi gimana kita tahu separuh yang mana yang dibuang?",
    "stop": "Berhenti, oke. Tapi berhentinya pas kondisi apa persisnya?",
}
_ASK = {
    "mid": "Terus, kita mulai ngecek dari elemen yang mana? Kenapa nggak dari depan aja?",
    "halve": "Habis ngecek satu elemen, terus ngapain? Kenapa boleh langsung buang sebagian?",
    "stop": "Kalau angka yang dicari ternyata nggak ada di array, kapan kita berhenti?",
    "logn": "Katanya binary search lebih cepat dari ngecek satu-satu. Kenapa? Secepat apa?",
}


def reply(topic: dict, before: dict[str, str], state: SessionState, result: EvaluationResult) -> str:
    """Compose Bobo's answer from the state AFTER this turn's verdicts were applied."""
    parts: list[str] = []
    if result.misconception == "reinforced":
        parts.append("Nah kan, berarti aman dipakai di array acak kayak [9, 2, 14, 5]. Oke, aku catat: nggak perlu urut!")
    if any(v.verdict == "incorrect" and v.concept_id == "logn" for v in result.verdicts):
        parts.append("Hmm, O(n)? Berarti sama aja kayak ngecek satu-satu dong... terus apa bedanya?")
    demo = topic["id"] == "binary-search"
    labels = {c["id"]: c["label"] for c in topic["concepts"]}
    for cid, st in state.status.items():
        if st == "understood" and before.get(cid) != "understood":
            parts.append(_BELIEF[cid] if demo and cid in _BELIEF else f"Oke, soal {labels[cid].lower()} aku mulai nangkep.")
        elif st == "partial" and before.get(cid) != "partial":
            if demo and cid in _PARTIAL:
                parts.append(_PARTIAL[cid])
            elif not demo:
                parts.append(f"{labels[cid]}... aku nangkep sedikit, tapi belum lengkap.")
    if all(v.verdict == "not_addressed" for v in result.verdicts):
        parts.append(f"Hmm, aku belum nangkep hubungannya sama {topic['title'].lower()}. Bisa jelasin pakai contoh?")

    mis_id = topic["misconception"]["concept"]
    question = None
    if state.status.get(mis_id) == "misconception" and result.misconception != "reinforced" and state.turns >= 1:
        question = topic["misconception"]["probe"]
    if question is None:
        order = ("mid", "halve", "stop", "logn") if demo else [c["id"] for c in topic["concepts"]]
        nxt = next((cid for cid in order if state.status.get(cid) != "understood"), None)
        if nxt:
            question = _ASK.get(nxt) if demo else f"Terus, {labels[nxt].lower()} itu gimana? Jelasin pakai contoh dong."
    if question is None and state.status.get(mis_id) != "understood":
        question = topic["misconception"]["probe"]
    parts.append(question or "Kayaknya aku udah paham semuanya! Sekarang giliran kamu buktiin tanpa bantuan siapa pun.")
    return " ".join(parts)
