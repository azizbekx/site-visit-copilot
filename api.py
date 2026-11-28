"""HTTP API for the Site Visit Copilot.  Run: .venv/bin/uvicorn api:app --reload --port 8000"""
from __future__ import annotations

import io
import os
import warnings
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse, Response
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel

load_dotenv()

from copilot import checklist as cl  # noqa: E402
from copilot import reonic  # noqa: E402
from copilot import visits as store  # noqa: E402
from copilot import voice  # noqa: E402
from copilot.models import Visit, VisitResult  # noqa: E402
from copilot.pipeline import correct_item, run_visit, unlock_item  # noqa: E402
from copilot.providers.base import get_provider  # noqa: E402
from evals.run import load_latest, run_evals  # noqa: E402
from evals.score import score_visit  # noqa: E402

MAX_FILES = 40
MAX_BYTES = 15 * 1024 * 1024
MAX_TITLE = 200
MAX_NOTE = 4_000                # one voice note or typed note
MAX_TRANSCRIPT = 400_000        # Reonic's longest example transcript is about 60 kB
Image.MAX_IMAGE_PIXELS = 60_000_000
warnings.simplefilter("error", Image.DecompressionBombWarning)  # refuse images that expand to gigabytes
WEB_DIST = Path(__file__).parent / "web" / "dist"

app = FastAPI(title="Site Visit Copilot")

SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), geolocation=(), microphone=(self)",
}


@app.middleware("http")
async def security_headers(request, call_next):
    response = await call_next(request)
    for k, v in SECURITY_HEADERS.items():
        response.headers.setdefault(k, v)
    return response


def _limit(text: str, limit: int, what: str) -> str:
    if len(text) > limit:
        raise HTTPException(413, f"{what} is longer than {limit:,} characters")
    return text


def _visit(visit_id: str) -> Visit:
    visit = store.get_visit(visit_id)
    if visit is None:
        raise HTTPException(404, "visit not found")
    return visit


def _checklist(visit: Visit) -> cl.Checklist:
    if visit.checklist not in cl.available():
        raise HTTPException(409, f"checklist '{visit.checklist}' is not on this machine")
    return cl.load(visit.checklist)


def _saved(visit: Visit) -> VisitResult | None:
    """The saved result, unless it was made for another version of the checklist."""
    return store.load_result(visit.id, _checklist(visit).fingerprint())


def _result(visit: Visit) -> VisitResult:
    result = _saved(visit)
    if result is None:
        raise HTTPException(409, "run the visit first")
    return result


def _provider(name: str | None):
    try:
        return get_provider(name)
    except (RuntimeError, ValueError) as e:
        raise HTTPException(400, str(e))


def _public_visit(visit: Visit) -> dict:
    return {
        "id": visit.id, "title": visit.title, "description": visit.description, "kind": visit.kind,
        "photos": [{"id": p.id, "added_later": p.added_later, "url": f"/api/visits/{visit.id}/photos/{p.id}"} for p in visit.photos],
        "transcript": [s.model_dump() for s in visit.transcript],
        "traps": visit.traps, "checklist": visit.checklist,
    }


def _payload(visit: Visit, result: VisitResult | None) -> dict:
    score = score_visit(visit, result) if result and visit.kind == "test" and visit.expected else None
    return {"visit": _public_visit(visit), "result": result.model_dump() if result else None, "score": score,
            "checklist": _checklist(visit).model_dump()}


def _run(visit: Visit, provider_name: str | None = None, fresh: bool = False) -> VisitResult:
    # a fresh run reads every photo and the transcript again, but never discards what a person set
    result = run_visit(visit, _checklist(visit), _provider(provider_name), _saved(visit), reuse=not fresh)
    store.save_result(result)
    return result


