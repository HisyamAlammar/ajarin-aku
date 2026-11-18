"""Projects, chapters, material mapping and history.

Flow for one chapter: upload material -> mapping runs in the background (steps visible) -> the student checks,
edits and approves the map (every approved version is kept) -> sessions are taught with the approved map ->
history and mastery per chapter, progress per project.
"""
from __future__ import annotations

import re

from fastapi import APIRouter, BackgroundTasks, Depends, File, Form, HTTPException, UploadFile
from pydantic import BaseModel, Field

import asyncio
import logging

from . import extract, files, orchestrator, ratelimit, turnstile
from .deps import owner, store
from .models import MAX_MAP_VERSIONS, Chapter, MapVersion, MaterialMap, Project, now, public
from .projects import (MASTERED, chapter_card, learning, new_id, next_step, review_topic, session_summary, stats,
                       topic_from_map, validate_map)

router = APIRouter(prefix="/api")
log = logging.getLogger("ajarin.projects")

COLORS = ("teal", "coral", "yellow", "mint", "violet", "sky")
MAX_CHAPTERS = 40


# ---------------------------------------------------------------- payloads
class ProjectIn(BaseModel):
    title: str = Field(min_length=1, max_length=80)
    course: str = Field(default="", max_length=120)
    color: str = "teal"
    chapters: list[str] = Field(default_factory=list, max_length=MAX_CHAPTERS)


class ProjectPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=80)
    course: str | None = Field(default=None, max_length=120)
    color: str | None = None


class ChapterIn(BaseModel):
    title: str = Field(min_length=1, max_length=120)


class ChapterPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=120)


class ReorderIn(BaseModel):
    ids: list[str]


class MapIn(BaseModel):
    map: MaterialMap


class ApproveIn(BaseModel):
    map: MaterialMap | None = None


class StartIn(BaseModel):
    confidence: int = Field(ge=1, le=7)


# ---------------------------------------------------------------- helpers
async def _project(project_id: str, who: str) -> Project:
    p = await store.get_project(project_id)
    if p is None or p.owner != who:
        raise HTTPException(404, "Proyek tidak ditemukan.")
    return p


async def _chapter(chapter_id: str, who: str) -> tuple[Chapter, Project]:
    ch = await store.get_chapter(chapter_id)
    if ch is None:
        raise HTTPException(404, "Bab tidak ditemukan.")
    return ch, await _project(ch.project_id, who)


async def _touch(project: Project) -> None:
    project.updated_at = now()
    await store.save_project(project)


async def _cards(project: Project) -> list[dict]:
    cards = []
    for ch in await store.list_chapters(project.id):
        cards.append(chapter_card(ch, learning(ch, await store.list_sessions(ch.id))))
    return cards


async def _project_view(project: Project) -> dict:
    cards = await _cards(project)
    return {"project": project, "chapters": cards, "stats": stats(cards), "next": next_step(cards)}


async def _chapter_view(ch: Chapter, project: Project) -> dict:
    sessions = await store.list_sessions(ch.id)
    versions = await store.list_map_versions(ch.id)
    return {
        "chapter": ch,
        "project": {"id": project.id, "title": project.title, "color": project.color},
        "learning": learning(ch, sessions),
        "sessions": [session_summary(s) for s in sessions],
        "versions": [{"version": v.version, "approved_at": v.approved_at, "concepts": len(v.map.concepts),
                      "generated_by": v.map.generated_by} for v in versions],
        "has_text": bool(await store.get_material_text(ch.id)),
    }


def _material_from_saved(ch: Chapter, text: str) -> extract.Material:
    """Rebuild the material from the saved text (pages split on the [hal. N] markers) for a fresh mapping."""
    parts = re.split(r"\[hal\. \d+\]\n", text)
    pages = [p.strip() for p in parts if p.strip()]
    kind = ch.material.kind if ch.material else "text"
    return extract.Material(kind, ch.material.name if ch.material else ch.title, pages or [text])


async def _checked(ch: Chapter, mp: MaterialMap) -> MaterialMap:
    """Re-check every quote against the saved material, so "verified" always means the server found it there."""
    mp = mp.model_copy(deep=True)
    text = await store.get_material_text(ch.id)
    if not text:
        for c in mp.concepts:
            for s in c.sources:
                s.verified = False
        return mp
    warnings = list(mp.warnings)
    extract.verify(mp, _material_from_saved(ch, text))
    mp.warnings = warnings
    return mp


