"""HTTP API for the Site Visit Copilot.  Run: .venv/bin/uvicorn api:app --reload --port 8000"""
from __future__ import annotations

import html
import io
import json
import os
import queue
import re
import secrets
import socket
import threading
import warnings
from functools import lru_cache
from pathlib import Path

from dotenv import load_dotenv
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image
from pydantic import BaseModel

load_dotenv()

from copilot import checklist as cl  # noqa: E402
from copilot import overview  # noqa: E402
from copilot import state  # noqa: E402
from copilot import reonic  # noqa: E402
from copilot import research  # noqa: E402
from copilot import visits as store  # noqa: E402
from copilot import voice  # noqa: E402
from copilot.flags import risk_estimates  # noqa: E402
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


def _photo_url(visit_id: str, photo) -> str:
    p = Path(photo.path)
    v = int(p.stat().st_mtime) if p.exists() else 0
    return f"/api/visits/{visit_id}/photos/{photo.id}?v={v}"


def _public_visit(visit: Visit) -> dict:
    has_audio = bool(visit.audio_path and Path(visit.audio_path).exists())
    return {
        "id": visit.id, "title": visit.title, "description": visit.description, "kind": visit.kind,
        "photos": [{"id": p.id, "added_later": p.added_later, "url": _photo_url(visit.id, p)} for p in visit.photos],
        "transcript": [s.model_dump() for s in visit.transcript],
        "audio_url": f"/api/visits/{visit.id}/audio" if has_audio else None,
        "traps": visit.traps, "checklist": visit.checklist,
    }


def _overview(visit: Visit, checklist: cl.Checklist, result: VisitResult | None,
              done: set[str] | None = None, open_reqs: dict[str, int] | None = None) -> dict:
    """Board column, per-zone state and card lines for one visit. All of it is derived, none of it stored."""
    report = overview.zone_report(checklist, result)
    n_open = (state.open_requests() if open_reqs is None else open_reqs).get(visit.id, 0)
    is_done = visit.id in (state.done_ids() if done is None else done)
    name, rest = overview.customer_name(visit.title)
    unread = overview.unread(result)
    return {
        "stage": overview.stage(report, result is not None, n_open, is_done, unread),
        "zones": report, "progress": overview.progress(report),
        "issues": overview.issues(report, result is not None, unread),
        "house": overview.house_profile(checklist, result),
        "open_requests": n_open, "customer": name, "subtitle": rest,
        "customer_email": overview.customer_email(visit.title),
        "added_at": store.added_at(visit), "analysed_at": result.created_at if result else None,
    }


def _payload(visit: Visit, result: VisitResult | None) -> dict:
    score = score_visit(visit, result) if result and visit.kind == "test" and visit.expected else None
    checklist = _checklist(visit)
    return {"visit": _public_visit(visit), "result": result.model_dump() if result else None, "score": score,
            "checklist": checklist.model_dump(), "overview": _overview(visit, checklist, result),
            "item_zones": overview.item_zones(checklist), "risk_estimates": risk_estimates()}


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
        "tavily": research.available(),
        "clickhouse": bool(os.getenv("CLICKHOUSE_HOST")),
        "vonage": bool(os.getenv("VONAGE_API_KEY")),
    }


class GuidanceBody(BaseModel):
    code: str | None = None
    query: str | None = None
    context: str | None = None
    fresh: bool = False


@app.post("/api/guidance")
def regulatory_guidance(body: GuidanceBody) -> dict:
    """Real-time regulatory, safety, and grid-operator guidance for a flagged hazard via Tavily."""
    try:
        return research.lookup(code=body.code, query=body.query, context=body.context, fresh=body.fresh)
    except ValueError as e:
        raise HTTPException(400, str(e))
    except research.ResearchError as e:
        raise HTTPException(502, str(e))


@app.get("/api/labels")
def labels() -> dict:
    """Field id -> label across every checklist on this machine (the scoreboard mixes visits)."""
    return {i.id: i.label for name in reversed(cl.available()) for i in cl.load(name).items()}


