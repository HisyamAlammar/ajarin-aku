"""Session storage.

FirestoreStore keeps everything in Cloud Firestore (nothing on your laptop).
MemoryStore is only for quick tests; data is lost when the server restarts.

Every save carries the version the caller read. If someone else saved in between,
the save is refused (Conflict), so two requests can never overwrite Bobo's state silently.
"""
from __future__ import annotations

import asyncio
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


def make_store(settings: Settings) -> Store:
    if settings.store == "firestore":
        return FirestoreStore(settings.gcp_project, settings.firestore_database)
    return MemoryStore()
