"""The checklist: a tree of Block > Segment > Item, as described in Reonic's CONTEXT.md.

Everything downstream is driven by this model, so the pipeline works for any checklist
built from the same blocks, not only data/checklist.json.
"""
from __future__ import annotations

import hashlib
import json
from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_PATH = ROOT / "data" / "checklist.json"

ItemType = Literal["Title", "Description", "Radio", "Checkbox", "Freetext", "Image", "Signature"]
ANSWERABLE = ("Radio", "Checkbox", "Freetext", "Image")
CHOICE = ("Radio", "Checkbox")


class Item(BaseModel):
    id: str
    type: ItemType
    label: str
    options: list[str] = Field(default_factory=list)
    required: bool = False
    hint: str | None = None
    # option -> finding code raised when a Radio item ends up with that option
    flags_when: dict[str, str] = Field(default_factory=dict)
    # filled by Python instead of a model, e.g. "photo_quality"
    computed: str | None = None
    from_context: bool = False
    # False: a photo cannot answer this, so photo calls are not asked. None: unknown, ask.
    photo: bool | None = None
    description: str | None = None  # the checklist author's own instructions for this field
    group: str | None = None  # Image slot: title of the Image item it belongs to
    # where this field lives in the source checklist (Reonic ids), used for export
    source_id: str | None = None
    source_part_id: str | None = None
    option_ids: dict[str, str] = Field(default_factory=dict)  # option text -> source part id
    condition: dict | None = None  # conditionalAction, parsed but not yet evaluated


class Segment(BaseModel):
    id: str
    title: str
    items: list[Item]


class Block(BaseModel):
    id: str
    title: str
    segments: list[Segment]


class Checklist(BaseModel):
    id: str
    title: str
    name: str = "own"  # registry name: "own" or "reonic"
    source_note: str | None = None
    blocks: list[Block]

    def items(self) -> list[Item]:
        return [i for b in self.blocks for s in b.segments for i in s.items]

    def item(self, item_id: str) -> Item | None:
        return next((i for i in self.items() if i.id == item_id), None)

    def of_type(self, *types: str) -> list[Item]:
        return [i for i in self.items() if i.type in types]

    def segment_title(self, item_id: str) -> str:
        for b in self.blocks:
            for s in b.segments:
                if any(i.id == item_id for i in s.items):
                    return s.title
        return ""

    def fingerprint(self) -> str:
        return hashlib.sha256(self.model_dump_json().encode()).hexdigest()[:12]


REONIC_PATH = ROOT / "reonic-challenge" / "provided" / "checklist.example.en.json"


def available() -> list[str]:
    return (["reonic"] if REONIC_PATH.exists() else []) + ["own"]


def default_name() -> str:
    """New visits use Reonic's example checklist when it is on this machine."""
    return available()[0]


@lru_cache
def load(name: str = "own") -> Checklist:
    if name == "reonic":
        from .reonic import from_reonic
        cl = from_reonic(json.loads(REONIC_PATH.read_text()))
    elif name == "own":
        cl = Checklist.model_validate(json.loads(DEFAULT_PATH.read_text()))
    else:
        raise ValueError(f"unknown checklist: {name}")
    ids = [i.id for i in cl.items()]
    dupes = {i for i in ids if ids.count(i) > 1}
    if dupes:
        raise ValueError(f"duplicate item ids in checklist: {sorted(dupes)}")
    for it in cl.items():
        if it.type in CHOICE and not it.options:
            raise ValueError(f"{it.id}: {it.type} item needs options")
        bad = set(it.flags_when) - set(it.options)
        if bad:
            raise ValueError(f"{it.id}: flags_when names unknown options {sorted(bad)}")
    return cl
