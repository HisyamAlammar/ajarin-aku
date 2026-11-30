"""Objects shared by the API modules."""
from __future__ import annotations

from fastapi import Header, HTTPException

from .config import settings
from .identity import owner_of
from .store import make_store

store = make_store(settings)


async def owner(x_ajarin_client: str = Header(default="")) -> str:
    """Until login exists, projects belong to a random id the browser keeps in localStorage.
    Anyone holding the id can open those projects, so the web app never shows or shares it, and the server
    stores only its hash (see identity.py)."""
    who = owner_of(x_ajarin_client)
    if who is None:
        raise HTTPException(400, "Header X-Ajarin-Client tidak ada atau formatnya salah.")
    return who
