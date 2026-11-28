"""HTTP API for the Site Visit Copilot.  Run: .venv/bin/uvicorn api:app --reload --port 8000"""
from __future__ import annotations

import html
import io
import json
import os
import queue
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
        "open_requests": n_open, "customer": name, "subtitle": rest,
        "added_at": store.added_at(visit), "analysed_at": result.created_at if result else None,
    }


def _payload(visit: Visit, result: VisitResult | None) -> dict:
    score = score_visit(visit, result) if result and visit.kind == "test" and visit.expected else None
    checklist = _checklist(visit)
    return {"visit": _public_visit(visit), "result": result.model_dump() if result else None, "score": score,
            "checklist": checklist.model_dump(), "overview": _overview(visit, checklist, result),
            "item_zones": overview.item_zones(checklist)}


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
                 files: list[UploadFile] = File(default=[])) -> dict:
    _limit(title, MAX_TITLE, "title")
    _limit(transcript, MAX_TRANSCRIPT, "transcript")
    if checklist and checklist not in cl.available():
        raise HTTPException(400, f"unknown checklist '{checklist}'")
    uploads = await _read_uploads(files)
    if not uploads and not transcript.strip():
        raise HTTPException(400, "add at least one photo or a transcript")
    visit = store.create_visit(title, uploads, transcript, checklist=checklist)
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
    if checklist.name != "reonic" and not checklist.name.startswith("custom_"):
        raise HTTPException(400, "export is for visits on a Reonic checklist")
    result = _result(visit)
    return {"checklist": checklist.id, "visit": visit.id, "items": reonic.export(checklist, result.items),
            "flags": [f.model_dump(exclude_none=True) for f in result.flags]}


# --- Live homeowner photo request loop (QR / shareable mobile upload link) ---



def _lan_ip() -> str | None:
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("10.255.255.255", 1))
        ip = s.getsockname()[0]
        s.close()
        return ip
    except Exception:
        return None


class PhotoRequestBody(BaseModel):
    item_id: str
    slot_label: str


@app.post("/api/visits/{visit_id}/request-photo")
def create_photo_request(visit_id: str, body: PhotoRequestBody, request: Request) -> dict:
    """Create a live upload link/QR so a homeowner can snap a missing photo from their phone."""
    visit = _visit(visit_id)
    if visit.kind == "test":
        # create a working copy upfront so the test visit remains immutable while the live demo updates it
        visit = store.copy_to_upload(visit)
        _run(visit)
    token = secrets.token_urlsafe(8)
    base = str(request.base_url).rstrip("/")
    lan_ip = _lan_ip()
    port = request.url.port
    lan_url = f"http://{lan_ip}:{port}/request/{token}" if lan_ip and request.url.hostname in ("localhost", "127.0.0.1") and port else f"{base}/request/{token}"
    local_url = f"{base}/request/{token}"
    message = (
        f"Hi! Regarding your upcoming solar & heat pump offer ({overview.customer_name(visit.title)[0]}): "
        f"we're missing one quick photo so our planner can finish your quote without a second visit:\n\n"
        f"• {body.slot_label}\n\n"
        f"You can snap and upload it directly here: {lan_url}"
    )
    return state.save_request({
        "token": token,
        "visit_id": visit.id,
        "visit_title": visit.title,
        "item_id": body.item_id,
        "slot_label": body.slot_label,
        "status": "pending",
        "photo_id": None,
        "url": local_url,
        "lan_url": lan_url,
        "message": message,
    })


@app.get("/api/request/{token}")
def get_photo_request(token: str) -> dict:
    req = state.get_request(token)
    if not req:
        raise HTTPException(404, "photo request not found")
    return req


@app.get("/api/request/{token}/qr.svg")
def get_photo_request_qr(token: str):
    from copilot import qr
    req = state.get_request(token)
    if not req:
        raise HTTPException(404, "photo request not found")
    return Response(qr.to_svg(req["lan_url"]), media_type="image/svg+xml",
                    headers={"Cache-Control": "no-store"})


