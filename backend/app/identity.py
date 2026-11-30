"""Who is calling, until login exists.

The browser keeps a random id in localStorage and sends it as X-Ajarin-Client. It works like a password: whoever
holds it can open that browser's projects. So the server never stores or logs the id itself, only a SHA-256 hash of
it; a leaked database or backup then cannot be used to open anyone's projects. When login arrives, the hash
becomes the key of an explicit "claim this browser's projects" step.
"""
from __future__ import annotations

import hashlib
import re

CLIENT_ID = re.compile(r"^[A-Za-z0-9_-]{16,64}$")


def owner_of(client_id: str) -> str | None:
    """The stored owner for a valid browser id, or None when the header is missing or malformed."""
    if not CLIENT_ID.match(client_id):
        return None
    return "b_" + hashlib.sha256(client_id.encode()).hexdigest()[:40]
