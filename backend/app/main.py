"""Ajarin Aku API (FastAPI). Run locally: uvicorn app.main:app --reload --port 8000"""
from __future__ import annotations

import logging

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware

from . import orchestrator
from .config import settings
from .models import CreateSessionIn, TransferIn, TurnIn, TurnOut, public
from .report import build_report
from .store import Conflict, make_store
from .topics import all_topics, get_topic

logging.basicConfig(level=logging.INFO)

app = FastAPI(title="Ajarin Aku API", version="0.1.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)
store = make_store(settings)


def _not_found(session_id: str) -> HTTPException:
    return HTTPException(404, f"Sesi {session_id} tidak ditemukan.")


@app.get("/api/health")
async def health():
    return {
        "ok": True,
        "offline": settings.offline,
        "store": settings.store,
        "models": {"bobo": settings.model_bobo, "evaluator": settings.model_evaluator},
    }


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


@app.post("/api/sessions")
async def create_session(body: CreateSessionIn):
    try:
        state = await orchestrator.start(store, body.topic_id, body.confidence)
    except KeyError:
        raise HTTPException(404, f"Topik {body.topic_id} tidak ada.")
    return {"state": public(state), "opening": state.history[0].text, "offline": settings.offline}


@app.post("/api/sessions/{session_id}/turns", response_model=TurnOut)
async def turn(session_id: str, body: TurnIn):
    try:
        return await orchestrator.run_turn(store, session_id, body.text.strip())
    except KeyError:
        raise _not_found(session_id)
    except orchestrator.SessionError as e:
        raise HTTPException(409, str(e))
    except Conflict:
        raise HTTPException(409, "Sesi sedang diperbarui dari tempat lain. Coba kirim lagi.")


@app.post("/api/sessions/{session_id}/transfer")
async def transfer(session_id: str, body: TransferIn):
    try:
        return await orchestrator.answer_transfer(store, session_id, body.answer)
    except KeyError:
        raise _not_found(session_id)
    except orchestrator.SessionError as e:
        raise HTTPException(409, str(e))
    except Conflict:
        raise HTTPException(409, "Sesi sedang diperbarui dari tempat lain. Coba lagi.")


@app.get("/api/sessions/{session_id}/transfer-question")
async def transfer_question(session_id: str):
    state = await store.get(session_id)
    if state is None:
        raise _not_found(session_id)
    t = get_topic(state.topic_id)["transfer"]
    return {"question": t["question"], "array": t["array"], "target": t["target"], "options": t["options"]}


@app.get("/api/sessions/{session_id}/report")
async def report(session_id: str):
    state = await store.get(session_id)
    if state is None:
        raise _not_found(session_id)
    return build_report(get_topic(state.topic_id), state)
