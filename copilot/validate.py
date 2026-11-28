"""Check every model answer before it is used. Nothing a model returns is trusted as-is.

- item ids must exist, values must be real options of that item
- slots must be Image items of this checklist
- findings must be from the catalogue
- a transcript quote must appear verbatim in the transcript, or the evidence is marked unverified
"""
from __future__ import annotations

import re

from .checklist import CHOICE, Checklist
from .flags import FINDINGS
from .models import Evidence, Finding, Observation, PhotoReading, Segment, TranscriptReading

UNVERIFIED_PENALTY = 0.5


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9 ]+", "", re.sub(r"\s+", " ", text.lower())).strip()


def _clamp(c: float) -> float:
    return max(0.0, min(float(c), 1.0))


def _clean_box(box) -> list[int] | None:
    """Validate a Gemini [ymin, xmin, ymax, xmax] box in 0..1000 coordinates."""
    if not isinstance(box, (list, tuple)) or len(box) != 4:
        return None
    try:
        vals = [max(0, min(1000, int(round(float(v))))) for v in box]
    except (TypeError, ValueError):
        return None
    ymin, xmin, ymax, xmax = vals
    if ymax <= ymin or xmax <= xmin:
        return None
    # ignore degenerate tiny boxes (< 1%) or full-frame non-specific boxes (> 99% area)
    area = (ymax - ymin) * (xmax - xmin)
    if area < 100 or area > 990_000:
        return None
    return vals


def _clean_observation(checklist: Checklist, o: Observation, allowed_types: tuple[str, ...]) -> Observation | None:
    item = checklist.item(o.item_id)
    if not item or item.type not in allowed_types or item.computed:
        return None
    values = [v for v in o.values if isinstance(v, str) and v.strip()]
    if item.type in CHOICE:
        lookup = {_norm(opt): opt for opt in item.options}
        values = [lookup[_norm(v)] for v in values if _norm(v) in lookup]
        if item.type == "Radio":
            values = values[:1]
    if not values:
        return None
    return o.model_copy(update={"values": values, "confidence": _clamp(o.confidence)})


def clean_photo_reading(checklist: Checklist, reading: PhotoReading) -> PhotoReading:
    slots = {i.id for i in checklist.of_type("Image")}
    observations = []
    for o in reading.observations:
        o = _clean_observation(checklist, o, ("Radio", "Checkbox", "Freetext"))
        if o:
            ev = o.evidence.model_copy(update={
                "type": "photo", "photo_id": reading.photo_id, "segment": None,
                "box_2d": _clean_box(o.evidence.box_2d),
            })
            observations.append(o.model_copy(update={"evidence": ev}))
    findings = []
    for f in reading.findings:
        if f.code not in FINDINGS:
            continue
        box = _clean_box(f.box_2d or (f.evidence.box_2d if f.evidence else None))
        ev = Evidence(type="photo", photo_id=reading.photo_id, note=f.detail, box_2d=box)
        findings.append(f.model_copy(update={"confidence": _clamp(f.confidence), "box_2d": box, "evidence": ev}))
    quality = reading.quality.model_copy(update={"box_2d": _clean_box(reading.quality.box_2d)})
    return reading.model_copy(update={
        "slots": [s for s in dict.fromkeys(reading.slots) if s in slots],
        "quality": quality,
        "observations": observations,
        "findings": findings,
    })


def _ground(ev: Evidence, segments: list[Segment]) -> Evidence:
    """Find the quote in the transcript. Fix a wrong segment number; mark it unverified if absent."""
    quote = _norm(ev.quote or "")
    if not quote:
        return ev.model_copy(update={"verified": False})
    by_idx = {s.idx: s for s in segments}
    cited = by_idx.get(ev.segment) if ev.segment is not None else None
    if cited and quote in _norm(cited.text):
        return ev.model_copy(update={"verified": True})
    for s in segments:
        if quote in _norm(s.text):
            return ev.model_copy(update={"segment": s.idx, "verified": True})
    return ev.model_copy(update={"verified": False})


def clean_transcript_reading(checklist: Checklist, reading: TranscriptReading, segments: list[Segment]) -> TranscriptReading:
    statements = []
    for o in reading.statements:
        o = _clean_observation(checklist, o, ("Radio", "Checkbox", "Freetext"))
        if not o:
            continue
        ev = _ground(o.evidence.model_copy(update={"type": "transcript", "photo_id": None}), segments)
        conf = o.confidence if ev.verified else o.confidence * UNVERIFIED_PENALTY
        statements.append(o.model_copy(update={"evidence": ev, "confidence": round(conf, 3)}))
    findings: list[Finding] = []
    for f in reading.findings:
        if f.code not in FINDINGS or not f.evidence:
            continue
        ev = _ground(f.evidence.model_copy(update={"type": "transcript", "photo_id": None}), segments)
        if ev.verified:  # a hazard nobody actually said is dropped
            findings.append(f.model_copy(update={"evidence": ev, "confidence": _clamp(f.confidence)}))
    statements.sort(key=lambda o: o.evidence.segment or 0)  # spoken order: the reconciler lets the last clear statement win
    return reading.model_copy(update={"statements": statements, "findings": findings})