@app.get("/api/visits")
def visits() -> list[dict]:
    out = []
    all_visits = store.list_visits()
    done, open_reqs = state.done_ids(), state.open_requests()
    test_titles = {v.title: v.id for v in all_visits if v.kind == "test"}
    for v in all_visits:
        if v.checklist not in cl.available():
            continue
        checklist = cl.load(v.checklist)
        r = store.load_result(v.id, checklist.fingerprint())
        ov = _overview(v, checklist, r, done, open_reqs)
        ov["zones"] = [{"id": z["id"], "label": z["label"], "state": z["state"],
                        "hazard": min((h["level"] for h in z["hazards"]), key=["high", "medium", "low"].index, default=None)}
                       for z in ov["zones"]]
        # a working copy made before copies remembered their source is matched by its title
        source = v.source_id or (test_titles.get(v.title.removesuffix(" (working copy)")) if v.kind == "upload" else None)
        counts: dict[str, int] = {}
        for a in (r.items.values() if r else []):
            item = checklist.item(a.item_id)
            if a.status == "missing" and not (item and item.required):
                continue  # an empty optional field is not a gap
            counts[a.status] = counts.get(a.status, 0) + 1
        out.append({
            "id": v.id, "title": v.title, "description": v.description, "kind": v.kind, "checklist": v.checklist,
            "photos": len(v.photos), "segments": len(v.transcript), "traps": len(v.traps),
            "has_audio": bool(v.audio_path and Path(v.audio_path).exists()),
            "has_result": r is not None, "provider": r.provider if r else None, "status_counts": counts,
            "high_flags": sum(1 for f in r.flags if f.level == "high") if r else 0,
            "source_id": source, **ov,
        })
    return out


@app.post("/api/visits/{visit_id}/done")
def mark_done(visit_id: str) -> dict:
    """A person closes a visit. Only a visit with nothing open can be closed."""
    visit = _visit(visit_id)
    ov = _overview(visit, _checklist(visit), _saved(visit))
    if ov["stage"] not in ("ready", "done"):
        raise HTTPException(409, "this visit still has open items")
    state.set_done(visit_id, True)
    return {"id": visit_id, "stage": "done"}


@app.delete("/api/visits/{visit_id}/done")
def reopen(visit_id: str) -> dict:
    _visit(visit_id)
    state.set_done(visit_id, False)
    return {"id": visit_id, "stage": "ready"}


@app.get("/api/visits/{visit_id}")
def visit_detail(visit_id: str) -> dict:
    visit = _visit(visit_id)
    return _payload(visit, _saved(visit))


@app.get("/api/checklists")
def checklists() -> list[dict]:
    out = []
    for name in cl.available():
        c = cl.load(name)
        out.append({
            "name": name, "id": c.id, "title": c.title,
            "items": sum(1 for i in c.items() if i.type not in ("Title", "Description")),
            "photo_slots": len(c.of_type("Image")),
            "custom": name.startswith("custom_"),
        })
    return out


@app.post("/api/checklists")
async def upload_checklist(file: UploadFile = File(...)) -> dict:
    """Upload any Reonic-format checklist JSON and make it immediately available for visits."""
    raw_bytes = await file.read(2 * 1024 * 1024 + 1)
    if len(raw_bytes) > 2 * 1024 * 1024:
        raise HTTPException(413, "checklist JSON is larger than 2 MB")
    try:
        data = json.loads(raw_bytes.decode("utf-8"))
        c = cl.save_custom(data)
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise HTTPException(400, f"not valid JSON: {e}")
    except ValueError as e:
        raise HTTPException(400, str(e))
    return {
        "name": c.name, "id": c.id, "title": c.title,
        "items": sum(1 for i in c.items() if i.type not in ("Title", "Description")),
        "photo_slots": len(c.of_type("Image")),
        "custom": True,
    }


@app.post("/api/visits/{visit_id}/run")
def run(visit_id: str, provider: str | None = None, fresh: bool = False) -> dict:
    visit = _visit(visit_id)
    return _payload(visit, _run(visit, provider, fresh))