async def _read_uploads(files: list[UploadFile]) -> list[tuple[str, bytes]]:
    if len(files) > MAX_FILES:
        raise HTTPException(413, f"at most {MAX_FILES} photos per upload")
    out = []
    for f in files:
        name = Path(f.filename or "photo.jpg").name
        if Path(name).suffix.lower() not in store.IMAGE_EXT:
            raise HTTPException(400, f"{name}: not a supported image type")
        data = await f.read(MAX_BYTES + 1)
        if len(data) > MAX_BYTES:
            raise HTTPException(413, f"{name}: larger than 15 MB")
        try:
            Image.open(io.BytesIO(data)).verify()
        except Exception:
            raise HTTPException(400, f"{name}: not a readable image")
        out.append((name, data))
    return out


@app.get("/api/status")
def status() -> dict:
    return {
        "default_provider": os.getenv("COPILOT_PROVIDER") or ("gemini" if os.getenv("GEMINI_API_KEY") else "fake"),
        "gemini": bool(os.getenv("GEMINI_API_KEY")),
        "gradium": voice.available(),
        "clickhouse": bool(os.getenv("CLICKHOUSE_HOST")),
        "vonage": bool(os.getenv("VONAGE_API_KEY")),
    }


@app.get("/api/labels")
def labels() -> dict:
    """Field id -> label across every checklist on this machine (the scoreboard mixes visits)."""
    return {i.id: i.label for name in reversed(cl.available()) for i in cl.load(name).items()}


@app.get("/api/visits")
def visits() -> list[dict]:
    out = []
    for v in store.list_visits():
        if v.checklist not in cl.available():
            continue
        checklist = cl.load(v.checklist)
        r = store.load_result(v.id, checklist.fingerprint())
        counts: dict[str, int] = {}
        for a in (r.items.values() if r else []):
            item = checklist.item(a.item_id)
            if a.status == "missing" and not (item and item.required):
                continue  # an empty optional field is not a gap
            counts[a.status] = counts.get(a.status, 0) + 1
        out.append({
            "id": v.id, "title": v.title, "description": v.description, "kind": v.kind, "checklist": v.checklist,
            "photos": len(v.photos), "segments": len(v.transcript), "traps": len(v.traps),
            "has_result": r is not None, "provider": r.provider if r else None, "status_counts": counts,
            "high_flags": sum(1 for f in r.flags if f.level == "high") if r else 0,
        })
    return out


@app.get("/api/visits/{visit_id}")
def visit_detail(visit_id: str) -> dict:
    visit = _visit(visit_id)
    return _payload(visit, _saved(visit))


@app.post("/api/visits/{visit_id}/run")
def run(visit_id: str, provider: str | None = None, fresh: bool = False) -> dict:
    visit = _visit(visit_id)
    return _payload(visit, _run(visit, provider, fresh))


@app.post("/api/visits")
async def create(title: str = Form(""), transcript: str = Form(""), provider: str | None = Form(None),
                 files: list[UploadFile] = File(default=[])) -> dict:
    _limit(title, MAX_TITLE, "title")
    _limit(transcript, MAX_TRANSCRIPT, "transcript")
    uploads = await _read_uploads(files)
    if not uploads and not transcript.strip():
        raise HTTPException(400, "add at least one photo or a transcript")
    visit = store.create_visit(title, uploads, transcript)
    return _payload(visit, _run(visit, provider))


class CopyBody(BaseModel):
    without_photos: list[str] = []


@app.post("/api/visits/{visit_id}/copy")
def copy(visit_id: str, body: CopyBody, provider: str | None = None) -> dict:
    visit = store.copy_to_upload(_visit(visit_id), body.without_photos)
    return _payload(visit, _run(visit, provider))


@app.post("/api/visits/{visit_id}/photos")
async def add_photos(visit_id: str, files: list[UploadFile] = File(...), provider: str | None = None) -> dict:
    visit = _visit(visit_id)
    if visit.kind == "test":
        raise HTTPException(400, "test visits are read-only; make a working copy first")
    for name, data in await _read_uploads(files):
        store.add_photo(visit, name, data)
    saved = _saved(visit)
    return _payload(visit, _run(visit, provider or (saved.provider if saved else None)))