async def _store_original(ch: Chapter, material: extract.Material, data: bytes) -> str | None:
    """Keep the uploaded PDF in R2 when it is configured. A storage failure never blocks the upload:
    the map only needs the text, so the student just won't get the "open original" button."""
    if not files.enabled() or material.kind != "pdf":
        return None
    key = files.new_key(ch.id)
    try:
        await files.put_pdf(key, data)
    except Exception as e:
        log.warning("could not store the original PDF of chapter %s (%s)", ch.id, e)
        return None
    return key


async def _start_mapping(ch: Chapter, project: Project, material: extract.Material, tasks: BackgroundTasks,
                         file: str | None = None, keep_file: bool = False) -> None:
    """keep_file: re-mapping the same material keeps its stored original; a new upload replaces it."""
    old = ch.material.file if ch.material else None
    ch.material = material.info()
    ch.material.file = old if keep_file else file
    ch.status, ch.error, ch.map, ch.steps = "mapping", None, None, extract.fresh_steps()
    ch.steps[0].state = "running"
    ch.updated_at = now()
    await store.save_chapter(ch)
    await store.set_material_text(ch.id, None if material.scanned else material.marked_text())
    await _touch(project)
    tasks.add_task(extract.run, store, ch.id, material)
    if old and old != ch.material.file:
        await files.delete([old])


# ---------------------------------------------------------------- projects
@router.get("/projects")
async def list_projects(who: str = Depends(owner)):
    out = []
    for p in await store.list_projects(who):
        cards = await _cards(p)
        last = max((c["learning"]["last_at"] for c in cards if c["learning"]["last_at"]), default=None)
        out.append({"project": p, "stats": stats(cards), "next": next_step(cards), "last_session_at": last,
                    "chapters": [{"id": c["id"], "title": c["title"], "learning": {k: c["learning"][k] for k in ("status", "label")}}
                                 for c in cards]})
    return out


@router.post("/projects", status_code=201,
             dependencies=[Depends(ratelimit.limit_edits), Depends(turnstile.human("create_project"))])
async def create_project(body: ProjectIn, who: str = Depends(owner)):
    if len(await store.list_projects(who)) >= 50:
        raise HTTPException(409, "Batas 50 proyek tercapai. Hapus proyek lama dulu.")
    p = Project(id=new_id(), owner=who, title=body.title.strip(), course=body.course.strip(),
                color=body.color if body.color in COLORS else "teal")
    await store.save_project(p)
    for i, title in enumerate(t.strip() for t in body.chapters if t.strip()):
        await store.save_chapter(Chapter(id=new_id(), project_id=p.id, position=i, title=title[:120]))
    return await _project_view(p)


@router.get("/projects/{project_id}")
async def get_project(project_id: str, who: str = Depends(owner)):
    return await _project_view(await _project(project_id, who))


@router.patch("/projects/{project_id}")
async def patch_project(project_id: str, body: ProjectPatch, who: str = Depends(owner)):
    p = await _project(project_id, who)
    if body.title is not None:
        p.title = body.title.strip()
    if body.course is not None:
        p.course = body.course.strip()
    if body.color in COLORS:
        p.color = body.color
    await _touch(p)
    return await _project_view(p)


@router.delete("/projects/{project_id}", status_code=204)
async def delete_project(project_id: str, who: str = Depends(owner)):
    p = await _project(project_id, who)
    keys = [ch.material.file for ch in await store.list_chapters(p.id) if ch.material]
    await store.delete_project(p.id)
    await files.delete(keys)


# ---------------------------------------------------------------- chapters
@router.post("/projects/{project_id}/chapters", status_code=201)
async def add_chapter(project_id: str, body: ChapterIn, who: str = Depends(owner)):
    p = await _project(project_id, who)
    chapters = await store.list_chapters(p.id)
    if len(chapters) >= MAX_CHAPTERS:
        raise HTTPException(409, f"Satu proyek maksimal {MAX_CHAPTERS} bab.")
    ch = Chapter(id=new_id(), project_id=p.id, position=(chapters[-1].position + 1) if chapters else 0,
                 title=body.title.strip())
    await store.save_chapter(ch)
    await _touch(p)
    return await _chapter_view(ch, p)


