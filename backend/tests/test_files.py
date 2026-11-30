"""Original PDFs in R2: stored on upload, opened through a short presigned link by the owner only, and deleted
with the material, chapter or project. R2 is replaced by moto's in-process S3."""
import os
from urllib.parse import parse_qs, urlparse

os.environ["MOTO_S3_CUSTOM_ENDPOINTS"] = "https://acc123.r2.cloudflarestorage.com"

import boto3  # noqa: E402
import pytest  # noqa: E402
from moto import mock_aws  # noqa: E402

from app import files  # noqa: E402
from app.config import Settings  # noqa: E402
from test_projects import LIMIT_TEXT, ME, OTHER, client, make_pdf, new_project  # noqa: E402

BUCKET = "ajarin-materi"
PDF = make_pdf(["Limit fungsi adalah nilai yang didekati f(x) ketika x mendekati titik c.",
                "Limit ada jika limit kiri sama dengan limit kanan. Fungsi kontinu jika nilainya sama dengan limitnya."])


@pytest.fixture
def r2(monkeypatch):
    monkeypatch.setattr(files, "settings", Settings(r2_account_id="acc123", r2_bucket=BUCKET,
                                                    r2_access_key_id="test-key", r2_secret_access_key="test-secret"))
    files.reset()
    with mock_aws():
        s3 = boto3.client("s3", endpoint_url=files.endpoint(), region_name="us-east-1",
                          aws_access_key_id="test-key", aws_secret_access_key="test-secret")
        s3.create_bucket(Bucket=BUCKET)
        yield s3
    files.reset()


def keys(s3) -> list[str]:
    return [o["Key"] for o in s3.list_objects_v2(Bucket=BUCKET).get("Contents", [])]


def upload_pdf(chapter_id, name="Bab 1 – Limit & Kontinuitas.pdf", data=PDF):
    r = client.post(f"/api/chapters/{chapter_id}/material", files={"file": (name, data, "application/pdf")}, headers=ME)
    assert r.status_code == 202, r.text
    return r.json()["chapter"]


def test_pdf_is_stored_privately_and_opened_with_a_short_link(r2):
    cid = new_project(["Limit"])["chapters"][0]["id"]
    ch = upload_pdf(cid)
    key = ch["material"]["file"]
    assert key.startswith(f"materials/{cid}/") and key.endswith(".pdf") and ME["X-Ajarin-Client"] not in key
    obj = r2.get_object(Bucket=BUCKET, Key=key)
    assert obj["Body"].read() == PDF and obj["ContentType"] == "application/pdf"

    r = client.get(f"/api/chapters/{cid}/material/file", headers=ME)
    assert r.status_code == 200 and r.json()["expires_in"] == 300
    url = urlparse(r.json()["url"])
    q = parse_qs(url.query)
    assert url.netloc == "acc123.r2.cloudflarestorage.com" and url.path == f"/{BUCKET}/{key}"
    assert q["X-Amz-Expires"] == ["300"] and "X-Amz-Signature" in q
    assert q["response-content-type"] == ["application/pdf"]
    disposition = q["response-content-disposition"][0]
    assert disposition.startswith('inline; filename="Bab 1 Limit _ Kontinuitas.pdf"')
    assert "filename*=UTF-8''Bab%201%20%E2%80%93%20Limit%20%26%20Kontinuitas.pdf" in disposition

    # Someone else's browser gets nothing, not even a hint that the chapter exists.
    assert client.get(f"/api/chapters/{cid}/material/file", headers=OTHER).status_code == 404


def test_remap_keeps_the_original_and_a_new_upload_replaces_it(r2):
    cid = new_project(["Limit"])["chapters"][0]["id"]
    first = upload_pdf(cid)["material"]["file"]
    assert client.post(f"/api/chapters/{cid}/remap", headers=ME).status_code == 202
    assert client.get(f"/api/chapters/{cid}", headers=ME).json()["chapter"]["material"]["file"] == first

    second = upload_pdf(cid, name="limit-v2.pdf")["material"]["file"]
    assert second != first and keys(r2) == [second]

    # Switching to pasted text removes the stored PDF too.
    r = client.post(f"/api/chapters/{cid}/material", data={"text": LIMIT_TEXT}, headers=ME)
    assert r.status_code == 202 and r.json()["chapter"]["material"]["file"] is None
    assert keys(r2) == []
    assert client.get(f"/api/chapters/{cid}/material/file", headers=ME).status_code == 404


def test_deleting_a_chapter_or_project_deletes_its_files(r2):
    view = new_project(["Limit", "Turunan", "Integral"])
    a, b, c = (ch["id"] for ch in view["chapters"])
    ka, kb = upload_pdf(a)["material"]["file"], upload_pdf(b)["material"]["file"]
    assert sorted(keys(r2)) == sorted([ka, kb])
    assert client.delete(f"/api/chapters/{a}", headers=ME).status_code == 204
    assert keys(r2) == [kb]
    assert client.delete(f"/api/projects/{view['project']['id']}", headers=ME).status_code == 204
    assert keys(r2) == []


def test_storage_trouble_never_blocks_the_upload(r2, monkeypatch):
    async def broken(key, data):
        raise ConnectionError("R2 unreachable")
    monkeypatch.setattr(files, "put_pdf", broken)
    cid = new_project(["Limit"])["chapters"][0]["id"]
    ch = upload_pdf(cid)
    assert ch["material"]["file"] is None and ch["status"] in ("mapping", "draft")
    assert client.get(f"/api/chapters/{cid}/material/file", headers=ME).status_code == 404


def test_without_r2_only_the_text_is_kept(monkeypatch):
    monkeypatch.setattr(files, "settings", Settings(r2_bucket="", r2_access_key_id="", r2_secret_access_key=""))
    cid = new_project(["Limit"])["chapters"][0]["id"]
    assert upload_pdf(cid)["material"]["file"] is None
    assert client.get(f"/api/chapters/{cid}/material/file", headers=ME).status_code == 404


def test_odd_file_names_cannot_break_the_header():
    d = files._disposition('a"b\r\nSet-Cookie: x=1')
    assert "\r" not in d and "\n" not in d and d.count('"') == 2
    assert files._disposition("ringkasan").endswith("filename*=UTF-8''ringkasan.pdf")


def test_production_refuses_half_configured_r2():
    half = Settings(r2_bucket="ajarin-materi", r2_access_key_id="", r2_secret_access_key="", r2_account_id="acc")
    assert any("R2 is half configured" in p for p in half.production_problems())
    full = Settings(r2_bucket="b", r2_access_key_id="k", r2_secret_access_key="s", r2_account_id="acc")
    assert not any("R2" in p for p in full.production_problems())
