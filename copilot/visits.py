"""Step 1 (ingest) and storage: load test visits, create visits from uploads, save results.

Photos get neutral ids (P01, P02, ...) here. The original file name stays on disk and is never
passed to a model, so a descriptive name cannot leak the answer.
"""
from __future__ import annotations

import json
import re
import shutil
import uuid
from pathlib import Path

from . import checklist as cl
from .checklist import ROOT
from .models import Photo, Segment, Visit, VisitResult

TEST_DIR = ROOT / "visits"
# visits built on Reonic's transcripts carry their text, so they live in the gitignored data folder
TEST_DIRS = [ROOT / "reonic-challenge" / "visits", TEST_DIR]  # real transcripts on Reonic's checklist come first
UPLOAD_DIR = ROOT / "uploads"
RUNS_DIR = ROOT / "runs"
PROVIDED_IMAGES = ROOT / "reonic-challenge" / "images"
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".webp"}
AUDIO_EXT = {".wav", ".mp3", ".m4a", ".webm", ".ogg", ".mp4"}

LINE_RE = re.compile(r"^\s*(?:\[?(\d{1,2}:\d{2}(?::\d{2})?)\]?\s*)?([^:\[\]]{1,40}):\s*(.+)$")


def parse_transcript(raw) -> list[Segment]:
    """Accept a list of {speaker, start, text} or plain text with 'Speaker: text' lines."""
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            segments, pending = [], None
            for line in raw.splitlines():
                m = LINE_RE.match(line)
                if m:
                    pending = Segment(idx=len(segments) + 1, start=m.group(1), speaker=m.group(2).strip(), text=m.group(3).strip())
                    segments.append(pending)
                elif line.strip() and pending:
                    pending.text += " " + line.strip()
                elif line.strip():
                    pending = Segment(idx=len(segments) + 1, speaker="Speaker", text=line.strip())
                    segments.append(pending)
            return segments
    if isinstance(raw, dict):
        raw = raw.get("segments") or raw.get("transcript") or []
    return [
        Segment(idx=i, speaker=str(s.get("speaker", "Speaker")), start=_clock(s), text=str(s.get("text", "")).strip())
        for i, s in enumerate(raw, 1) if str(s.get("text", "")).strip()
    ]


def _clock(seg: dict) -> str | None:
    if seg.get("start") or seg.get("timestamp"):
        return str(seg.get("start") or seg.get("timestamp"))
    secs = seg.get("timeSeconds")
    if isinstance(secs, (int, float)):
        return f"{int(secs) // 60:02d}:{int(secs) % 60:02d}"
    return None


def _find_provided(key: str) -> Path | None:
    if not PROVIDED_IMAGES.exists():
        return None
    return next(iter(sorted(PROVIDED_IMAGES.glob(f"*_{key}*"))), None)


def _transcript_source(folder: Path, ref):
    """A test visit may point at one of Reonic's provided transcripts instead of carrying its own."""
    if isinstance(ref, str) and ref.endswith(".json"):
        path = ROOT / "reonic-challenge" / "provided" / ref
        return json.loads(path.read_text()) if path.exists() else []
    return ref


def _load_test(folder: Path) -> Visit:
    spec = json.loads((folder / "visit.json").read_text())
    photos = []
    for i, ref in enumerate(spec["photos"], 1):
        local = folder / "photos" / ref
        path = local if local.exists() else _find_provided(ref)
        if path is None:
            continue  # provided photo not on this machine
        photos.append(Photo(id=f"P{i:02d}", path=str(path), original_name=path.name))
    return Visit(
        id=spec["id"], title=spec["title"], description=spec.get("description", ""), kind="test",
        checklist=spec.get("checklist", "own"),
        photos=photos, transcript=parse_transcript(_transcript_source(folder, spec["transcript"])),
        traps=spec.get("traps", []), expected=spec.get("expected"), transcript_truth=spec.get("transcript_truth"),
    )


def _load_upload(folder: Path) -> Visit:
    return Visit.model_validate_json((folder / "visit.json").read_text())


def list_visits() -> list[Visit]:
    out = []
    for base in TEST_DIRS:
        for folder in sorted(base.glob("*/")):
            if (folder / "visit.json").exists():
                out.append(_load_test(folder))
    if UPLOAD_DIR.exists():
        for folder in sorted(UPLOAD_DIR.glob("*/"), key=lambda p: p.stat().st_mtime, reverse=True):
            if (folder / "visit.json").exists():
                out.append(_load_upload(folder))
    return out


def get_visit(visit_id: str) -> Visit | None:
    if not re.fullmatch(r"[A-Za-z0-9_-]+", visit_id):
        return None
    for base in TEST_DIRS:
        if (base / visit_id / "visit.json").exists():
            return _load_test(base / visit_id)
    if (UPLOAD_DIR / visit_id / "visit.json").exists():
        return _load_upload(UPLOAD_DIR / visit_id)
    return None


