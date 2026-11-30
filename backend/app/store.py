"""Session storage.

PostgresStore is the real one (on the VPS, through DATABASE_URL).
MemoryStore is only for quick tests; data is lost when the server restarts.
FirestoreStore is kept for the old Google Cloud setup.

Every save carries the version the caller read. If someone else saved in between,
the save is refused (Conflict), so two requests can never overwrite Bobo's state silently.
"""
from __future__ import annotations

import asyncio
import json
from typing import Protocol

from .config import Settings
from .models import Chapter, MapVersion, Project, SessionState, now


class Conflict(Exception):
    """The session changed since it was read."""


class Store(Protocol):
    # sessions
    async def create(self, state: SessionState) -> None: ...
    async def get(self, session_id: str) -> SessionState | None: ...
    async def save(self, state: SessionState, expected_version: int) -> SessionState: ...
    async def add_turn(self, session_id: str, number: int, record: dict) -> None: ...
    async def list_sessions(self, chapter_id: str, limit: int = 50) -> list[SessionState]: ...
    # projects, chapters, map versions
    async def save_project(self, project: Project) -> None: ...
    async def get_project(self, project_id: str) -> Project | None: ...
    async def list_projects(self, owner: str) -> list[Project]: ...
    async def delete_project(self, project_id: str) -> None: ...
    async def save_chapter(self, chapter: Chapter) -> None: ...
    async def update_chapter(self, chapter: Chapter) -> bool: ...  # only if it still exists; False = it was deleted
    async def get_chapter(self, chapter_id: str) -> Chapter | None: ...
    async def list_chapters(self, project_id: str) -> list[Chapter]: ...
    async def delete_chapter(self, chapter_id: str) -> None: ...
    async def set_material_text(self, chapter_id: str, text: str | None) -> None: ...
    async def get_material_text(self, chapter_id: str) -> str | None: ...
    async def add_map_version(self, version: MapVersion) -> None: ...
    async def list_map_versions(self, chapter_id: str) -> list[MapVersion]: ...
    # health
    async def ping(self) -> bool: ...
    async def close(self) -> None: ...


class MemoryStore:
    def __init__(self) -> None:
        self._sessions: dict[str, dict] = {}
        self._turns: dict[str, list[dict]] = {}
        self._projects: dict[str, dict] = {}
        self._chapters: dict[str, dict] = {}
        self._texts: dict[str, str] = {}
        self._versions: dict[str, list[dict]] = {}
        self._lock = asyncio.Lock()

    async def create(self, state: SessionState) -> None:
        async with self._lock:
            self._sessions[state.id] = state.model_dump(mode="json")
            self._turns[state.id] = []

    async def get(self, session_id: str) -> SessionState | None:
        data = self._sessions.get(session_id)
        return SessionState.model_validate(data) if data else None

    async def save(self, state: SessionState, expected_version: int) -> SessionState:
        async with self._lock:
            current = self._sessions.get(state.id)
            if current is None or current["version"] != expected_version:
                raise Conflict(state.id)
            state.version = expected_version + 1
            state.updated_at = now()
            self._sessions[state.id] = state.model_dump(mode="json")
            return state

    async def add_turn(self, session_id: str, number: int, record: dict) -> None:
        self._turns.setdefault(session_id, []).append({"number": number, **record})

    async def list_sessions(self, chapter_id: str, limit: int = 50) -> list[SessionState]:
        rows = [SessionState.model_validate(d) for d in self._sessions.values() if d.get("chapter_id") == chapter_id]
        return sorted(rows, key=lambda s: s.created_at, reverse=True)[:limit]

    async def save_project(self, project: Project) -> None:
        self._projects[project.id] = project.model_dump(mode="json")

    async def get_project(self, project_id: str) -> Project | None:
        data = self._projects.get(project_id)
        return Project.model_validate(data) if data else None

    async def list_projects(self, owner: str) -> list[Project]:
        rows = [Project.model_validate(d) for d in self._projects.values() if d["owner"] == owner]
        return sorted(rows, key=lambda p: p.updated_at, reverse=True)

    async def delete_project(self, project_id: str) -> None:
        for ch in await self.list_chapters(project_id):
            await self.delete_chapter(ch.id)
        self._projects.pop(project_id, None)

    async def save_chapter(self, chapter: Chapter) -> None:
        self._chapters[chapter.id] = chapter.model_dump(mode="json")

    async def update_chapter(self, chapter: Chapter) -> bool:
        if chapter.id not in self._chapters:
            return False
        self._chapters[chapter.id] = chapter.model_dump(mode="json")
        return True

    async def get_chapter(self, chapter_id: str) -> Chapter | None:
        data = self._chapters.get(chapter_id)
        return Chapter.model_validate(data) if data else None

    async def list_chapters(self, project_id: str) -> list[Chapter]:
        rows = [Chapter.model_validate(d) for d in self._chapters.values() if d["project_id"] == project_id]
        return sorted(rows, key=lambda c: (c.position, c.created_at))

    async def delete_chapter(self, chapter_id: str) -> None:
        self._chapters.pop(chapter_id, None)
        self._texts.pop(chapter_id, None)
        self._versions.pop(chapter_id, None)
        for sid in [k for k, d in self._sessions.items() if d.get("chapter_id") == chapter_id]:
            self._sessions.pop(sid, None)
            self._turns.pop(sid, None)

    async def set_material_text(self, chapter_id: str, text: str | None) -> None:
        if text is None:
            self._texts.pop(chapter_id, None)
        else:
            self._texts[chapter_id] = text

    async def get_material_text(self, chapter_id: str) -> str | None:
        return self._texts.get(chapter_id)

    async def add_map_version(self, version: MapVersion) -> None:
        self._versions.setdefault(version.chapter_id, []).append(version.model_dump(mode="json"))

    async def list_map_versions(self, chapter_id: str) -> list[MapVersion]:
        rows = [MapVersion.model_validate(d) for d in self._versions.get(chapter_id, [])]
        return sorted(rows, key=lambda v: v.version, reverse=True)

    async def ping(self) -> bool:
        return True

    async def close(self) -> None:
        return None


