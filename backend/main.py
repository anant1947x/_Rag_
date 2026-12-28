import json
import logging
import re
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlparse

import httpx
from fastapi import FastAPI, HTTPException, Request, Response, UploadFile
from fastapi.responses import StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, ConfigDict, Field
from starlette.middleware.trustedhost import TrustedHostMiddleware

import documents
import gemini
import retrieval
import store


@asynccontextmanager
async def lifespan(app):
    store.init()
    yield


app = FastAPI(title="Folio", lifespan=lifespan)
app.add_middleware(
    TrustedHostMiddleware, allowed_hosts=["localhost", "127.0.0.1", "testserver"]
)


@app.middleware("http")
async def local_only(request: Request, call_next):
    origin = request.headers.get("origin")
    if origin and urlparse(origin).netloc != request.headers.get("host"):
        return Response(status_code=403)
    response = await call_next(request)
    if request.url.path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
    return response


@app.get("/api/workspace")
def workspace():
    key, model = gemini.settings()
    return {**store.library(), "configured": bool(key), "model": model}


@app.post("/api/documents")
def upload(file: UploadFile):
    name = Path((file.filename or "").replace("\\", "/")).name
    if not name or len(name) > 255:
        raise HTTPException(422, "Choose a file with a shorter name.")
    try:
        return store.add_document(name, file.file.read(documents.MAX_FILE_SIZE + 1))
    except documents.DocumentError as exc:
        raise HTTPException(422, str(exc)) from exc
    except (OSError, httpx.HTTPError) as exc:
        raise HTTPException(
            503,
            "Local indexing is unavailable. Check the model download and disk space.",
        ) from exc


@app.delete("/api/documents/{doc_id}")
def delete_source(doc_id: str):
    store.remove_document(doc_id)
    return {"ok": True}


@app.get("/api/documents/{doc_id}/pages/{number}")
def preview(doc_id: str, number: int):
    with store.connect() as db:
        doc = db.execute(
            "SELECT kind, pages, original FROM documents WHERE id=?", (doc_id,)
        ).fetchone()
        if not doc or doc["kind"] != "pdf" or not 1 <= number <= doc["pages"]:
            raise HTTPException(404, "Page unavailable.")
        return Response(
            documents.page_png(doc["original"], number), media_type="image/png"
        )


@app.get("/api/chats/{chat_id}")
def read_chat(chat_id: str):
    return store.chat_detail(chat_id)


@app.delete("/api/chats/{chat_id}")
def remove_chat(chat_id: str):
    with store.connect() as db:
        db.execute("DELETE FROM chats WHERE id=?", (chat_id,))
    return {"ok": True}


class Question(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)
    question: str = Field(min_length=1, max_length=4000)
    selected: list[str] = Field(min_length=1, max_length=30)
    chat_id: str | None = None
    local: bool = False


def event(kind, **values):
    return json.dumps({"type": kind, **values}, ensure_ascii=False) + "\n"


def respond(request, history, key, model):
    try:
        queries = [request.question]
        mode = "gemini" if key and not request.local else "local"
        with httpx.Client(
            timeout=70, headers={"x-goog-api-key": key if mode == "gemini" else ""}
        ) as client:
            if history:
                if mode == "gemini":
                    yield event("status", label="Reading the conversation")
                    rewrite = gemini.rewrite(client, model, request.question, history)
                else:
                    rewrite = f"{history[-1]['question']} {request.question}"
                if rewrite and rewrite != request.question:
                    queries.append(rewrite)
            yield event("status", label="Searching your documents")
            sources = retrieval.search(request.selected, queries)
            answer = gemini.FALLBACK
            if sources and mode == "local":
                sources = sources[:3]
                answer = "Showing matching passages from your documents."
            elif sources:
                yield event("status", label="Writing an answer")
                parts = []
                for token in gemini.stream(
                    client, model, request.question, history, sources
                ):
                    parts.append(token)
                    yield event("token", text=token)
                answer = gemini.validate_citations("".join(parts), sources)
                if answer == gemini.FALLBACK:
                    sources = []
        chat_id = store.save_turn(
            request.chat_id, request.selected, request.question, answer, sources, mode
        )
        yield event("done", chat_id=chat_id, answer=answer, mode=mode, sources=sources)
    except gemini.ModelError as exc:
        yield event("error", message=str(exc))
    except HTTPException as exc:
        yield event("error", message=exc.detail)
    except Exception as exc:  # noqa: BLE001 - terminate the stream without exposing document data
        logging.getLogger(__name__).error(
            "Failed to complete request (%s)", type(exc).__name__
        )
        yield event(
            "error",
            message="Couldn’t complete the search. Check the local server and try again.",
        )


@app.post("/api/ask")
def ask(request: Question):
    request.selected = list(dict.fromkeys(request.selected))
    history = store.history(request.chat_id, request.selected)
    key, model = gemini.settings()
    if not request.local and key and not re.fullmatch(r"[A-Za-z0-9._-]+", model):
        raise HTTPException(422, "Check GEMINI_MODEL in backend/.env.")
    return StreamingResponse(
        respond(request, history, key, model),
        media_type="application/x-ndjson",
        headers={"X-Accel-Buffering": "no"},
    )


dist = Path(__file__).resolve().parents[1] / "frontend" / "dist"
if dist.is_dir():
    app.mount("/", StaticFiles(directory=dist, html=True), name="frontend")
