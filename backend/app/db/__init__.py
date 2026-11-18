"""PostgreSQL connection pool and migrations.

Migrations are plain SQL files in db/migrations, applied once each, in name order, at startup.
To change the schema, add a new file (002_..., 003_...); never edit one that already ran in production.
"""
from __future__ import annotations

import logging
from pathlib import Path

log = logging.getLogger("ajarin.db")
MIGRATIONS = Path(__file__).parent / "migrations"
_LOCK_ID = 7_281_431  # advisory lock so two app instances never migrate at the same time


async def create_pool(url: str):
    import asyncpg  # imported lazily so memory mode needs no database driver

    pool = await asyncpg.create_pool(url, min_size=1, max_size=10, command_timeout=15)
    await migrate(pool)
    return pool


async def migrate(pool) -> list[str]:
    applied_now = []
    async with pool.acquire() as conn:
        await conn.execute("SELECT pg_advisory_lock($1)", _LOCK_ID)
        try:
            await conn.execute(
                "CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())"
            )
            done = {r["name"] for r in await conn.fetch("SELECT name FROM schema_migrations")}
            for path in sorted(MIGRATIONS.glob("*.sql")):
                if path.name in done:
                    continue
                async with conn.transaction():
                    await conn.execute(path.read_text(encoding="utf-8"))
                    await conn.execute("INSERT INTO schema_migrations (name) VALUES ($1)", path.name)
                applied_now.append(path.name)
                log.info("applied migration %s", path.name)
        finally:
            await conn.execute("SELECT pg_advisory_unlock($1)", _LOCK_ID)
    return applied_now