class PostgresStore:
    """sessions holds the versioned state as JSON; turns keeps an audit log of each turn (see db/migrations)."""

    def __init__(self, url: str) -> None:
        self._url = url
        self._pool = None
        self._lock = asyncio.Lock()

    async def pool(self):
        if self._pool is None:
            async with self._lock:
                if self._pool is None:
                    from .db import create_pool

                    self._pool = await create_pool(self._url)
        return self._pool

    async def create(self, state: SessionState) -> None:
        pool = await self.pool()
        await pool.execute(
            "INSERT INTO sessions (id, topic_id, state, version, created_at, updated_at, owner, chapter_id)"
            " VALUES ($1, $2, $3::jsonb, $4, $5, $5, $6, $7)",
            state.id, state.topic_id, state.model_dump_json(), state.version, state.created_at,
            state.owner or None, state.chapter_id,
        )

    async def get(self, session_id: str) -> SessionState | None:
        pool = await self.pool()
        raw = await pool.fetchval("SELECT state FROM sessions WHERE id = $1", session_id)
        return SessionState.model_validate_json(raw) if raw else None

    async def save(self, state: SessionState, expected_version: int) -> SessionState:
        pool = await self.pool()
        saved = state.model_copy(update={"version": expected_version + 1, "updated_at": now()})
        row = await pool.fetchval(
            "UPDATE sessions SET state = $1::jsonb, version = $2, updated_at = $3 WHERE id = $4 AND version = $5 RETURNING version",
            saved.model_dump_json(), saved.version, saved.updated_at, state.id, expected_version,
        )
        if row is None:
            raise Conflict(state.id)
        state.version, state.updated_at = saved.version, saved.updated_at
        return state

    async def add_turn(self, session_id: str, number: int, record: dict) -> None:
        pool = await self.pool()
        await pool.execute(
            "INSERT INTO turns (session_id, number, record) VALUES ($1, $2, $3::jsonb) ON CONFLICT DO NOTHING",
            session_id, number, json.dumps(record, ensure_ascii=False, default=str),
        )

    async def list_sessions(self, chapter_id: str, limit: int = 50) -> list[SessionState]:
        pool = await self.pool()
        rows = await pool.fetch(
            "SELECT state FROM sessions WHERE chapter_id = $1 ORDER BY created_at DESC LIMIT $2", chapter_id, limit
        )
        return [SessionState.model_validate_json(r["state"]) for r in rows]

    async def save_project(self, project: Project) -> None:
        pool = await self.pool()
        await pool.execute(
            "INSERT INTO projects (id, owner, data, created_at, updated_at) VALUES ($1, $2, $3::jsonb, $4, $5)"
            " ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, updated_at = EXCLUDED.updated_at",
            project.id, project.owner, project.model_dump_json(), project.created_at, project.updated_at,
        )

    async def get_project(self, project_id: str) -> Project | None:
        pool = await self.pool()
        raw = await pool.fetchval("SELECT data FROM projects WHERE id = $1", project_id)
        return Project.model_validate_json(raw) if raw else None

    async def list_projects(self, owner: str) -> list[Project]:
        pool = await self.pool()
        rows = await pool.fetch("SELECT data FROM projects WHERE owner = $1 ORDER BY updated_at DESC", owner)
        return [Project.model_validate_json(r["data"]) for r in rows]

    async def delete_project(self, project_id: str) -> None:
        pool = await self.pool()
        await pool.execute("DELETE FROM projects WHERE id = $1", project_id)

    async def save_chapter(self, chapter: Chapter) -> None:
        pool = await self.pool()
        await pool.execute(
            "INSERT INTO chapters (id, project_id, position, data, updated_at) VALUES ($1, $2, $3, $4::jsonb, $5)"
            " ON CONFLICT (id) DO UPDATE SET position = EXCLUDED.position, data = EXCLUDED.data, updated_at = EXCLUDED.updated_at",
            chapter.id, chapter.project_id, chapter.position, chapter.model_dump_json(), chapter.updated_at,
        )

    async def update_chapter(self, chapter: Chapter) -> bool:
        pool = await self.pool()
        done = await pool.execute(
            "UPDATE chapters SET position = $2, data = $3::jsonb, updated_at = $4 WHERE id = $1",
            chapter.id, chapter.position, chapter.model_dump_json(), chapter.updated_at,
        )
        return done != "UPDATE 0"

    async def get_chapter(self, chapter_id: str) -> Chapter | None:
        pool = await self.pool()
        raw = await pool.fetchval("SELECT data FROM chapters WHERE id = $1", chapter_id)
        return Chapter.model_validate_json(raw) if raw else None

    async def list_chapters(self, project_id: str) -> list[Chapter]:
        pool = await self.pool()
        rows = await pool.fetch("SELECT data FROM chapters WHERE project_id = $1 ORDER BY position, id", project_id)
        return [Chapter.model_validate_json(r["data"]) for r in rows]

    async def fail_interrupted_mappings(self, message: str) -> int:
        pool = await self.pool()
        done = await pool.execute(
            "UPDATE chapters SET data = data || jsonb_build_object('status', 'failed', 'error', $1::text, 'steps', '[]'::jsonb) "
            "WHERE data->>'status' = 'mapping'", message)
        return int(done.split()[-1])

    async def delete_chapter(self, chapter_id: str) -> None:
        pool = await self.pool()
        await pool.execute("DELETE FROM chapters WHERE id = $1", chapter_id)

    async def set_material_text(self, chapter_id: str, text: str | None) -> None:
        pool = await self.pool()
        await pool.execute("UPDATE chapters SET material_text = $2 WHERE id = $1", chapter_id, text)

    async def get_material_text(self, chapter_id: str) -> str | None:
        pool = await self.pool()
        return await pool.fetchval("SELECT material_text FROM chapters WHERE id = $1", chapter_id)

    async def add_map_version(self, version: MapVersion) -> None:
        pool = await self.pool()
        await pool.execute(
            "INSERT INTO map_versions (chapter_id, version, map, approved_at) VALUES ($1, $2, $3::jsonb, $4)",
            version.chapter_id, version.version, version.map.model_dump_json(), version.approved_at,
        )

    async def list_map_versions(self, chapter_id: str) -> list[MapVersion]:
        pool = await self.pool()
        rows = await pool.fetch(
            "SELECT chapter_id, version, map, approved_at FROM map_versions WHERE chapter_id = $1 ORDER BY version DESC",
            chapter_id,
        )
        return [MapVersion(chapter_id=r["chapter_id"], version=r["version"], map=json.loads(r["map"]),
                           approved_at=r["approved_at"]) for r in rows]

    async def ping(self) -> bool:
        try:
            pool = await self.pool()
            return await pool.fetchval("SELECT 1") == 1
        except Exception:
            return False

    async def close(self) -> None:
        if self._pool is not None:
            await self._pool.close()
            self._pool = None


