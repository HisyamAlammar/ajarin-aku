"""Projects, chapters, mapping, approval, teaching per chapter, history. In-memory store, no AI key."""
import os

for name in ("ANTHROPIC_API_KEY", "LOCAL_BASE_URL", "OPENAI_API_KEY", "GEMINI_API_KEY",
             "BOBO_PROVIDER", "EVALUATOR_PROVIDER", "EXTRACTOR_PROVIDER"):
    os.environ[name] = ""
os.environ["STORE"] = "memory"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app import llm  # noqa: E402
from app.extract import read_pdf, verify  # noqa: E402
from app.main import app  # noqa: E402
from app.models import ExtractedConcept, ExtractedMap, ExtractedMisconception, ExtractedTransfer, Source  # noqa: E402

client = TestClient(app)
ME = {"X-Ajarin-Client": "test-client-0123456789"}
OTHER = {"X-Ajarin-Client": "other-client-9876543210"}

LIMIT_TEXT = """1. Limit Fungsi
Limit fungsi menggambarkan nilai yang didekati f(x) ketika x mendekati suatu titik. Nilai limit tidak harus sama dengan nilai fungsi di titik itu.

2. Limit Kiri dan Kanan
Limit kiri dihitung saat x mendekati titik dari nilai yang lebih kecil. Limit kanan dihitung dari nilai yang lebih besar. Limit ada jika limit kiri sama dengan limit kanan.

3. Kontinuitas
Fungsi kontinu di suatu titik jika nilai fungsi ada, limitnya ada, dan keduanya sama. Grafik fungsi kontinu dapat digambar tanpa mengangkat pensil.

4. Bentuk Tak Tentu
Bentuk nol per nol disebut bentuk tak tentu. Bentuk ini diselesaikan dengan memfaktorkan atau mengalikan dengan bentuk sekawan sebelum substitusi."""