def _save_upload(visit: Visit) -> None:
    folder = UPLOAD_DIR / visit.id
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "visit.json").write_text(visit.model_dump_json(indent=2))


def _store_photo(visit: Visit, filename: str, data: bytes, added_later: bool = False,
                 requested_slot: str | None = None) -> Photo:
    ext = Path(filename).suffix.lower()
    if ext not in IMAGE_EXT:
        raise ValueError(f"not an image file: {filename}")
    n = len(visit.photos) + 1
    folder = UPLOAD_DIR / visit.id / "photos"
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"P{n:02d}{ext}"  # stored under the neutral id, never the uploaded name
    path.write_bytes(data)
    photo = Photo(id=f"P{n:02d}", path=str(path), original_name=Path(filename).name, added_later=added_later,
                  requested_slot=requested_slot)
    visit.photos.append(photo)
    return photo


def store_audio(visit: Visit, filename: str, data: bytes) -> str:
    ext = Path(filename).suffix.lower()
    if ext not in AUDIO_EXT:
        raise ValueError(f"not a supported audio file: {filename}")
    folder = UPLOAD_DIR / visit.id
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"audio{ext}"
    path.write_bytes(data)
    visit.audio_path = str(path)
    return visit.audio_path


def create_visit(title: str, files: list[tuple[str, bytes]], transcript_raw: str, checklist: str | None = None,
                 audio: tuple[str, bytes] | None = None, description: str = "", visit_id: str | None = None) -> Visit:
    vid = visit_id if (visit_id and re.fullmatch(r"[A-Za-z0-9_-]{2,64}", visit_id)) else f"u{uuid.uuid4().hex[:8]}"
    visit = Visit(id=vid, title=title or "New site visit", description=description, kind="upload",
                  checklist=checklist or cl.default_name(),
                  transcript=parse_transcript(transcript_raw) if transcript_raw.strip() else [])
    for name, data in files:
        _store_photo(visit, name, data)
    if audio:
        store_audio(visit, audio[0], audio[1])
    _save_upload(visit)
    return visit


def add_photo(visit: Visit, filename: str, data: bytes, requested_slot: str | None = None) -> Visit:
    """Add a photo to any visit. A test visit is first copied into uploads so the test set stays untouched."""
    if visit.kind == "test":
        raise ValueError("copy the test visit first")
    _store_photo(visit, filename, data, added_later=True, requested_slot=requested_slot)
    _save_upload(visit)
    return visit


def add_segments(visit: Visit, text: str, speaker: str = "Consultant (voice note)") -> Visit:
    if visit.kind == "test":
        raise ValueError("copy the test visit first")
    visit.transcript.append(Segment(idx=len(visit.transcript) + 1, speaker=speaker, text=text.strip()))
    _save_upload(visit)
    return visit


def copy_to_upload(visit: Visit, without_photos: list[str] | None = None) -> Visit:
    """Working copy of a test visit: same photos (optionally minus some), same transcript, no expected answers."""
    copy = Visit(id=f"u{uuid.uuid4().hex[:8]}", title=f"{visit.title} (working copy)", kind="upload", transcript=visit.transcript,
                 checklist=visit.checklist, source_id=visit.id,
                 transcript_truth=visit.transcript_truth)  # only the offline stand-in reads this
    for p in visit.photos:
        if without_photos and p.id in without_photos:
            continue
        _store_photo(copy, p.original_name, Path(p.path).read_bytes())
    _save_upload(copy)
    return copy


def added_at(visit: Visit) -> str | None:
    """When the visit's own file was created, as an ISO timestamp. This is when it was added here, not the day of the visit."""
    from datetime import datetime, timezone
    for base in (UPLOAD_DIR, *TEST_DIRS):
        path = base / visit.id / "visit.json"
        if path.exists():
            st = path.stat()
            return datetime.fromtimestamp(getattr(st, "st_birthtime", st.st_mtime), timezone.utc).isoformat(timespec="seconds")
    return None


def save_result(result: VisitResult) -> None:
    RUNS_DIR.mkdir(exist_ok=True)
    (RUNS_DIR / f"{result.visit_id}.json").write_text(result.model_dump_json(indent=2))


def load_result(visit_id: str, fingerprint: str | None = None) -> VisitResult | None:
    """With a fingerprint, a result made for a different checklist version counts as no result."""
    path = RUNS_DIR / f"{visit_id}.json"
    if not path.exists():
        return None
    result = VisitResult.model_validate_json(path.read_text())
    if fingerprint and result.checklist_fingerprint != fingerprint:
        return None
    return result


def delete_visit(visit_id: str) -> None:
    if re.fullmatch(r"[A-Za-z0-9_-]+", visit_id) and (UPLOAD_DIR / visit_id).exists():
        shutil.rmtree(UPLOAD_DIR / visit_id)
        (RUNS_DIR / f"{visit_id}.json").unlink(missing_ok=True)
