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
            found[c["id"]] = ("correct", "Terdeteksi dari kata-katamu (mode offline, tanpa AI).")
        elif hits == 1:
            found[c["id"]] = ("partial", "Baru sebagian yang terdeteksi (mode offline, tanpa AI).")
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
    """One reaction to the biggest thing that happened this turn, then one question. Never a list of grades."""
    demo = topic["id"] == "binary-search"
    labels = {c["id"]: c["label"] for c in topic["concepts"]}
    mis_id = topic["misconception"]["concept"]
    newly = [cid for cid, st in state.status.items() if st == "understood" and before.get(cid) != "understood"]
    partial = [cid for cid, st in state.status.items() if st == "partial" and before.get(cid) != "partial"]
    wrong = [v.concept_id for v in result.verdicts if v.verdict == "incorrect"]

    # reaction, by priority: the misconception, a newly understood concept, a partial one, a wrong one, nothing
    if result.misconception == "corrected" or (mis_id in newly and before.get(mis_id) == "misconception"):
        reaction = (_BELIEF["sorted"] if demo else
                    f"Ohh! Jadi keyakinanku soal {labels[mis_id].lower()} itu keliru ya. Makasih udah ngelurusin!")
    elif result.misconception == "reinforced":
        reaction = ("Nah kan, berarti aman dipakai di array acak kayak [9, 2, 14, 5]. Oke, aku catat: nggak perlu urut!"
                    if demo else "Tuh kan, aku bener! Udah kuduga dari awal.")
    elif newly:
        cid = newly[0]
        reaction = _BELIEF[cid] if demo and cid in _BELIEF else f"Nah gitu dong! Soal {labels[cid].lower()} masuk catatan."
    elif partial:
        cid = partial[0]
        reaction = _PARTIAL[cid] if demo and cid in _PARTIAL else f"{labels[cid]}... setengah nyantol nih."
    elif demo and "logn" in wrong:
        reaction = "Hmm, O(n)? Berarti sama aja kayak ngecek satu-satu dong..."
    elif wrong:
        reaction = f"Lho, soal {labels[wrong[0]].lower()} kok beda sama yang barusan ya?"
    elif all(v.verdict == "not_addressed" for v in result.verdicts):
        reaction = f"Hmm, aku belum nangkep hubungannya sama {topic['title'].lower()}."
    else:
        reaction = "Oke, aku dengerin."

    # one question: why/how about a partial concept, the misconception, or the next concept
    if partial and not (demo and partial[0] in _PARTIAL):
        question = f"Kenapa bisa gitu? Kasih contoh dong."
    elif partial:
        question = None  # the demo's partial lines already end with a question
    elif state.status.get(mis_id) == "misconception" and result.misconception != "reinforced" and state.turns >= 1:
        question = topic["misconception"]["probe"]
    else:
        order = ("mid", "halve", "stop", "logn") if demo else [c["id"] for c in topic["concepts"]]
        nxt = next((cid for cid in order if state.status.get(cid) != "understood"), None)
        if nxt:
            question = _ASK.get(nxt) if demo else f"Terus, {labels[nxt].lower()} itu gimana? Jelasin pakai contoh dong."
        elif state.status.get(mis_id) != "understood":
            question = topic["misconception"]["probe"]
        else:
            question = "Kayaknya aku udah paham semuanya! Sekarang giliran kamu buktiin tanpa bantuan siapa pun."
    return reaction if question is None else f"{reaction} {question}"