@app.post("/api/visits/{visit_id}/run/stream")
def run_stream(visit_id: str, provider: str | None = None, fresh: bool = False):
    """Stream Server-Sent Events as each photo, transcript block, and reconciliation step completes."""
    visit = _visit(visit_id)
    checklist = _checklist(visit)
    prov = _provider(provider)
    prev = _saved(visit)
    q: queue.Queue[dict | None] = queue.Queue()

    def worker() -> None:
        try:
            result = run_visit(visit, checklist, prov, prev, reuse=not fresh, on_event=q.put)
            store.save_result(result)
            q.put({"type": "complete", "payload": _payload(visit, result)})
        except Exception as e:
            q.put({"type": "error", "message": str(e)})
        finally:
            q.put(None)

    threading.Thread(target=worker, daemon=True).start()

    def gen():
        while True:
            ev = q.get()
            if ev is None:
                break
            yield f"data: {json.dumps(ev)}\n\n"

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.post("/api/visits")
async def create(title: str = Form(""), transcript: str = Form(""), provider: str | None = Form(None),
                 checklist: str | None = Form(None),
                 files: list[UploadFile] = File(default=[]),
                 audio: UploadFile | None = File(default=None)) -> dict:
    _limit(title, MAX_TITLE, "title")
    _limit(transcript, MAX_TRANSCRIPT, "transcript")
    if checklist and checklist not in cl.available():
        raise HTTPException(400, f"unknown checklist '{checklist}'")
    uploads = await _read_uploads(files)
    audio_tuple: tuple[str, bytes] | None = None
    if audio is not None and (audio.filename or "").strip():
        audio_name = Path(audio.filename).name
        if Path(audio_name).suffix.lower() not in store.AUDIO_EXT:
            raise HTTPException(400, f"{audio_name}: not a supported audio type")
        audio_bytes = await audio.read(voice.MAX_AUDIO_BYTES + 1)
        if len(audio_bytes) > voice.MAX_AUDIO_BYTES:
            raise HTTPException(413, "recording is larger than 25 MB")
        if audio_bytes:
            audio_tuple = (audio_name, audio_bytes)
            if not transcript.strip():
                try:
                    transcript, _ = voice.transcribe_conversation(audio_bytes, filename=audio_name)
                except voice.VoiceError as e:
                    raise HTTPException(502, str(e))
    if not uploads and not transcript.strip():
        raise HTTPException(400, "add at least one photo, an audio recording, or a transcript")
    visit = store.create_visit(title, uploads, transcript, checklist=checklist, audio=audio_tuple)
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
        return {"text": voice.transcribe(audio, filename=file.filename or "note.webm")}
    except voice.VoiceError as e:
        raise HTTPException(502, str(e))


@app.post("/api/transcribe-visit")
async def transcribe_visit(file: UploadFile = File(...)) -> dict:
    """Speaker-diarized transcription of a site-visit recording (Gemini multimodal audio, Gradium fallback)."""
    audio = await file.read(voice.MAX_AUDIO_BYTES + 1)
    if len(audio) > voice.MAX_AUDIO_BYTES:
        raise HTTPException(413, "recording is larger than 25 MB")
    name = Path(file.filename or "visit.wav").name
    try:
        transcript, prov = voice.transcribe_conversation(audio, filename=name)
    except voice.VoiceError as e:
        raise HTTPException(502, str(e))
    return {"transcript": transcript, "segments": len(store.parse_transcript(transcript)), "provider": prov}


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
    has_reonic_ids = checklist.name == "reonic" or checklist.name.startswith("custom_") or any(i.source_id for i in checklist.items())
    if not has_reonic_ids:
        raise HTTPException(400, "export is for visits on a Reonic checklist")
    result = _result(visit)
    return {"checklist": checklist.id, "visit": visit.id, "items": reonic.export(checklist, result.items),
            "flags": [f.model_dump(exclude_none=True) for f in result.flags]}


# --- Live homeowner photo request loop (shareable mobile upload link) ---



def _lan_ip() -> str | None:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return None


class RequestSlot(BaseModel):
    item_id: str
    label: str
    kind: str = "photo"  # "photo" | "info"
    item_type: str = "Image"
    options: list[str] = []
    zone_label: str | None = None


class PhotoRequestBody(BaseModel):
    item_id: str | None = None
    slot_label: str | None = None
    items: list[RequestSlot] = []
    custom_note: str | None = None


class RequestAnswerBody(BaseModel):
    item_id: str
    value: str | list[str]


def _normalize_request_items(body: PhotoRequestBody, checklist: cl.Checklist) -> list[dict]:
    if body.items:
        raw = body.items
    elif body.item_id and body.slot_label:
        ci = checklist.item(body.item_id)
        is_photo = (ci.type == "Image") if ci else True
        raw = [
            RequestSlot(
                item_id=body.item_id,
                label=body.slot_label,
                kind="photo" if is_photo else "info",
                item_type=ci.type if ci else "Image",
                options=list(ci.options) if ci else [],
            )
        ]
    else:
        raise HTTPException(400, "select at least one missing item to request")

    out: list[dict] = []
    seen: set[str] = set()
    for slot in raw:
        if slot.item_id in seen:
            continue
        seen.add(slot.item_id)
        ci = checklist.item(slot.item_id)
        item_type = ci.type if ci else slot.item_type
        kind = "photo" if item_type == "Image" or slot.kind == "photo" and not ci else "info"
        options = list(ci.options) if ci and ci.options else list(slot.options)
        out.append({
            "item_id": slot.item_id,
            "label": slot.label or (ci.label if ci else slot.item_id),
            "kind": kind,
            "item_type": item_type,
            "options": options,
            "zone_label": slot.zone_label,
            "status": "pending",
            "photo_id": None,
            "answer": None,
        })
    return out