@router.post("/projects/{project_id}/chapters/reorder")
async def reorder_chapters(project_id: str, body: ReorderIn, who: str = Depends(owner)):
    p = await _project(project_id, who)
    chapters = {c.id: c for c in await store.list_chapters(p.id)}
    if sorted(body.ids) != sorted(chapters):
        raise HTTPException(400, "Urutan harus memuat semua bab di proyek ini.")
    for i, cid in enumerate(body.ids):
        chapters[cid].position = i
        await store.save_chapter(chapters[cid])
    await _touch(p)
    return await _project_view(p)


@router.get("/chapters/{chapter_id}")
async def get_chapter(chapter_id: str, who: str = Depends(owner)):
    ch, p = await _chapter(chapter_id, who)
    return await _chapter_view(ch, p)


@router.patch("/chapters/{chapter_id}")
async def patch_chapter(chapter_id: str, body: ChapterPatch, who: str = Depends(owner)):
    ch, p = await _chapter(chapter_id, who)
    if body.title is not None:
        ch.title = body.title.strip()
        ch.updated_at = now()
        await store.save_chapter(ch)
    return await _chapter_view(ch, p)


@router.delete("/chapters/{chapter_id}", status_code=204)
async def delete_chapter(chapter_id: str, who: str = Depends(owner)):
    ch, p = await _chapter(chapter_id, who)
    await store.delete_chapter(ch.id)
    await files.delete([ch.material.file if ch.material else None])
    await _touch(p)


# ---------------------------------------------------------------- material and map
@router.post("/chapters/{chapter_id}/material", status_code=202,
             dependencies=[Depends(ratelimit.limit_uploads), Depends(turnstile.human("upload"))])
async def upload_material(chapter_id: str, tasks: BackgroundTasks, who: str = Depends(owner),
                          file: UploadFile | None = File(default=None), text: str | None = Form(default=None),
                          name: str | None = Form(default=None)):
    ch, p = await _chapter(chapter_id, who)
    if ch.status == "mapping":
        raise HTTPException(409, "Materi bab ini sedang dipetakan. Tunggu sampai selesai.")
    try:
        data = b""
        if file is not None:
            data = await file.read(extract.MAX_BYTES + 1)
            # pypdf is pure Python and can take seconds on a 150-page file: parse in a thread so that
            # one upload does not freeze every other request on the event loop.
            material = await asyncio.to_thread(extract.read_pdf, data, (file.filename or "materi.pdf")[:120])
        elif text:
            material = extract.read_text(text, (name or "Teks yang ditempel")[:120])
        else:
            raise extract.MaterialError("Pilih file PDF atau tempel teks materinya.")
    except extract.MaterialError as e:
        raise HTTPException(422, str(e))
    await _start_mapping(ch, p, material, tasks, file=await _store_original(ch, material, data))
    return await _chapter_view(ch, p)


@router.post("/chapters/{chapter_id}/remap", status_code=202,
             dependencies=[Depends(ratelimit.limit_uploads), Depends(turnstile.human("remap"))])
async def remap(chapter_id: str, tasks: BackgroundTasks, who: str = Depends(owner)):
    ch, p = await _chapter(chapter_id, who)
    if ch.status == "mapping":
        raise HTTPException(409, "Materi bab ini sedang dipetakan.")
    text = await store.get_material_text(ch.id)
    if not text:
        raise HTTPException(409, "Teks materi tidak tersimpan (misalnya PDF hasil scan). Unggah ulang file-nya.")
    await _start_mapping(ch, p, _material_from_saved(ch, text), tasks, keep_file=True)
    return await _chapter_view(ch, p)


@router.get("/chapters/{chapter_id}/material")
async def material_text(chapter_id: str, who: str = Depends(owner)):
    ch, _ = await _chapter(chapter_id, who)
    return {"material": ch.material, "text": await store.get_material_text(ch.id)}


@router.get("/chapters/{chapter_id}/material/file")
async def material_file(chapter_id: str, who: str = Depends(owner)):
    """A short-lived link to the original PDF, handed out only to the chapter's owner."""
    ch, _ = await _chapter(chapter_id, who)
    if not (ch.material and ch.material.file and files.enabled()):
        raise HTTPException(404, "File asli bab ini tidak disimpan.")
    return {"url": files.link(ch.material.file, ch.material.name), "expires_in": files.LINK_SECONDS}