@app.get("/request/{token}", response_class=HTMLResponse)
def homeowner_upload_page(token: str):
    """Standalone mobile-first upload page the homeowner opens by scanning the QR code or tapping the SMS link."""
    req = state.get_request(token)
    if not req:
        return HTMLResponse("<h2>This upload link has expired.</h2>", status_code=404)
    slot = html.escape(req["slot_label"])
    title = html.escape(overview.customer_name(req["visit_title"])[0])
    tok = html.escape(token)
    return HTMLResponse(f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<title>Upload Missing Photo · Site Visit Copilot</title>
<style>
  * {{ box-sizing: border-box; font-family: -apple-system, BlinkMacSystemFont, "Inter", "Segoe UI", sans-serif; }}
  body {{ margin: 0; min-height: 100vh; background: linear-gradient(160deg, #07122B 0%, #0E2356 100%); color: #fff; display: flex; align-items: center; justify-content: center; padding: 20px; }}
  .card {{ width: 100%; max-width: 420px; background: #fff; color: #0F172A; border-radius: 20px; padding: 28px 24px; box-shadow: 0 24px 60px rgba(0,0,0,0.35); }}
  .brand {{ display: inline-flex; align-items: center; gap: 8px; font-weight: 700; font-size: 13px; color: #1E4FD8; letter-spacing: 0.02em; text-transform: uppercase; }}
  h1 {{ margin: 14px 0 8px; font-size: 22px; line-height: 1.25; }}
  p {{ margin: 0; color: #475569; font-size: 15px; line-height: 1.5; }}
  .slot {{ margin: 18px 0; padding: 14px 16px; background: #EFF4FF; border: 1px solid #C7D9FF; border-radius: 12px; color: #102A6B; font-weight: 600; font-size: 16px; }}
  .btn {{ display: flex; align-items: center; justify-content: center; width: 100%; padding: 15px 18px; border: 0; border-radius: 12px; background: #1E4FD8; color: #fff; font-size: 16px; font-weight: 600; cursor: pointer; }}
  .btn:disabled {{ opacity: 0.6; }}
  .tips {{ margin-top: 16px; font-size: 13px; color: #64748B; }}
  .done {{ display: none; text-align: center; padding: 12px 0; }}
  .done h2 {{ color: #047857; margin: 10px 0 6px; }}
  #err {{ color: #BE123C; font-size: 14px; margin-top: 12px; display: none; }}
</style>
</head>
<body>
  <div class="card">
    <div class="brand">Site Visit Copilot · {title}</div>
    <div id="form-box">
      <h1>One quick photo needed</h1>
      <p>Your installer needs this photo to finalize your quote without scheduling a second visit:</p>
      <div class="slot">{slot}</div>
      <input id="file" type="file" accept="image/*" capture="environment" style="display:none" />
      <button id="btn" class="btn" onclick="document.getElementById('file').click()">Take or Choose Photo</button>
      <div id="err"></div>
      <div class="tips">Tip: Stand back enough so labels and surroundings are sharp and without flash glare.</div>
    </div>
    <div id="done" class="done">
      <div style="font-size:44px">✓</div>
      <h2>Photo received!</h2>
      <p>Your installer's checklist is updating right now. You can close this page.</p>
    </div>
  </div>
<script>
const input = document.getElementById('file');
const btn = document.getElementById('btn');
const err = document.getElementById('err');
input.addEventListener('change', async () => {{
  const f = input.files[0];
  if (!f) return;
  err.style.display = 'none';
  btn.disabled = true;
  btn.textContent = 'Uploading & checking photo…';
  try {{
    const fd = new FormData();
    fd.append('file', f);
    const res = await fetch('/api/request/{tok}/upload', {{ method: 'POST', body: fd }});
    const data = await res.json();
    if (!res.ok) throw new Error(data.detail || 'Upload failed');
    document.getElementById('form-box').style.display = 'none';
    document.getElementById('done').style.display = 'block';
  }} catch (e) {{
    err.textContent = e.message;
    err.style.display = 'block';
    btn.disabled = false;
    btn.textContent = 'Try again';
  }}
}});
</script>
</body>
</html>""")


@app.post("/api/request/{token}/upload")
async def fulfill_photo_request(token: str, file: UploadFile = File(...), provider: str | None = None) -> dict:
    req = state.get_request(token)
    if not req:
        raise HTTPException(404, "photo request not found")
    uploads = await _read_uploads([file])
    visit = _visit(req["visit_id"])
    for name, data in uploads:
        store.add_photo(visit, name, data, requested_slot=req["item_id"])  # filed under the slot it was asked for
    saved = _saved(visit)
    result = _run(visit, provider or (saved.provider if saved else None))
    req["status"] = "uploaded"
    req["photo_id"] = visit.photos[-1].id
    state.save_request(req)
    return {"status": "uploaded", "visit_id": visit.id, "photo_id": req["photo_id"], "flags": len(result.flags)}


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
