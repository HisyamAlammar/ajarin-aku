"""Ajarin Aku API (FastAPI). Run locally: uvicorn app.main:app --reload --port 8000"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware

from . import budget, files, llm, orchestrator, ratelimit, turnstile
from .api_projects import router as projects_router
from .config import settings
from .deps import owner, store
from .models import CreateSessionIn, SessionState, TransferIn, TurnIn, TurnOut, public
from .projects import review_plan
from .report import build_report
from .store import Conflict
from .topics import all_topics

logging.basicConfig(level=logging.INFO)
log = logging.getLogger("ajarin")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    if settings.production:
        problems = settings.production_problems()
        if problems:
            raise RuntimeError("APP_ENV=production but: " + "; ".join(problems))
        llm.configure(settings)  # raises if a configured provider has no key
        if not await store.ping():
            raise RuntimeError("cannot reach the database at DATABASE_URL")
        if not turnstile.enabled():
            log.warning("TURNSTILE_OPTIONAL=1: expensive actions are protected by rate limits only")
    if hasattr(type(store), "fail_interrupted_mappings"):  # one API process: nothing else can still be mapping
        try:
            n = await store.fail_interrupted_mappings("Pemetaan terputus karena server dimulai ulang. Unggah materinya lagi.")
            if n:
                log.warning("marked %d interrupted mapping(s) as failed", n)
        except Exception as e:
            log.warning("could not check interrupted mappings (%s)", e)
    log.info("store=%s agents=%s turnstile=%s", settings.store, llm.describe(), turnstile.enabled())
    yield
    await store.close()
    await ratelimit.close()
    await turnstile.close()


# The interactive API docs are for development only.
_docs = not settings.production
app = FastAPI(title="Ajarin Aku API", version="0.2.0", lifespan=lifespan, docs_url="/docs" if _docs else None,
              redoc_url=None, openapi_url="/openapi.json" if _docs else None)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    allow_headers=["Content-Type", "X-Ajarin-Client", turnstile.HEADER],
    expose_headers=["X-Human-Check", "Retry-After"],
)
app.include_router(projects_router)


async def mine(session_id: str, who: str = Depends(owner)) -> SessionState:
    """Session routes only work for the browser that started the session. A session id appears in the address bar
    (#/sesi/<id>), so knowing it must not be enough to read the transcript or answer for the student.
    Another owner gets the same 404 as a session that does not exist."""
    state = await store.get(session_id)
    if state is None or state.owner != who:
        raise _not_found(session_id)
    return state


def _not_found(session_id: str) -> HTTPException:
    return HTTPException(404, f"Sesi {session_id} tidak ditemukan.")


JSON_BODY_LIMIT = 1_000_000  # bytes; only PDF/text uploads (.../material) may be bigger, and they have their own cap


@app.middleware("http")
async def limit_json_bodies(request: Request, call_next):
    """Refuse oversized bodies before rate limits, Turnstile or owner checks spend any work on them.
    Caddy enforces the same limits in production; this covers running without it. A body sent without
    a Content-Length (chunked) is left to Caddy."""
    if request.method in ("POST", "PUT", "PATCH") and not request.url.path.endswith("/material"):
        size = request.headers.get("content-length", "")
        if size.isdigit() and int(size) > JSON_BODY_LIMIT:
            return JSONResponse({"detail": "Isian terlalu besar."}, status_code=413)
    return await call_next(request)


@app.get("/api/health")
async def health():
    db_ok = await store.ping()
    redis_ok = await ratelimit.ping()
    await budget.refresh()
    return {
        "ok": db_ok and redis_ok is not False,
        "offline": llm.is_offline("evaluator"),
        "store": settings.store,
        "db": db_ok,
        "redis": redis_ok,
        "turnstile": turnstile.enabled(),
        "files": files.enabled(),
        "agents": llm.describe(),
        "ai_budget": budget.state(),  # off | ok | exhausted (then offline mode until midnight WIB)
    }


@app.get("/api/config")
async def public_config():
    """Public settings the web app needs at runtime (one image serves every environment)."""
    return {"turnstile_site_key": turnstile.site_key()}


@app.get("/api/topics")
async def topics():
    return [
        {
            "id": t["id"],
            "title": t["title"],
            "course": t["course"],
            "estimated_minutes": t["estimated_minutes"],
            "concepts": [{"id": c["id"], "label": c["label"], "short": c["short"]} for c in t["concepts"]],
        }
        for t in all_topics().values()
    ]


@app.post("/api/sessions", dependencies=[Depends(ratelimit.limit_sessions), Depends(turnstile.human("start_session"))])
async def create_session(body: CreateSessionIn, who: str = Depends(owner)):
    try:
        state = await orchestrator.start(store, body.topic_id, body.confidence, owner=who)
    except KeyError:
        raise HTTPException(404, f"Topik {body.topic_id} tidak ada.")
    await budget.refresh()
    return {"state": public(state), "opening": state.history[0].text, "offline": llm.is_offline("evaluator")}


@app.post("/api/sessions/{session_id}/turns", response_model=TurnOut,
          dependencies=[Depends(ratelimit.limit_turns), Depends(mine)])
async def turn(session_id: str, body: TurnIn):
    try:
        return await orchestrator.run_turn(store, session_id, body.text.strip())
    except KeyError:
        raise _not_found(session_id)
    except orchestrator.SessionError as e:
        raise HTTPException(409, str(e))
    except Conflict:
        raise HTTPException(409, "Sesi sedang diperbarui dari tempat lain. Coba kirim lagi.")


@app.post("/api/sessions/{session_id}/transfer", dependencies=[Depends(mine)])
async def transfer(session_id: str, body: TransferIn):
    try:
        return await orchestrator.answer_transfer(store, session_id, body.answer)
    except KeyError:
        raise _not_found(session_id)
    except orchestrator.SessionError as e:
        raise HTTPException(409, str(e))
    except Conflict:
        raise HTTPException(409, "Sesi sedang diperbarui dari tempat lain. Coba lagi.")


@app.post("/api/sessions/{session_id}/review/finish", dependencies=[Depends(mine)])
async def finish_review(session_id: str):
    """End a 'Bobo lupa' reminder. It succeeds when every concept it asked about is understood again."""
    try:
        state = await orchestrator.finish_review(store, session_id)
    except KeyError:
        raise _not_found(session_id)
    except orchestrator.SessionError as e:
        raise HTTPException(409, str(e))
    except Conflict:
        raise HTTPException(409, "Sesi sedang diperbarui dari tempat lain. Coba lagi.")
    return {"state": public(state), "ok": state.review_ok}


@app.get("/api/sessions/{session_id}")
async def get_session(state: SessionState = Depends(mine)):
    """Everything the teaching page needs to resume after a reload."""
    return {
        "state": public(state),
        "topic": orchestrator.public_topic(orchestrator.topic_of(state)),
        "history": [{"role": m.role, "text": m.text} for m in state.history],
        "project_id": state.project_id,
        "map_version": state.map_version,
        "max_turns": orchestrator.max_turns(orchestrator.topic_of(state)),
        "confidence": state.confidence,
        "kind": state.kind,
    }


@app.get("/api/sessions/{session_id}/transfer-question")
async def transfer_question(state: SessionState = Depends(mine)):
    try:
        state = await orchestrator.open_transfer(store, state.id)
    except KeyError:
        raise _not_found(state.id)
    except orchestrator.SessionError as e:
        raise HTTPException(409, str(e))
    except Conflict:
        raise HTTPException(409, "Sesi sedang diperbarui dari tempat lain. Coba lagi.")
    t = orchestrator.topic_of(state)["transfer"]
    out = {"kind": t.get("kind", "trace"), "question": t["question"], "options": t["options"]}
    for key in ("array", "target"):
        if key in t:
            out[key] = t[key]
    return out


@app.get("/api/sessions/{session_id}/report")
async def report(state: SessionState = Depends(mine)):
    if state.kind == "review":
        return await _review_report(state)
    rep = build_report(orchestrator.topic_of(state), state)
    rep.update({"chapter_id": state.chapter_id, "project_id": state.project_id, "map_version": state.map_version})
    rep["offline_turns"] = state.offline_turns
    return rep


async def _review_report(state):
    """Result of a 'Bobo lupa' reminder: what Bobo remembers again, what to reread, and when he forgets next."""
    topic = orchestrator.topic_of(state)
    concepts = [{"id": c["id"], "label": c["label"], "status": state.status[c["id"]], "pages": c.get("pages", []),
                 "evidence": (state.evidence.get(c["id"]) or [None])[-1]} for c in topic["concepts"]]
    plan = review_plan(await store.list_sessions(state.chapter_id)) if state.chapter_id else None
    return {
        "kind": "review",
        "ok": state.review_ok,
        "done": state.phase == "done",
        "turns": state.turns,
        "concepts": concepts,
        "misconception": {"belief": topic["misconception"]["belief"], "fixed": state.misconception_fixed},
        "next": plan,
        "chapter_id": state.chapter_id,
        "project_id": state.project_id,
        "offline_turns": state.offline_turns,
    }