@router.put("/chapters/{chapter_id}/map", dependencies=[Depends(ratelimit.limit_edits)])
async def save_map(chapter_id: str, body: MapIn, who: str = Depends(owner)):
    ch, p = await _chapter(chapter_id, who)
    if ch.status in ("empty", "mapping"):
        raise HTTPException(409, "Belum ada peta untuk diubah.")
    ch.map = await _checked(ch, body.map)
    if ch.status == "ready":
        ch.status = "draft"  # an edited map must be approved again before the next session
    ch.updated_at = now()
    await store.save_chapter(ch)
    view = await _chapter_view(ch, p)
    view["problems"] = validate_map(ch.map)
    return view


@router.post("/chapters/{chapter_id}/map/approve", dependencies=[Depends(ratelimit.limit_edits)])
async def approve_map(chapter_id: str, body: ApproveIn, who: str = Depends(owner)):
    ch, p = await _chapter(chapter_id, who)
    if ch.status in ("empty", "mapping", "failed"):
        raise HTTPException(409, "Belum ada peta untuk disetujui.")
    if ch.map_version >= MAX_MAP_VERSIONS:
        raise HTTPException(409, f"Satu bab menyimpan paling banyak {MAX_MAP_VERSIONS} versi peta. "
                                 "Buat bab baru kalau materinya berubah banyak.")
    mp = await _checked(ch, body.map) if body.map else ch.map
    if mp is None:
        raise HTTPException(409, "Belum ada peta untuk disetujui.")
    problems = validate_map(mp)
    if problems:
        raise HTTPException(422, " ".join(problems))
    ch.map, ch.map_version, ch.status = mp, ch.map_version + 1, "ready"
    ch.updated_at = now()
    await store.add_map_version(MapVersion(chapter_id=ch.id, version=ch.map_version, map=mp))
    await store.save_chapter(ch)
    await _touch(p)
    return await _chapter_view(ch, p)


@router.get("/chapters/{chapter_id}/map/versions/{version}")
async def map_version(chapter_id: str, version: int, who: str = Depends(owner)):
    ch, _ = await _chapter(chapter_id, who)
    for v in await store.list_map_versions(ch.id):
        if v.version == version:
            return v
    raise HTTPException(404, "Versi peta tidak ditemukan.")


# ---------------------------------------------------------------- teaching
@router.post("/chapters/{chapter_id}/sessions",
             dependencies=[Depends(ratelimit.limit_sessions), Depends(turnstile.human("start_session"))])
async def start_session(chapter_id: str, body: StartIn, who: str = Depends(owner)):
    ch, p = await _chapter(chapter_id, who)
    versions = await store.list_map_versions(ch.id)
    if ch.status != "ready" or not versions:
        raise HTTPException(409, "Setujui peta materi bab ini dulu sebelum mengajari Bobo.")
    topic = topic_from_map(ch, p, versions[0], await store.get_material_text(ch.id))
    state = await orchestrator.start_topic(store, topic, body.confidence, owner=who, project_id=p.id,
                                           chapter_id=ch.id, map_version=versions[0].version)
    await _touch(p)
    return {"state": public(state), "opening": state.history[0].text, "topic": orchestrator.public_topic(topic)}


@router.post("/chapters/{chapter_id}/reviews",
             dependencies=[Depends(ratelimit.limit_sessions), Depends(turnstile.human("start_review"))])
async def start_review(chapter_id: str, who: str = Depends(owner)):
    """'Bobo lupa': re-teach a few concepts of a mastered chapter from memory."""
    ch, p = await _chapter(chapter_id, who)
    sessions = await store.list_sessions(ch.id)
    learn = learning(ch, sessions)
    if learn["status"] not in MASTERED:
        raise HTTPException(409, "Pengingat terbuka setelah bab ini dikuasai (skor 80 ke atas dan uji mandiri benar).")
    versions = await store.list_map_versions(ch.id)
    last_teach = next(s for s in sessions if s.kind == "teach" and s.phase == "done")
    base = topic_from_map(ch, p, versions[0], await store.get_material_text(ch.id))
    topic = review_topic(base, last_teach.status, learn["review"]["stage"] if learn["review"] else 0)
    state = await orchestrator.start_review(store, topic, owner=who, project_id=p.id, chapter_id=ch.id,
                                            map_version=versions[0].version)
    await _touch(p)
    return {"state": public(state), "opening": state.history[0].text, "topic": orchestrator.public_topic(topic)}


@router.get("/chapters/{chapter_id}/sessions")
async def chapter_sessions(chapter_id: str, who: str = Depends(owner)):
    ch, _ = await _chapter(chapter_id, who)
    return [session_summary(s) for s in await store.list_sessions(ch.id)]