class NoteBody(BaseModel):
    text: str
    speaker: str = "Consultant (voice note)"


@app.post("/api/visits/{visit_id}/notes")
def add_note(visit_id: str, body: NoteBody, provider: str | None = None) -> dict:
    visit = _visit(visit_id)
    if visit.kind == "test":
        raise HTTPException(400, "test visits are read-only; make a working copy first")
    if not body.text.strip():
        raise HTTPException(400, "empty note")
    _limit(body.text, MAX_NOTE, "note")
    _limit(body.speaker, MAX_TITLE, "speaker")
    store.add_segments(visit, body.text, body.speaker)
    return _payload(visit, _run(visit, provider))


@app.post("/api/transcribe")
async def transcribe(file: UploadFile = File(...)) -> dict:
    """Speech-to-text for a recorded voice note (Gradium). Returns the text for the consultant to check before it is added."""
    audio = await file.read(voice.MAX_AUDIO_BYTES + 1)
    if len(audio) > voice.MAX_AUDIO_BYTES:
        raise HTTPException(413, "recording is larger than 25 MB")
    try:
        return {"text": voice.transcribe(audio)}
    except voice.VoiceError as e:
        raise HTTPException(502, str(e))


class Correction(BaseModel):
    value: str | list[str] | None


@app.patch("/api/visits/{visit_id}/items/{item_id}")
def correct(visit_id: str, item_id: str, body: Correction) -> dict:
    visit = _visit(visit_id)
    try:
        result = correct_item(_result(visit), _checklist(visit), visit, item_id, body.value)
    except ValueError as e:
        raise HTTPException(400, str(e))
    store.save_result(result)
    return _payload(visit, result)


@app.delete("/api/visits/{visit_id}/items/{item_id}/lock")
def unlock(visit_id: str, item_id: str) -> dict:
    visit = _visit(visit_id)
    result = unlock_item(_result(visit), _checklist(visit), visit, item_id)
    store.save_result(result)
    return _payload(visit, result)


@app.get("/api/visits/{visit_id}/export")
def export(visit_id: str) -> dict:
    """The filled checklist keyed by Reonic's own item and part ids."""
    visit = _visit(visit_id)
    checklist = _checklist(visit)
    if checklist.name != "reonic":
        raise HTTPException(400, "export is for visits on Reonic's checklist")
    result = _result(visit)
    return {"checklist": checklist.id, "visit": visit.id, "items": reonic.export(checklist, result.items),
            "flags": [f.model_dump(exclude_none=True) for f in result.flags]}


@app.delete("/api/visits/{visit_id}")
def delete(visit_id: str) -> dict:
    visit = _visit(visit_id)
    if visit.kind != "upload":
        raise HTTPException(400, "test visits cannot be deleted")
    store.delete_visit(visit_id)
    return {"deleted": visit_id}


@lru_cache(maxsize=256)
def _thumbnail(path: str, width: int, mtime: float) -> bytes:
    im = Image.open(path).convert("RGB")
    im.thumbnail((width, width * 2))
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=82)
    return buf.getvalue()


@app.get("/api/visits/{visit_id}/photos/{photo_id}")
def photo(visit_id: str, photo_id: str, w: int | None = None):
    visit = _visit(visit_id)
    p = next((p for p in visit.photos if p.id == photo_id), None)
    if p is None or not Path(p.path).exists():
        raise HTTPException(404, "photo not found")
    if w:
        width = max(64, min(w, 2000))
        return Response(_thumbnail(p.path, width, Path(p.path).stat().st_mtime), media_type="image/jpeg",
                        headers={"Cache-Control": "private, max-age=3600"})
    return FileResponse(p.path)


@app.get("/api/evals")
def evals() -> dict:
    return load_latest()


@app.post("/api/evals/run")
def evals_run(provider: str | None = None) -> dict:
    _provider(provider)  # fail early with a clear message
    return run_evals(provider)


if WEB_DIST.exists():
    app.mount("/", StaticFiles(directory=WEB_DIST, html=True), name="web")
