"""Original PDFs in Cloudflare R2 (any S3-compatible storage works).

Only the extracted text is needed for mapping and teaching, so storing the original is optional: with R2 not
configured the app works exactly as before and the "open the original PDF" button is hidden. When configured,
each uploaded PDF goes to a private bucket under materials/<chapter id>/<random>.pdf, students open it through a
presigned link that lives 5 minutes and is handed out only after the ownership check, and the object is deleted
with its chapter or project, or when the material is replaced.

Docs: https://developers.cloudflare.com/r2/examples/aws/boto3/ and .../r2/api/s3/presigned-urls/
"""
from __future__ import annotations

import asyncio
import logging
import re
import unicodedata
import uuid
from urllib.parse import quote

from .config import settings

log = logging.getLogger("ajarin.files")
LINK_SECONDS = 300
_client = None


def enabled() -> bool:
    s = settings
    return bool(s.r2_bucket and s.r2_access_key_id and s.r2_secret_access_key and (s.r2_endpoint or s.r2_account_id))


def endpoint() -> str:
    return settings.r2_endpoint or f"https://{settings.r2_account_id}.r2.cloudflarestorage.com"


def client():
    global _client
    if _client is None:
        import boto3  # imported lazily: development without R2 needs no boto3 work at startup
        from botocore.config import Config

        _client = boto3.client(
            "s3", endpoint_url=endpoint(), region_name="auto",
            aws_access_key_id=settings.r2_access_key_id, aws_secret_access_key=settings.r2_secret_access_key,
            config=Config(signature_version="s3v4", connect_timeout=5, read_timeout=60,
                          retries={"max_attempts": 3, "mode": "standard"}),
        )
    return _client


def reset() -> None:
    """Forget the client (tests switch settings)."""
    global _client
    _client = None


def new_key(chapter_id: str) -> str:
    # No owner id in the key: until login exists the owner id works like a password.
    return f"materials/{chapter_id}/{uuid.uuid4().hex}.pdf"


async def put_pdf(key: str, data: bytes) -> None:
    await asyncio.to_thread(client().put_object, Bucket=settings.r2_bucket, Key=key, Body=data,
                            ContentType="application/pdf")


def _disposition(filename: str) -> str:
    """inline; with an ASCII fallback name and the real (UTF-8) name, so browsers show it instead of downloading."""
    name = filename if filename.lower().endswith(".pdf") else f"{filename}.pdf"
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode()
    ascii_name = re.sub(r" {2,}", " ", re.sub(r'[^A-Za-z0-9._ -]', "_", ascii_name)).strip() or "materi.pdf"
    return f"inline; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(name, safe='')}"


def link(key: str, filename: str) -> str:
    """A presigned GET link that works for LINK_SECONDS. Signing is local; no request to R2."""
    return client().generate_presigned_url(
        "get_object",
        Params={"Bucket": settings.r2_bucket, "Key": key, "ResponseContentType": "application/pdf",
                "ResponseContentDisposition": _disposition(filename)},
        ExpiresIn=LINK_SECONDS,
    )


async def delete(keys: list[str | None]) -> None:
    """Best effort: a failure is logged and never blocks deleting the chapter or project itself."""
    keys = [k for k in keys if k]
    if not keys or not enabled():
        return
    try:
        for i in range(0, len(keys), 1000):
            batch = {"Objects": [{"Key": k} for k in keys[i:i + 1000]], "Quiet": True}
            await asyncio.to_thread(client().delete_objects, Bucket=settings.r2_bucket, Delete=batch)
    except Exception as e:
        log.warning("could not delete %d original file(s) from R2 (%s)", len(keys), e)