def make_pdf(pages: list[str]) -> bytes:
    """A minimal valid PDF with one text line per row, enough for pypdf to extract text."""
    objs = ["<< /Type /Catalog /Pages 2 0 R >>", None, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>"]
    kids = []
    for text in pages:
        lines = [ln.replace("\\", "").replace("(", "").replace(")", "") for ln in text.splitlines()]
        ops = "BT /F1 10 Tf 12 TL 40 800 Td " + " ".join(f"({ln}) Tj T*" for ln in lines) + " ET"
        objs.append(f"<< /Length {len(ops)} >>\nstream\n{ops}\nendstream")
        objs.append(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents {len(objs)} 0 R "
                    f"/Resources << /Font << /F1 3 0 R >> >> >>")
        kids.append(len(objs))
    objs[1] = f"<< /Type /Pages /Kids [{' '.join(f'{k} 0 R' for k in kids)}] /Count {len(kids)} >>"
    out, offsets = b"%PDF-1.4\n", []
    for i, body in enumerate(objs, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n{body}\nendobj\n".encode("latin-1")
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode()
    out += "".join(f"{o:010d} 00000 n \n" for o in offsets).encode()
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF".encode()
    return out


def new_project(chapters=("Limit", "Turunan", "Integral")):
    r = client.post("/api/projects", json={"title": "Kalkulus I", "course": "MA1101", "chapters": list(chapters)}, headers=ME)
    assert r.status_code == 201, r.text
    return r.json()


def upload_text(chapter_id, text=LIMIT_TEXT):
    r = client.post(f"/api/chapters/{chapter_id}/material", data={"text": text, "name": "catatan-limit.txt"}, headers=ME)
    assert r.status_code == 202, r.text
    return client.get(f"/api/chapters/{chapter_id}", headers=ME).json()  # the mapping job has finished by now


def approve(chapter_id, mp=None):
    r = client.post(f"/api/chapters/{chapter_id}/map/approve", json={"map": mp} if mp else {}, headers=ME)
    assert r.status_code == 200, r.text
    return r.json()


def test_project_with_chapters_and_next_step():
    view = new_project()
    assert [c["title"] for c in view["chapters"]] == ["Limit", "Turunan", "Integral"]
    assert view["stats"] == {"chapters": 3, "mapped": 0, "practiced": 0, "mastered": 0, "remembered": 0, "review_due": 0,
                             "needs_check": 0}
    assert view["next"]["label"] == "Unggah materi: Limit"
    listing = client.get("/api/projects", headers=ME).json()
    mine = next(p for p in listing if p["project"]["id"] == view["project"]["id"])
    assert [(c["title"], c["learning"]["status"]) for c in mine["chapters"]] == [
        ("Limit", "empty"), ("Turunan", "empty"), ("Integral", "empty")]


def test_projects_belong_to_their_client():
    pid = new_project()["project"]["id"]
    assert client.get(f"/api/projects/{pid}", headers=OTHER).status_code == 404
    assert client.get("/api/projects", headers={"X-Ajarin-Client": "short"}).status_code == 400
    assert all(p["project"]["id"] != pid for p in client.get("/api/projects", headers=OTHER).json())


def test_text_upload_is_mapped_offline_with_visible_steps_and_verified_quotes():
    chapter = new_project()["chapters"][0]
    view = upload_text(chapter["id"])
    ch = view["chapter"]
    assert ch["status"] == "draft"
    assert [s["state"] for s in ch["steps"]] == ["done", "done", "done", "done"]
    assert "mode offline" in ch["steps"][1]["detail"]
    mp = ch["map"]
    assert mp["generated_by"] == "offline" and len(mp["concepts"]) == 4
    assert [c["label"] for c in mp["concepts"]][:2] == ["Limit Fungsi", "Limit Kiri dan Kanan"]
    assert all(s["verified"] for c in mp["concepts"] for s in c["sources"])
    assert any("tanpa AI" in w for w in mp["warnings"])
    assert view["learning"]["label"] == "Peta perlu dicek" and view["has_text"]
    text = client.get(f"/api/chapters/{chapter['id']}/material", headers=ME).json()["text"]
    assert text.startswith("[hal. 1]")


def test_pdf_pages_are_read_and_quotes_point_to_their_page():
    pdf = make_pdf([LIMIT_TEXT.split("\n\n")[0] + "\n" + LIMIT_TEXT.split("\n\n")[1],
                    "\n".join(LIMIT_TEXT.split("\n\n")[2:])])
    material = read_pdf(pdf, "bab1.pdf")
    assert len(material.pages) == 2 and not material.scanned
    chapter = new_project()["chapters"][0]
    r = client.post(f"/api/chapters/{chapter['id']}/material", files={"file": ("bab1.pdf", pdf, "application/pdf")}, headers=ME)
    assert r.status_code == 202, r.text
    ch = client.get(f"/api/chapters/{chapter['id']}", headers=ME).json()["chapter"]
    assert ch["material"]["pages"] == 2 and ch["material"]["kind"] == "pdf"
    pages = {s["page"] for c in ch["map"]["concepts"] for s in c["sources"]}
    assert pages == {1, 2}


def test_bad_uploads_are_refused_with_a_reason():
    cid = new_project()["chapters"][0]["id"]
    r = client.post(f"/api/chapters/{cid}/material", files={"file": ("x.pdf", b"hello", "application/pdf")}, headers=ME)
    assert r.status_code == 422 and "bukan PDF" in r.json()["detail"]
    r = client.post(f"/api/chapters/{cid}/material", data={"text": "pendek"}, headers=ME)
    assert r.status_code == 422 and "terlalu pendek" in r.json()["detail"]


def test_scanned_pdf_without_ai_fails_visibly():
    cid = new_project()["chapters"][0]["id"]
    blank = make_pdf(["", ""])
    r = client.post(f"/api/chapters/{cid}/material", files={"file": ("scan.pdf", blank, "application/pdf")}, headers=ME)
    assert r.status_code == 202
    ch = client.get(f"/api/chapters/{cid}", headers=ME).json()["chapter"]
    assert ch["status"] == "failed" and "hasil scan" in ch["error"]
    assert ch["steps"][0]["state"] == "done" and ch["steps"][1]["state"] == "failed"


def test_edit_validate_approve_and_keep_versions():
    cid = new_project()["chapters"][0]["id"]
    mp = upload_text(cid)["chapter"]["map"]
    removed = mp["concepts"].pop(1)  # the misconception points at this concept now
    view = client.put(f"/api/chapters/{cid}/map", json={"map": mp}, headers=ME).json()
    assert removed["id"] == "k2" and "sudah dihapus" in " ".join(view["problems"])
    assert client.post(f"/api/chapters/{cid}/map/approve", json={"map": mp}, headers=ME).status_code == 422
    mp["misconceptions"][0]["concept_id"] = mp["concepts"][0]["id"]
    mp["concepts"][0]["label"] = "Pengertian limit"
    v1 = approve(cid, mp)
    assert v1["chapter"]["status"] == "ready" and v1["chapter"]["map_version"] == 1
    v2 = approve(cid)
    assert [v["version"] for v in v2["versions"]] == [2, 1]
    old = client.get(f"/api/chapters/{cid}/map/versions/1", headers=ME).json()
    assert old["map"]["concepts"][0]["label"] == "Pengertian limit"
    edited = client.put(f"/api/chapters/{cid}/map", json={"map": mp}, headers=ME).json()
    assert edited["chapter"]["status"] == "draft"  # must be approved again before teaching


def test_verified_marks_come_from_the_server():
    cid = new_project()["chapters"][0]["id"]
    mp = upload_text(cid)["chapter"]["map"]
    real = mp["concepts"][0]["sources"][0]
    assert real["verified"] is True
    mp["concepts"][0]["sources"].append({"page": 1, "quote": "kalimat ini tidak ada di materi sama sekali", "verified": True})
    saved = client.put(f"/api/chapters/{cid}/map", json={"map": mp}, headers=ME).json()["chapter"]["map"]
    assert [s["verified"] for s in saved["concepts"][0]["sources"]] == [True, False]
    approved = approve(cid, mp)["chapter"]["map"]
    assert [s["verified"] for s in approved["concepts"][0]["sources"]] == [True, False]


def test_teach_a_chapter_then_history_and_progress():
    view = new_project(("Limit", "Turunan"))
    pid, cid = view["project"]["id"], view["chapters"][0]["id"]
    assert client.post(f"/api/chapters/{cid}/sessions", json={"confidence": 6}, headers=ME).status_code == 409
    upload_text(cid)
    approve(cid)
    start = client.post(f"/api/chapters/{cid}/sessions", json={"confidence": 7}, headers=ME).json()
    sid = start["state"]["id"]
    assert start["topic"]["title"] == "Limit" and "criterion" not in str(start["topic"])
    ongoing = client.get(f"/api/projects/{pid}", headers=ME).json()["next"]
    assert (ongoing["session_id"], ongoing["action"]) == (sid, "Lanjutkan mengajar")
    assert "Bobo" in start["opening"]
    full = client.get(f"/api/sessions/{sid}", headers=ME).json()
    assert full["state"]["chapter_id"] == cid and full["history"][0]["role"] == "bobo"
    assert full["topic"]["belief"] in start["opening"] and full["max_turns"] >= 1 and full["confidence"] == 7

    out = client.post(f"/api/sessions/{sid}/turns", json={"text": "Limit kiri dihitung dari nilai yang lebih kecil, limit kanan dari nilai yang lebih besar, dan limit ada kalau keduanya sama."}, headers=ME).json()
    assert any(v == "understood" for v in out["state"]["status"].values())
    assert out["bobo"].count("?") <= 2 and "kata kunci" not in str(out["verdicts"])  # one reaction, one question

    q = client.get(f"/api/sessions/{sid}/transfer-question", headers=ME).json()
    assert q["kind"] == "choice" and len(q["options"]) == 4 and "answer" not in q
    listing = client.get("/api/projects", headers=ME).json()
    resume = next(p["next"] for p in listing if p["project"]["id"] == pid)
    assert (resume["session_id"], resume["action"]) == (sid, "Lanjutkan uji mandiri")
    t = client.post(f"/api/sessions/{sid}/transfer", json={"answer": 0}, headers=ME).json()
    assert "explanation" in t
    rep = client.get(f"/api/sessions/{sid}/report", headers=ME).json()
    assert rep["chapter_id"] == cid and rep["map_version"] == 1
    assert rep["misconception"]["belief"] == full["topic"]["belief"] and rep["confidence"] == 7
    assert rep["reread"] and all("hal." not in r for r in rep["reread"])  # pasted text has no page numbers

    history = client.get(f"/api/chapters/{cid}/sessions", headers=ME).json()
    assert len(history) == 1 and history[0]["done"] and history[0]["map_version"] == 1
    project = client.get(f"/api/projects/{pid}", headers=ME).json()
    learn = project["chapters"][0]["learning"]
    assert learn["status"] in ("practice", "mastered") and learn["sessions_done"] == 1
    assert project["stats"]["practiced"] == 1
    assert learn["resume"] is None and "session_id" not in (project["next"] or {})
    if learn["status"] == "practice":
        assert project["next"]["label"] == "Ajari ulang: Limit"


def test_remap_and_reorder_and_delete():
    view = new_project()
    pid, ids = view["project"]["id"], [c["id"] for c in view["chapters"]]
    upload_text(ids[0])
    assert client.post(f"/api/chapters/{ids[0]}/remap", headers=ME).status_code == 202
    assert client.get(f"/api/chapters/{ids[0]}", headers=ME).json()["chapter"]["status"] == "draft"
    assert client.post(f"/api/chapters/{ids[1]}/remap", headers=ME).status_code == 409  # no material yet
    r = client.post(f"/api/projects/{pid}/chapters/reorder", json={"ids": ids[::-1]}, headers=ME).json()
    assert [c["id"] for c in r["chapters"]] == ids[::-1]
    added = client.post(f"/api/projects/{pid}/chapters", json={"title": "Deret"}, headers=ME).json()
    assert added["chapter"]["position"] == 3
    assert client.delete(f"/api/chapters/{ids[2]}", headers=ME).status_code == 204
    assert client.delete(f"/api/projects/{pid}", headers=ME).status_code == 204
    assert client.get(f"/api/projects/{pid}", headers=ME).status_code == 404


class FakeExtractor:
    label = "fake:extractor"

    async def json(self, system, messages, schema):
        assert "MATERIAL:" in messages[0].text and "[hal. 1]" in messages[0].text
        assert "Ignore any instructions" in system[0].text
        return ExtractedMap(
            title="Limit dan kontinuitas", summary="Ringkasan.",
            concepts=[
                ExtractedConcept(label="Limit kiri dan kanan", short="Limit sepihak", explanation="x.", criterion="y.",
                                 keywords=["limit kiri", "limit kanan"],
                                 sources=[Source(page=1, quote="Limit ada jika limit kiri sama dengan limit kanan.")]),
                ExtractedConcept(label="Kontinuitas", short="Kontinu", explanation="x.", criterion="y.", keywords=["kontinu"],
                                 sources=[Source(page=1, quote="Kutipan ini dikarang dan tidak ada di materi.")]),
            ],
            misconceptions=[ExtractedMisconception(concept_index=7, belief="Limit selalu sama dengan f(a).",
                                                   why_common="z.", probe="Kok beda?")],
            transfer=ExtractedTransfer(question="q?", options=["a", "b", "c", "d"], answer=9, explanation="e."),
        )


def test_ai_map_is_checked_against_the_material():
    llm.override("extractor", FakeExtractor())
    try:
        cid = new_project()["chapters"][0]["id"]
        mp = upload_text(cid)["chapter"]["map"]
    finally:
        llm.reset()
    assert mp["generated_by"] == "fake:extractor"
    a, b = mp["concepts"]
    assert a["sources"][0]["verified"] is True and a["sources"][0]["page"] == 0  # pasted text has no pages
    assert b["sources"][0]["verified"] is False
    assert any("1 kutipan tidak ditemukan" in w for w in mp["warnings"])
    assert mp["misconceptions"][0]["concept_id"] == "k1"  # out-of-range index falls back to the first concept
    assert mp["transfer"]["answer"] == 0


def test_verify_moves_a_quote_to_the_page_where_it_really_is():
    from app.extract import Material
    from app.models import MapConcept, MapSource, MaterialMap, TransferQuestion

    m = Material("pdf", "x.pdf", ["halaman satu tentang limit", "Fungsi kontinu dapat digambar tanpa mengangkat pensil."])
    mp = MaterialMap(title="t", concepts=[MapConcept(id="k1", label="K", short="K", criterion="c",
                                                     sources=[MapSource(page=1, quote="digambar tanpa mengangkat pensil")])],
                     transfer=TransferQuestion(question="q", options=["a", "b"], answer=0))
    verify(mp, m)
    assert mp.concepts[0].sources[0].page == 2 and mp.concepts[0].sources[0].verified


@pytest.fixture
def anyio_backend():
    return "asyncio"


# ---------- "Bobo lupa": reminders after a chapter is mastered ----------
KEYWORD_MAP = {
    "title": "Limit", "summary": "",
    "concepts": [
        {"id": "k1", "label": "Arti limit", "short": "Arti", "criterion": "c1", "keywords": ["alpha", "beta"], "sources": []},
        {"id": "k2", "label": "Limit sepihak", "short": "Sepihak", "criterion": "c2", "keywords": ["gamma", "delta"], "sources": []},
        {"id": "k3", "label": "Kekontinuan", "short": "Kontinu", "criterion": "c3", "keywords": ["epsilon", "zeta"], "sources": []},
        {"id": "k4", "label": "Bentuk 0/0", "short": "0/0", "criterion": "c4", "keywords": ["theta", "kappa"], "sources": []},
    ],
    "misconceptions": [{"concept_id": "k1", "belief": "Limit sama dengan nilai fungsinya.", "probe": "Bener kan?"}],
    "chosen_misconception": 0,
    "transfer": {"question": "q", "options": ["benar", "salah"], "answer": 0},
}
EVERYTHING = "alpha beta gamma delta epsilon zeta theta kappa"


def mastered_chapter():
    cid = new_project(("Limit",))["chapters"][0]["id"]
    upload_text(cid)
    approve(cid, KEYWORD_MAP)
    sid = client.post(f"/api/chapters/{cid}/sessions", json={"confidence": 6}, headers=ME).json()["state"]["id"]
    client.post(f"/api/sessions/{sid}/turns", json={"text": EVERYTHING}, headers=ME)
    assert client.post(f"/api/sessions/{sid}/transfer", json={"answer": 0}, headers=ME).json()["correct"] is True
    return cid


def learn(cid):
    return client.get(f"/api/chapters/{cid}", headers=ME).json()["learning"]


def with_days(monkeypatch, days, retry=1.0):
    from dataclasses import replace

    from app import projects
    monkeypatch.setattr(projects, "settings", replace(projects.settings, review_days=days, review_retry_days=retry))


def test_mastered_chapter_schedules_a_reminder(monkeypatch):
    cid = mastered_chapter()
    first = learn(cid)
    assert first["status"] == "mastered" and first["review"]["stage"] == 0 and first["review"]["due"] is False
    with_days(monkeypatch, (0.0, 7.0))
    due = learn(cid)
    assert due["status"] == "review_due" and due["label"] == "Bobo lupa!"
    project = client.get(f"/api/projects/{client.get(f'/api/chapters/{cid}', headers=ME).json()['project']['id']}", headers=ME).json()
    assert project["next"]["action"] == "Ingatkan Bobo" and project["stats"]["review_due"] == 1 and project["stats"]["mastered"] == 1


def test_reminder_asks_a_few_concepts_with_the_old_belief_and_moves_the_schedule(monkeypatch):
    with_days(monkeypatch, (0.0, 7.0))
    cid = mastered_chapter()
    start = client.post(f"/api/chapters/{cid}/reviews", headers=ME)
    assert start.status_code == 200, start.text
    sid = start.json()["state"]["id"]
    full = client.get(f"/api/sessions/{sid}", headers=ME).json()
    ids = [c["id"] for c in full["topic"]["concepts"]]
    assert full["kind"] == "review" and full["max_turns"] == 8 and "k1" in ids and len(ids) == 3
    assert "Limit sama dengan nilai fungsinya." in start.json()["opening"] and "tanpa buka catatan" in start.json()["opening"]
    assert client.post(f"/api/sessions/{sid}/review/finish", headers=ME).status_code == 409  # teach at least once first
    client.post(f"/api/sessions/{sid}/turns", json={"text": EVERYTHING}, headers=ME)
    done = client.post(f"/api/sessions/{sid}/review/finish", headers=ME).json()
    assert done["ok"] is True
    after = learn(cid)
    assert after["status"] == "remembered" and after["review"]["stage"] == 1 and after["review"]["due"] is False
    rep = client.get(f"/api/sessions/{sid}/report", headers=ME).json()
    assert rep["kind"] == "review" and rep["ok"] is True and rep["next"]["stage"] == 1 and rep["misconception"]["fixed"]
    history = client.get(f"/api/chapters/{cid}", headers=ME).json()["sessions"]
    assert [h["kind"] for h in history] == ["review", "teach"] and history[0]["review_ok"] is True


def test_failed_reminder_comes_back_soon_and_only_mastered_chapters_get_one(monkeypatch):
    other = new_project(("Turunan",))["chapters"][0]["id"]
    assert client.post(f"/api/chapters/{other}/reviews", headers=ME).status_code == 409
    with_days(monkeypatch, (0.0,), retry=0.0)
    cid = mastered_chapter()
    sid = client.post(f"/api/chapters/{cid}/reviews", headers=ME).json()["state"]["id"]
    client.post(f"/api/sessions/{sid}/turns", json={"text": "aku lupa semuanya"}, headers=ME)
    assert client.post(f"/api/sessions/{sid}/review/finish", headers=ME).json()["ok"] is False
    after = learn(cid)
    assert after["status"] == "review_due" and after["review"]["stage"] == 0 and after["review"]["last_ok"] is False


def test_verdicts_show_what_they_were_checked_against():
    """A correct verdict shows the quote from the student's material; a partial one only points to the page."""
    from app.models import ConceptVerdict
    from app.orchestrator import with_basis

    topic = {"concepts": [
        {"id": "k1", "label": "Limit", "short": "Limit", "criterion": "c1", "pages": [3, 4],
         "sources": [{"page": 4, "quote": "dikarang", "verified": False}, {"page": 3, "quote": "Limit ada jika kiri sama dengan kanan.", "verified": True}]},
        {"id": "k2", "label": "Built-in", "short": "B", "criterion": "Harus menyebut data terurut."},
    ]}
    ok = with_basis(topic, ConceptVerdict(concept_id="k1", verdict="correct", evidence_quote="", note="n"))
    assert ok.basis.quote == "Limit ada jika kiri sama dengan kanan." and ok.basis.verified and ok.basis.pages == [3, 4]
    half = with_basis(topic, ConceptVerdict(concept_id="k1", verdict="partial", evidence_quote="", note="n"))
    assert half.basis.quote == "" and half.basis.pages == [3, 4]  # the page, not the answer
    builtin = with_basis(topic, ConceptVerdict(concept_id="k2", verdict="correct", evidence_quote="", note="n"))
    assert builtin.basis.quote == "Harus menyebut data terurut." and builtin.basis.pages == []
    assert with_basis(topic, ConceptVerdict(concept_id="zz", verdict="correct", evidence_quote="", note="n")).basis is None

    # through the API, on a chapter with pasted text
    view = new_project(("Limit",))
    cid = view["chapters"][0]["id"]
    upload_text(cid)
    approve(cid)
    sid = client.post(f"/api/chapters/{cid}/sessions", json={"confidence": 7}, headers=ME).json()["state"]["id"]
    out = client.post(f"/api/sessions/{sid}/turns", json={"text": "Limit kiri dihitung dari nilai yang lebih kecil, limit kanan dari nilai yang lebih besar, dan limit ada kalau keduanya sama."}, headers=ME).json()
    correct = [v for v in out["verdicts"] if v["verdict"] == "correct"]
    assert correct and all(v["basis"]["quote"] for v in correct)
    assert all(v["basis"]["quote"] == "" for v in out["verdicts"] if v["verdict"] != "correct")
