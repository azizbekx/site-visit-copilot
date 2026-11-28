"""The five steps, in order. Only steps 2 and 3 call a model.

  1. ingest      neutral photo ids, transcript segments            (visits.py)
  2. photos      one independent reading per photo                 (provider)
  3. transcript  statements with verbatim quotes                   (provider)
  4. validate    drop anything the checklist or transcript does not back  (validate.py)
  5. reconcile   photo vs conversation -> filled / missing / conflict     (reconcile.py)
  6. flags       fixed rules over findings and item statuses             (flags.py)
"""
from __future__ import annotations

import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from typing import Callable

from .checklist import Checklist
from .flags import build_flags
from .models import Evidence, ItemAnswer, PhotoReading, Step, TranscriptReading, Visit, VisitResult
from .providers.base import Provider
from .reconcile import reconcile
from .validate import clean_photo_reading, clean_transcript_reading

MAX_PARALLEL = 6


class _Timer:
    def __init__(self, trace: list[Step], name: str):
        self.trace, self.name, self.detail = trace, name, ""

    def __enter__(self):
        self.t = time.perf_counter()
        return self

    def __exit__(self, *exc):
        self.trace.append(Step(name=self.name, ms=int((time.perf_counter() - self.t) * 1000), detail=self.detail))


def decide(checklist: Checklist, visit: Visit, photos: list[PhotoReading], transcript: TranscriptReading,
           previous: VisitResult | None, provider_name: str, trace: list[Step]) -> VisitResult:
    """Steps 5 and 6. Pure Python, so corrections and added photos re-run it instantly."""
    with _Timer(trace, "reconcile") as t:
        items = reconcile(checklist, photos, transcript, previous.items if previous else None)
        counts: dict[str, int] = {}
        for a in items.values():
            counts[a.status] = counts.get(a.status, 0) + 1
        t.detail = ", ".join(f"{n} {s}" for s, n in sorted(counts.items()))
    with _Timer(trace, "flags") as t:
        flags = build_flags(checklist, items, photos, transcript)
        t.detail = f"{len(flags)} flags"
    return VisitResult(
        visit_id=visit.id, provider=provider_name, checklist_id=checklist.id,
        created_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
        items=items, flags=flags, photos=photos, transcript=transcript,
        transcript_segments=len(visit.transcript), checklist_fingerprint=checklist.fingerprint(), trace=trace,
    )


def bind_requested_slot(checklist: Checklist, photo, reading: PhotoReading) -> PhotoReading:
    """A photo the homeowner sent for a named slot is filed under that slot.

    The request is a second source next to the model. If the model did not recognise the photo as that slot,
    the slot is marked unconfirmed and reconcile asks a person to look, instead of silently trusting either."""
    slot = getattr(photo, "requested_slot", None)
    item = checklist.item(slot) if slot else None
    if item is None or item.type != "Image" or reading.error or slot in reading.slots:
        return reading
    return reading.model_copy(update={"slots": [slot, *reading.slots], "unconfirmed_slots": [slot]})


