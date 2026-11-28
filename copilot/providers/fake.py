"""Offline stand-in for the model. It answers from our hand-written labels, not from pixels.

Used for tests and for developing without credits: it exercises every step after perception
(validation, reconciling, flags, corrections, scoring). Its accuracy numbers say nothing about
the real model, and the UI labels its runs as "offline stand-in".
"""
from __future__ import annotations

import json
from functools import lru_cache

from ..checklist import ROOT, Checklist
from ..models import Evidence, Finding, Observation, Photo, PhotoReading, Quality, TranscriptReading, Visit

LABELS_PATH = ROOT / "data" / "photo_labels.json"
LABEL_CONFIDENCE = 0.9


@lru_cache
def labels() -> dict[str, dict]:
    return json.loads(LABELS_PATH.read_text())


def label_key(original_name: str) -> str | None:
    """Labels are keyed by a short code that appears in the provided file names."""
    for key in labels():
        if f"_{key}" in original_name or original_name.startswith(key):
            return key
    return None


def for_checklist(lab: dict, name: str) -> dict:
    """Slots and observations are checklist-specific; description, quality and hazards are not."""
    return lab.get(name, {}) if name != "own" else lab


def _as_list(v) -> list[str]:
    return list(v) if isinstance(v, list) else [v]


class FakeProvider:
    name = "fake"

    def read_photo(self, photo: Photo, checklist: Checklist, visit: Visit) -> PhotoReading:
        key = label_key(photo.original_name)
        if key is None:
            return PhotoReading(photo_id=photo.id, description="No label for this photo (offline stand-in).")
        lab = labels()[key]
        view = for_checklist(lab, checklist.name)
        ev = Evidence(type="photo", photo_id=photo.id, note=lab["desc"])
        return PhotoReading(
            photo_id=photo.id,
            description=lab["desc"],
            slots=list(view.get("slots", [])),
            quality=Quality(usable=not lab.get("unusable", False), issues=list(lab.get("issues", []))),
            observations=[Observation(item_id=k, values=_as_list(v), confidence=LABEL_CONFIDENCE, evidence=ev)
                          for k, v in view.get("obs", {}).items()],
            findings=[Finding(code=c, confidence=LABEL_CONFIDENCE, detail=lab["desc"]) for c in lab.get("findings", [])],
        )

    def read_transcript(self, visit: Visit, checklist: Checklist) -> TranscriptReading:
        truth = visit.transcript_truth or {}
        statements = [
            Observation(item_id=s["item_id"], values=_as_list(s["values"]), confidence=s.get("confidence", 0.85),
                        evidence=Evidence(type="transcript", segment=s["segment"], quote=s["quote"]))
            for s in truth.get("statements", [])
        ]
        findings = [
            Finding(code=f["code"], confidence=f.get("confidence", 0.85), detail=f.get("detail", ""),
                    evidence=Evidence(type="transcript", segment=f["segment"], quote=f["quote"]))
            for f in truth.get("findings", [])
        ]
        return TranscriptReading(statements=statements, findings=findings)
