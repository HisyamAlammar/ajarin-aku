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
from .models import SessionState, now


class Conflict(Exception):
    """The session changed since it was read."""


class Store(Protocol):
    async def create(self, state: SessionState) -> None: ...
    async def get(self, session_id: str) -> SessionState | None: ...
    async def save(self, state: SessionState, expected_version: int) -> SessionState: ...
    async def add_turn(self, session_id: str, number: int, record: dict) -> None: ...
    async def ping(self) -> bool: ...
    async def close(self) -> None: ...


class MemoryStore:
    def __init__(self) -> None:
        self._sessions: dict[str, dict] = {}
        self._turns: dict[str, list[dict]] = {}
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
            "INSERT INTO sessions (id, topic_id, state, version, created_at, updated_at) VALUES ($1, $2, $3::jsonb, $4, $5, $5)",
            state.id, state.topic_id, state.model_dump_json(), state.version, state.created_at,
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
    """sessions/{id} holds the versioned state; sessions/{id}/turns/{n} keeps an audit log of each turn."""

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