def run_visit(visit: Visit, checklist: Checklist, provider: Provider, previous: VisitResult | None = None,
              reuse: bool = True, on_event: Callable[[dict], None] | None = None) -> VisitResult:
    """Run the whole pipeline. Human-locked fields in `previous` are always kept.

    With reuse=True, photos and transcript already read by the same provider are not read again.
    If `on_event` is given, emits structured progress events as each photo and step completes.
    """
    def emit(event: dict) -> None:
        if on_event:
            on_event(event)

    trace: list[Step] = []
    reuse = reuse and previous is not None and previous.provider == provider.name
    known = {r.photo_id: r for r in previous.photos} if reuse else {}
    todo = [p for p in visit.photos if p.id not in known or known[p.id].error]

    reuse_transcript = reuse and not previous.transcript.error and previous.transcript_segments == len(visit.transcript)

    # segments added since the last run (a voice note): read only those and merge
    seen = previous.transcript_segments if reuse and not previous.transcript.error else 0
    appended = 0 < seen < len(visit.transcript)

    emit({
        "type": "start",
        "total_photos": len(visit.photos),
        "todo_photos": len(todo),
        "segments": len(visit.transcript),
        "provider": provider.name,
    })
    for p in visit.photos:
        if p.id in known and not known[p.id].error:
            emit({"type": "photo", "reused": True, "photo": known[p.id].model_dump()})

    def read_transcript():
        t0 = time.perf_counter()
        source = visit.model_copy(update={"transcript": visit.transcript[seen:]}) if appended else visit
        raw = provider.read_transcript(source, checklist)
        return raw, int((time.perf_counter() - t0) * 1000)

    def read_one_photo(p):
        t0 = time.perf_counter()
        cleaned = clean_photo_reading(checklist, provider.read_photo(p, checklist, visit))
        cleaned = bind_requested_slot(checklist, p, cleaned)
        return cleaned, int((time.perf_counter() - t0) * 1000)

    with ThreadPoolExecutor(max_workers=MAX_PARALLEL + 1) as pool:
        # the transcript is read while the photos are being read; neither sees the other
        pending = None if reuse_transcript else pool.submit(read_transcript)
        with _Timer(trace, "photos") as t:
            futures = {pool.submit(read_one_photo, p): p for p in todo}
            fresh_map: dict[str, PhotoReading] = {}
            for fut in as_completed(futures):
                cleaned, ms = fut.result()
                fresh_map[cleaned.photo_id] = cleaned
                emit({"type": "photo", "reused": False, "ms": ms, "photo": cleaned.model_dump()})
            fresh = [fresh_map[p.id] for p in todo]
            by_id = {**known, **fresh_map}
            photos = [by_id[p.id] for p in visit.photos]
            failed = sum(1 for r in fresh if r.error)
            t.detail = f"{len(fresh)} read, {len(photos) - len(fresh)} reused" + (f", {failed} failed" if failed else "")
        if pending is None:
            transcript = previous.transcript
            trace.append(Step(name="transcript", ms=0, detail="reused"))
            emit({"type": "transcript", "reused": True, "statements": len(transcript.statements), "ms": 0})
        else:
            raw, ms = pending.result()
            transcript = clean_transcript_reading(checklist, raw, visit.transcript)
            dropped = len(raw.statements) - len(transcript.statements)
            unverified = sum(1 for s in transcript.statements if not s.evidence.verified)
            detail = f"{len(transcript.statements)} statements, {dropped} dropped, {unverified} quotes not found"
            if appended and not raw.error:
                new = [s for s in transcript.statements if (s.evidence.segment or 0) > seen]
                transcript = previous.transcript.model_copy(update={
                    "statements": sorted(previous.transcript.statements + new, key=lambda s: s.evidence.segment or 0),
                    "findings": previous.transcript.findings + [f for f in transcript.findings if (f.evidence.segment or 0) > seen],
                })
                detail = f"{len(visit.transcript) - seen} new segment(s) read, {len(new)} new statements, {seen} segments reused"
            trace.append(Step(name="transcript", ms=ms, detail=detail))
            emit({"type": "transcript", "reused": False, "statements": len(transcript.statements),
                  "findings": len(transcript.findings), "ms": ms, "detail": detail})

    result = decide(checklist, visit, photos, transcript, previous, provider.name, trace)
    emit({"type": "reconcile", "flags": len(result.flags),
          "conflicts": sum(1 for a in result.items.values() if a.status == "conflict"),
          "filled": sum(1 for a in result.items.values() if a.status in ("filled", "corrected"))})
    return result


def _perception(result: VisitResult) -> list[Step]:
    """Keep the timing of the model steps when only the Python steps re-run."""
    return [s for s in result.trace if s.name in ("photos", "transcript")]


def correct_item(result: VisitResult, checklist: Checklist, visit: Visit, item_id: str, value) -> VisitResult:
    """A human sets a field. It is locked, so later re-runs and added photos leave it alone."""
    item = checklist.item(item_id)
    if item is None or item.type in ("Title", "Description", "Signature"):
        raise ValueError(f"{item_id} cannot be corrected")
    if item.type == "Radio" and value is not None and value not in item.options:
        raise ValueError(f"'{value}' is not an option of {item_id}")
    if item.type == "Checkbox" and any(v not in item.options for v in value or []):
        raise ValueError(f"unknown option for {item_id}")
    if item.type == "Image" and any(v not in {p.id for p in visit.photos} for v in value or []):
        raise ValueError(f"unknown photo for {item_id}")
    old = result.items.get(item_id)
    kept = [e for e in (old.evidence if old else []) if e.type != "human"]
    first = old is not None and not old.locked
    result.items[item_id] = ItemAnswer(
        item_id=item_id, type=item.type, value=value, status="corrected", confidence=1.0, locked=True,
        machine_value=old.value if first else (old.machine_value if old else None),
        machine_status=old.status if first else (old.machine_status if old else None),
        evidence=[Evidence(type="human", note="Set by the user"), *kept],
        candidates=old.candidates if old else [],
    )
    return decide(checklist, visit, result.photos, result.transcript, result, result.provider, _perception(result))


def unlock_item(result: VisitResult, checklist: Checklist, visit: Visit, item_id: str) -> VisitResult:
    if item_id in result.items:
        result.items[item_id].locked = False
    return decide(checklist, visit, result.photos, result.transcript, result, result.provider, _perception(result))