class FirestoreStore:
    """sessions/{id} holds the versioned state; sessions/{id}/turns/{n} keeps an audit log of each turn.
    Legacy: projects and chapters are only implemented for PostgreSQL and memory."""

    def __getattr__(self, name: str):
        raise NotImplementedError(f"{name} needs STORE=postgres or STORE=memory")

    def __init__(self, project: str, database: str = "(default)") -> None:
        from google.cloud import firestore  # imported lazily so memory mode needs no credentials

        self._fs = firestore
        self._db = firestore.AsyncClient(project=project or None, database=database)
        self._col = self._db.collection("sessions")

    async def create(self, state: SessionState) -> None:
        await self._col.document(state.id).create(state.model_dump(mode="json"))

    async def get(self, session_id: str) -> SessionState | None:
        snap = await self._col.document(session_id).get()
        return SessionState.model_validate(snap.to_dict()) if snap.exists else None

    async def save(self, state: SessionState, expected_version: int) -> SessionState:
        ref = self._col.document(state.id)
        transaction = self._db.transaction()
        fs = self._fs

        @fs.async_transactional
        async def _write(tx):
            snap = await ref.get(transaction=tx)
            if not snap.exists or snap.get("version") != expected_version:
                raise Conflict(state.id)
            state.version = expected_version + 1
            state.updated_at = now()
            tx.set(ref, state.model_dump(mode="json"))

        await _write(transaction)
        return state

    async def add_turn(self, session_id: str, number: int, record: dict) -> None:
        await self._col.document(session_id).collection("turns").document(f"{number:03d}").set(
            {"number": number, **record}
        )

    async def ping(self) -> bool:
        return True

    async def close(self) -> None:
        return None


def make_store(settings: Settings) -> Store:
    if settings.store == "postgres":
        return PostgresStore(settings.database_url)
    if settings.store == "firestore":
        return FirestoreStore(settings.gcp_project, settings.firestore_database)
    return MemoryStore()