def _sync_request_status(req: dict) -> None:
    items = req.get("items") or []
    if not items:
        return
    done = all(it.get("status") in ("uploaded", "answered") for it in items)
    req["status"] = "uploaded" if done else "pending"


EMAIL_MAX_BULLETS = 8  # a mailto: link carries the whole body in its URL; long ones are cut off by mail apps


def _request_email(customer: str, req_items: list[dict], custom_note: str | None, link: str) -> tuple[str, str]:
    """Subject and plain-text body of the follow-up email. Photos and questions are listed separately,
    the link stands on its own line, and a long list is shortened because the form shows everything anyway."""
    photos = [it["label"] for it in req_items if it["kind"] == "photo"]
    questions = [it["label"] for it in req_items if it["kind"] != "photo"]
    n = len(req_items)
    if n == 1:
        subject = f"One quick {'photo' if photos else 'question'} to finish your quote: {req_items[0]['label']}"
        need = "one more photo" if photos else "one more answer"
    else:
        subject = f"{n} quick details to finish your solar & heat pump quote"
        need = f"{n} more details"

    # a long list keeps room for both kinds: photos may not push every question out of the email
    photo_room = EMAIL_MAX_BULLETS - min(len(questions), EMAIL_MAX_BULLETS // 2)
    shown_photos = photos[:photo_room]
    shown_questions = questions[:EMAIL_MAX_BULLETS - len(shown_photos)]
    sections = [
        f"{heading}:\n" + "\n".join(f"  - {label}" for label in labels)
        for heading, labels in (("Photos", shown_photos), ("Questions", shown_questions)) if labels
    ]
    hidden = n - len(shown_photos) - len(shown_questions)
    if hidden > 0:
        sections.append(f"…and {hidden} more, all listed in the form.")

    note = (custom_note or "").strip()
    parts = [
        f"Dear {customer} household," if re.fullmatch(r"[^\W\d_][\w-]*", customer or "") else "Hello,",
        f"Thank you for your time during the site visit. To finish your quote without a second visit, "
        f"we need {need} from you:",
        "\n\n".join(sections),
        *([f"Note from your consultant: {note}"] if note else []),
        f"Everything can be sent in one short form, it takes about two minutes on your phone:\n{link}",
        "Thank you and kind regards,\nYour installation team",
    ]
    return subject, "\n\n".join(parts)


@app.post("/api/visits/{visit_id}/request-photo")
def create_photo_request(visit_id: str, body: PhotoRequestBody, request: Request) -> dict:
    """Create one unified upload & follow-up link for one or many missing items."""
    visit = _visit(visit_id)
    if visit.kind == "test":
        # create a working copy upfront so the test visit remains immutable while the live demo updates it
        visit = store.copy_to_upload(visit)
        _run(visit)
    checklist = _checklist(visit)
    req_items = _normalize_request_items(body, checklist)
    token = secrets.token_urlsafe(8)
    base = str(request.base_url).rstrip("/")
    lan_ip = _lan_ip()
    port = request.url.port
    local_url = f"{base}/request/{token}"
    # The link the homeowner gets. It is the address this app was opened on (localhost for the demo, where the
    # "phone" is a narrow window on the same laptop). REQUEST_LINK_LAN=1 swaps in this laptop's Wi-Fi address so a
    # real phone on the same network can open it; that needs the firewall to allow incoming connections to Python.
    lan_url = (
        f"http://{lan_ip}:{port}/request/{token}"
        if _lan_links() and lan_ip and request.url.hostname in ("localhost", "127.0.0.1") and port
        else local_url
    )
    customer = overview.customer_name(visit.title)[0]
    bullets = "\n".join(
        f"• {it['label']} ({'photo' if it['kind'] == 'photo' else 'quick answer'})"
        for it in req_items
    )
    intro = (
        "we're missing one quick photo so our planner can finish your quote without a second visit:"
        if len(req_items) == 1 and req_items[0]["kind"] == "photo"
        else f"we just need {len(req_items)} quick details so our planner can finish your quote without a second visit:"
    )
    note_line = f"\n\nNote: {body.custom_note.strip()}" if body.custom_note and body.custom_note.strip() else ""
    message = (
        f"Hi! Regarding your upcoming solar & heat pump offer ({customer}): "
        f"{intro}\n\n"
        f"{bullets}{note_line}\n\n"
        f"You can submit everything in one quick form here: {lan_url}"
    )
    summary_label = req_items[0]["label"] if len(req_items) == 1 else f"{len(req_items)} missing items"
    email_subject, email_body = _request_email(customer, req_items, body.custom_note, lan_url)
    return state.save_request({
        "token": token,
        "visit_id": visit.id,
        "visit_title": visit.title,
        "item_id": req_items[0]["item_id"],
        "slot_label": summary_label,
        "items": req_items,
        "custom_note": (body.custom_note or "").strip() or None,
        "status": "pending",
        "photo_id": None,
        "url": local_url,
        "lan_url": lan_url,
        "message": message,
        "email_subject": email_subject,
        "email_body": email_body,
    })


def _lan_links() -> bool:
    return os.getenv("REQUEST_LINK_LAN") == "1"


def _with_link(req: dict) -> dict:
    """A request saved with the Wi-Fi address shows the local one instead, unless LAN links are switched on:
    the link, the chat message and the email all carry it."""
    lan, local = req.get("lan_url"), req.get("url")
    if _lan_links() or not lan or not local or lan == local:
        return req
    return {k: (v.replace(lan, local) if k in ("lan_url", "message", "email_body") and isinstance(v, str) else v)
            for k, v in req.items()}


@app.get("/api/request/{token}")
def get_photo_request(token: str) -> dict:
    req = state.get_request(token)
    if not req:
        raise HTTPException(404, "photo request not found")
    return _with_link(req)


@app.get("/request/{token}", response_class=HTMLResponse)
def homeowner_upload_page(token: str):
    """Standalone mobile-first form where the homeowner submits all missing photos & answers in one place."""
    req = state.get_request(token)
    if not req:
        return HTMLResponse("<h2>This follow-up link has expired.</h2>", status_code=404)
    req_items = req.get("items") or [
        {
            "item_id": req["item_id"],
            "label": req["slot_label"],
            "kind": "photo",
            "item_type": "Image",
            "options": [],
            "zone_label": None,
            "status": req.get("status", "pending"),
            "photo_id": req.get("photo_id"),
            "answer": None,
        }
    ]
    title = html.escape(overview.customer_name(req["visit_title"])[0])
    tok = html.escape(token)
    custom_note = html.escape(req.get("custom_note") or "")
    items_json = json.dumps(req_items).replace("</", "<\\/")
    heading = "One quick photo needed" if len(req_items) == 1 and req_items[0]["kind"] == "photo" else f"{len(req_items)} quick details needed"
    return HTMLResponse(f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>Site Visit Follow-Up · Site Visit Copilot</title>
<style>
  * {{ box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif; }}
  body {{ margin: 0; min-height: 100vh; background: linear-gradient(160deg, #07122B 0%, #0E2356 100%); color: #fff; display: flex; align-items: center; justify-content: center; padding: 20px; }}
  .card {{ width: 100%; max-width: 460px; background: #fff; color: #0F172A; border-radius: 20px; padding: 26px 22px; box-shadow: 0 24px 60px rgba(0,0,0,0.35); }}
  .top {{ display: flex; align-items: center; justify-content: space-between; gap: 8px; }}
  .brand {{ font-weight: 700; font-size: 12px; color: #1E4FD8; letter-spacing: 0.03em; text-transform: uppercase; }}
  .progress {{ font-size: 12px; font-weight: 700; color: #0B1A3C; background: #EFF4FF; border-radius: 999px; padding: 4px 10px; }}
  h1 {{ margin: 12px 0 6px; font-size: 21px; line-height: 1.25; }}
  p.sub {{ margin: 0 0 14px; color: #475569; font-size: 14px; line-height: 1.45; }}
  .note {{ margin: 0 0 14px; padding: 10px 12px; background: #FFFBEB; border: 1px solid #FDE68A; border-radius: 10px; color: #92400E; font-size: 13px; }}
  .items {{ display: flex; flex-direction: column; gap: 12px; }}
  .slot {{ padding: 14px; background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 14px; transition: all 150ms ease; }}
  .slot.done {{ background: #ECFDF5; border-color: #A7F3D0; }}
  .slot-head {{ display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; margin-bottom: 10px; }}
  .slot-title {{ font-weight: 700; font-size: 15px; color: #0B1A3C; }}
  .slot-zone {{ font-size: 11px; color: #64748B; margin-top: 2px; }}
  .badge {{ font-size: 11px; font-weight: 700; border-radius: 999px; padding: 3px 9px; white-space: nowrap; }}
  .badge.pending {{ background: #FEF3C7; color: #92400E; }}
  .badge.ok {{ background: #059669; color: #fff; }}
  .btn {{ display: flex; align-items: center; justify-content: center; width: 100%; padding: 12px 14px; border: 0; border-radius: 10px; background: #1E4FD8; color: #fff; font-size: 14px; font-weight: 600; cursor: pointer; }}
  .btn:disabled {{ opacity: 0.6; }}
  .opts {{ display: flex; flex-wrap: wrap; gap: 7px; }}
  .opt {{ padding: 9px 12px; border-radius: 10px; border: 1px solid #CBD5E1; background: #fff; color: #0F172A; font-size: 13px; font-weight: 600; cursor: pointer; }}
  .opt.on {{ border-color: #1E4FD8; background: #EFF4FF; color: #1E4FD8; }}
  .input-row {{ display: flex; gap: 8px; }}
  .input-row input {{ flex: 1; padding: 10px 12px; border: 1px solid #CBD5E1; border-radius: 10px; font-size: 14px; }}
  .input-row button {{ padding: 10px 14px; border: 0; border-radius: 10px; background: #1E4FD8; color: #fff; font-weight: 600; cursor: pointer; }}
  .err {{ color: #BE123C; font-size: 13px; margin-top: 8px; display: none; }}
  .tips {{ margin-top: 14px; font-size: 12px; color: #64748B; text-align: center; }}
  .done-box {{ display: none; text-align: center; padding: 18px 4px; }}
  .done-box h2 {{ color: #047857; margin: 10px 0 6px; }}
</style>
</head>
<body>
  <div class="card">
    <div class="top">
      <div class="brand">Site Visit Copilot · {title}</div>
      <div id="prog" class="progress"></div>
    </div>
    <div id="form-box">
      <h1>{heading}</h1>
      <p class="sub">Complete these items in one place so your installer can finish your quote without scheduling a second visit.</p>
      {f'<div class="note">{custom_note}</div>' if custom_note else ''}
      <div id="items" class="items"></div>
      <div class="tips">Tip: For photos, step back slightly so labels and surroundings are sharp without flash glare.</div>
    </div>
    <div id="done" class="done-box">
      <div style="font-size:44px">✓</div>
      <h2>Everything received!</h2>
      <p class="sub">Your installer's checklist is updating right now. You can close this page.</p>
    </div>
  </div>
<script>
const TOKEN = '{tok}';
const state = {items_json};
const multiSel = {{}};

function isDone(it) {{ return it.status === 'uploaded' || it.status === 'answered'; }}

function render() {{
  const doneCount = state.filter(isDone).length;
  document.getElementById('prog').textContent = doneCount + ' / ' + state.length + ' done';
  if (doneCount === state.length && state.length > 0) {{
    document.getElementById('form-box').style.display = 'none';
    document.getElementById('done').style.display = 'block';
    return;
  }}
  const root = document.getElementById('items');
  root.innerHTML = '';
  state.forEach((it, idx) => {{
    const card = document.createElement('div');
    card.className = 'slot' + (isDone(it) ? ' done' : '');
    const head = document.createElement('div');
    head.className = 'slot-head';
    head.innerHTML = '<div><div class="slot-title"></div>' + (it.zone_label ? '<div class="slot-zone"></div>' : '') + '</div>' +
      '<span class="badge ' + (isDone(it) ? 'ok' : 'pending') + '">' + (isDone(it) ? '✓ Received' : (it.kind === 'photo' ? 'Photo' : 'Question')) + '</span>';
    head.querySelector('.slot-title').textContent = it.label;
    if (it.zone_label) head.querySelector('.slot-zone').textContent = it.zone_label;
    card.appendChild(head);

    if (isDone(it)) {{
      const summary = document.createElement('div');
      summary.style.cssText = 'font-size:13px;color:#065F46;font-weight:500;';
      summary.textContent = it.kind === 'photo' ? 'Photo uploaded and sent to your planner.' : ('Answered: ' + (Array.isArray(it.answer) ? it.answer.join(', ') : (it.answer || 'Saved')));
      card.appendChild(summary);
    }} else if (it.kind === 'photo') {{
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*'; inp.capture = 'environment'; inp.style.display = 'none';
      const btn = document.createElement('button');
      btn.className = 'btn'; btn.type = 'button'; btn.textContent = 'Take or Choose Photo';
      const err = document.createElement('div'); err.className = 'err';
      btn.onclick = () => inp.click();
      inp.onchange = async () => {{
        const f = inp.files[0]; if (!f) return;
        err.style.display = 'none'; btn.disabled = true; btn.textContent = 'Uploading & checking photo…';
        try {{
          const fd = new FormData();
          fd.append('file', f);
          fd.append('item_id', it.item_id);
          const res = await fetch('/api/request/' + TOKEN + '/upload', {{ method: 'POST', body: fd }});
          const data = await res.json();
          if (!res.ok) throw new Error(data.detail || 'Upload failed');
          state[idx].status = 'uploaded';
          state[idx].photo_id = data.photo_id;
          render();
        }} catch (e) {{
          err.textContent = e.message; err.style.display = 'block';
          btn.disabled = false; btn.textContent = 'Try again';
        }}
      }};
      card.append(inp, btn, err);
    }} else if (it.item_type === 'Radio' && it.options && it.options.length) {{
      const opts = document.createElement('div'); opts.className = 'opts';
      const err = document.createElement('div'); err.className = 'err';
      it.options.forEach((o) => {{
        const b = document.createElement('button'); b.type = 'button'; b.className = 'opt'; b.textContent = o;
        b.onclick = async () => {{
          err.style.display = 'none'; b.disabled = true;
          try {{
            const res = await fetch('/api/request/' + TOKEN + '/answer', {{
              method: 'POST', headers: {{ 'Content-Type': 'application/json' }},
              body: JSON.stringify({{ item_id: it.item_id, value: o }})
            }});
            const data = await res.json();
            if (!res.ok) throw new Error(data.detail || 'Could not save');
            state[idx].status = 'answered'; state[idx].answer = o;
            render();
          }} catch (e) {{ err.textContent = e.message; err.style.display = 'block'; b.disabled = false; }}
        }};
        opts.appendChild(b);
      }});
      card.append(opts, err);
    }} else if (it.item_type === 'Checkbox' && it.options && it.options.length) {{
      const sel = multiSel[it.item_id] || (multiSel[it.item_id] = []);
      const opts = document.createElement('div'); opts.className = 'opts';
      const err = document.createElement('div'); err.className = 'err';
      it.options.forEach((o) => {{
        const b = document.createElement('button'); b.type = 'button';
        b.className = 'opt' + (sel.includes(o) ? ' on' : ''); b.textContent = o;
        b.onclick = () => {{
          const i = sel.indexOf(o); if (i >= 0) sel.splice(i, 1); else sel.push(o);
          render();
        }};
        opts.appendChild(b);
      }});
      const save = document.createElement('button');
      save.type = 'button'; save.className = 'btn'; save.style.marginTop = '10px';
      save.textContent = 'Save selection'; save.disabled = !sel.length;
      save.onclick = async () => {{
        save.disabled = true; err.style.display = 'none';
        try {{
          const res = await fetch('/api/request/' + TOKEN + '/answer', {{
            method: 'POST', headers: {{ 'Content-Type': 'application/json' }},
            body: JSON.stringify({{ item_id: it.item_id, value: sel }})
          }});
          const data = await res.json();
          if (!res.ok) throw new Error(data.detail || 'Could not save');
          state[idx].status = 'answered'; state[idx].answer = [...sel];
          render();
        }} catch (e) {{ err.textContent = e.message; err.style.display = 'block'; save.disabled = false; }}
      }};
      card.append(opts, save, err);
    }} else {{
      const row = document.createElement('div'); row.className = 'input-row';
      const inp = document.createElement('input'); inp.type = 'text'; inp.placeholder = 'Type your answer…';
      const save = document.createElement('button'); save.type = 'button'; save.textContent = 'Send';
      const err = document.createElement('div'); err.className = 'err';
      save.onclick = async () => {{
        if (!inp.value.trim()) return;
        save.disabled = true; err.style.display = 'none';
        try {{
          const res = await fetch('/api/request/' + TOKEN + '/answer', {{
            method: 'POST', headers: {{ 'Content-Type': 'application/json' }},
            body: JSON.stringify({{ item_id: it.item_id, value: inp.value.trim() }})
          }});
          const data = await res.json();
          if (!res.ok) throw new Error(data.detail || 'Could not save');
          state[idx].status = 'answered'; state[idx].answer = inp.value.trim();
          render();
        }} catch (e) {{ err.textContent = e.message; err.style.display = 'block'; save.disabled = false; }}
      }};
      row.append(inp, save);
      card.append(row, err);
    }}
    root.appendChild(card);
  }});
}}
render();
</script>
</body>
</html>""")


@app.post("/api/request/{token}/upload")
async def fulfill_photo_request(
    token: str,
    file: UploadFile = File(...),
    item_id: str | None = Form(default=None),
    provider: str | None = None,
) -> dict:
    req = state.get_request(token)
    if not req:
        raise HTTPException(404, "photo request not found")
    req_items = req.get("items") or []
    target_id = item_id
    if not target_id:
        pending_photo = next((it["item_id"] for it in req_items if it.get("kind") == "photo" and it.get("status") == "pending"), None)
        target_id = pending_photo or req["item_id"]
    uploads = await _read_uploads([file])
    visit = _visit(req["visit_id"])
    for name, data in uploads:
        store.add_photo(visit, name, data, requested_slot=target_id)  # filed under the slot it was asked for
    saved = _saved(visit)
    result = _run(visit, provider or (saved.provider if saved else None))
    photo_id = visit.photos[-1].id
    for it in req_items:
        if it["item_id"] == target_id:
            it["status"] = "uploaded"
            it["photo_id"] = photo_id
    req["photo_id"] = photo_id
    if req_items:
        _sync_request_status(req)
    else:
        req["status"] = "uploaded"
    state.save_request(req)
    return {"status": "uploaded", "visit_id": visit.id, "item_id": target_id, "photo_id": photo_id, "flags": len(result.flags)}


@app.post("/api/request/{token}/answer")
def fulfill_info_request(token: str, body: RequestAnswerBody) -> dict:
    req = state.get_request(token)
    if not req:
        raise HTTPException(404, "photo request not found")
    req_items = req.get("items") or []
    target = next((it for it in req_items if it["item_id"] == body.item_id), None)
    if not target:
        raise HTTPException(404, "item not in this request")
    visit = _visit(req["visit_id"])
    checklist = _checklist(visit)
    # Record the customer's follow-up message in the visit transcript so it appears in the chat thread too
    val_text = ", ".join(body.value) if isinstance(body.value, list) else str(body.value)
    store.add_segments(visit, f"{target['label']}: {val_text}", "Homeowner (follow-up form)")
    try:
        result = correct_item(_result(visit), checklist, visit, body.item_id, body.value)
    except ValueError as e:
        raise HTTPException(400, str(e))
    store.save_result(result)
    target["status"] = "answered"
    target["answer"] = body.value
    _sync_request_status(req)
    state.save_request(req)
    return {"status": "answered", "visit_id": visit.id, "item_id": body.item_id, "value": body.value}


@app.delete("/api/visits/{visit_id}")
def delete(visit_id: str) -> dict:
    visit = _visit(visit_id)
    if visit.kind != "upload":
        raise HTTPException(400, "test visits cannot be deleted")
    store.delete_visit(visit_id)
    state.forget_visit(visit_id)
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
                        headers={"Cache-Control": "no-cache"})
    return FileResponse(p.path, headers={"Cache-Control": "no-cache"})


@app.get("/api/visits/{visit_id}/audio")
def visit_audio(visit_id: str):
    visit = _visit(visit_id)
    if not visit.audio_path or not Path(visit.audio_path).exists():
        raise HTTPException(404, "audio recording not found")
    p = Path(visit.audio_path)
    media = voice.AUDIO_MIME.get(p.suffix.lower(), "audio/wav")
    return FileResponse(p, media_type=media)


@app.get("/api/evals")
def evals() -> dict:
    return load_latest()


@app.post("/api/evals/run")
def evals_run(provider: str | None = None) -> dict:
    _provider(provider)  # fail early with a clear message
    return run_evals(provider)


if WEB_DIST.exists():
    app.mount("/", StaticFiles(directory=WEB_DIST, html=True), name="web")
