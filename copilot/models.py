"""Data that flows between the pipeline steps."""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

Status = Literal["filled", "missing", "conflict", "needs_human", "corrected", "skipped"]
Level = Literal["high", "medium", "low"]


class Photo(BaseModel):
    id: str  # neutral id (P01, P02, ...): the only name a model ever sees
    path: str  # absolute path on disk
    original_name: str  # never sent to a model
    added_later: bool = False
    requested_slot: str | None = None  # the Image item a homeowner was asked to send this photo for


class Segment(BaseModel):
    idx: int
    speaker: str
    start: str | None = None
    text: str


class Evidence(BaseModel):
    type: Literal["photo", "transcript", "human", "rule"]
    photo_id: str | None = None
    segment: int | None = None
    quote: str | None = None
    note: str | None = None
    verified: bool = True  # False when a transcript quote could not be found verbatim
    box_2d: list[int] | None = None  # [ymin, xmin, ymax, xmax] scaled 0..1000 on the photo


class Observation(BaseModel):
    """One source's answer to one checklist item."""
    item_id: str
    values: list[str]
    confidence: float = 0.5
    evidence: Evidence


class Finding(BaseModel):
    """A domain hazard a model noticed, from the fixed catalogue in flags.py."""
    code: str
    confidence: float = 0.5
    detail: str = ""
    evidence: Evidence | None = None
    box_2d: list[int] | None = None


class Quality(BaseModel):
    usable: bool = True
    issues: list[str] = Field(default_factory=list)
    box_2d: list[int] | None = None


class PhotoReading(BaseModel):
    photo_id: str
    description: str = ""
    slots: list[str] = Field(default_factory=list)
    quality: Quality = Field(default_factory=Quality)
    observations: list[Observation] = Field(default_factory=list)
    findings: list[Finding] = Field(default_factory=list)
    error: str | None = None
    # slots this photo was filed under because it was requested for them, although the model did not recognise it there
    unconfirmed_slots: list[str] = Field(default_factory=list)


class TranscriptReading(BaseModel):
    statements: list[Observation] = Field(default_factory=list)
    findings: list[Finding] = Field(default_factory=list)
    error: str | None = None


class Candidate(BaseModel):
    source: Literal["photo", "transcript"]
    values: list[str]
    confidence: float


class ItemAnswer(BaseModel):
    item_id: str
    type: str
    value: Any = None  # Radio: str | None, Checkbox: list[str], Freetext: str | None, Image: list[photo ids]
    status: Status = "missing"
    confidence: float | None = None
    evidence: list[Evidence] = Field(default_factory=list)
    candidates: list[Candidate] = Field(default_factory=list)
    note: str | None = None
    # photos read for this item that show a different part of the house, so they were left out of it
    elsewhere: list[str] = Field(default_factory=list)
    locked: bool = False  # a human set this; re-runs must not overwrite it
    # what the copilot had answered before a person changed it (kept for scoring)
    machine_value: Any = None
    machine_status: Status | None = None


class Flag(BaseModel):
    code: str
    level: Level
    text: str
    advice: str | None = None
    impact: str | None = None
    item_id: str | None = None
    evidence: list[Evidence] = Field(default_factory=list)


class Step(BaseModel):
    name: str
    ms: int
    detail: str = ""


class VisitResult(BaseModel):
    visit_id: str
    provider: str
    checklist_id: str
    created_at: str
    items: dict[str, ItemAnswer]
    flags: list[Flag]
    photos: list[PhotoReading]
    transcript: TranscriptReading
    transcript_segments: int = 0  # how many segments were read; more now means re-read
    checklist_fingerprint: str = ""  # a result made for another checklist version is discarded
    trace: list[Step] = Field(default_factory=list)


class Visit(BaseModel):
    id: str
    title: str
    description: str = ""
    kind: Literal["test", "upload"] = "test"
    checklist: str = "own"  # which checklist this visit fills: "own" or "reonic"
    source_id: str | None = None  # a working copy remembers the test visit it was made from
    audio_path: str | None = None  # optional original site-visit audio recording
    photos: list[Photo] = Field(default_factory=list)
    transcript: list[Segment] = Field(default_factory=list)
    # test visits only
    traps: list[dict] = Field(default_factory=list)
    expected: dict | None = None
    transcript_truth: dict | None = None
