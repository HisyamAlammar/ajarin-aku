"""Objects shared by the API modules."""
from __future__ import annotations

import re

from fastapi import Header, HTTPException

from .config import settings
from .store import make_store

store = make_store(settings)

_CLIENT = re.compile(r"^[A-Za-z0-9_-]{16,64}$")


async def owner(x_ajarin_client: str = Header(default="")) -> str:
    """Until login exists, projects belong to a random id the browser keeps in localStorage.
    Anyone holding the id can open those projects, so the web app never shows or shares it."""
    if not _CLIENT.match(x_ajarin_client):
        raise HTTPException(400, "Header X-Ajarin-Client tidak ada atau formatnya salah.")
    return x_ajarin_client
