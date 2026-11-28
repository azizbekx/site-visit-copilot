"""Adapter: Reonic's checklist format (checklist.types.ts) -> our internal model.

- Every item gets a short readable alias as its id. Models are shown aliases, never UUIDs:
  one garbled character in a UUID would silently lose an answer.
- Every Image part becomes its own slot, because every upload slot is a task of its own.
- Reonic's ids are kept on each field, so results can be exported keyed by them.
- data/reonic_overlay.json adds what the checklist itself does not say: recognition hints,
  which questions a photo can answer, and which answers raise a planner flag.
"""
from __future__ import annotations

import json
import re

from .checklist import ROOT, Block, Checklist, Item, Segment

OVERLAY_PATH = ROOT / "data" / "reonic_overlay.json"
FILLABLE = {"Radio", "Checkbox", "Freetext", "Image", "Signature"}


def _slug(text: str, limit: int = 40) -> str:
    slug = re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")
    if len(slug) > limit:
        slug = slug[:limit].rsplit("_", 1)[0]
    return slug or "item"


def _plain(text: str | None) -> str | None:
    """Descriptions are Markdown with the odd <mark> tag."""
    if not text:
        return None
    text = re.sub(r"<[^>]+>", "", text)
    text = re.sub(r"[*_`#]+", "", text)
    return re.sub(r"\s+", " ", text).strip() or None


def _join(*parts: str | None) -> str | None:
    return " ".join(p.rstrip(".") + "." for p in parts if p) or None


NON_VISUAL_KEYWORDS = (
    "date of birth", "birthday", "email", "phone", "telephone", "iban", "bank", "contract",
    "offer", "competing", "when should", "timeline", "ownership", "owner", "listed", "heritage",
    "wishes", "smart energy", "tariff", "subsidy", "grant", "funding", "desired", "budget",
    "registration", "14a", "enwg", "grid fee", "apply for", "signature", "customer",
)
VISUAL_KEYWORDS = (
    "roof", "tile", "meter", "cabinet", "fuse", "scaffold", "boiler", "heating", "hot water",
    "tank", "cylinder", "solar", "pv", "panel", "wallbox", "charger", "heat pump", "outdoor",
    "indoor", "distance", "neighbour", "neighbor", "facade", "building", "property type",
    "chimney", "skylight", "dormer", "shading", "tree", "access", "passage", "pipe", "asbestos",
    "cable", "connection box", "damage", "pitch", "slope", "wall", "basement", "cellar",
)


def _infer_photo_eligible(title: str, segment: str, options: list[str]) -> bool:
    """Zero-shot heuristic for arbitrary uploaded Reonic checklists that have no UUID overlay entry."""
    text = f"{title} {segment} {' '.join(options)}".lower()
    if any(k in text for k in NON_VISUAL_KEYWORDS):
        return False
    if any(k in text for k in VISUAL_KEYWORDS):
        return True
    return False


def from_reonic(raw: dict, name: str = "reonic") -> Checklist:
    overlay = json.loads(OVERLAY_PATH.read_text()) if OVERLAY_PATH.exists() else {}
    known_ids = set(overlay.keys())
    is_custom = name != "reonic"
    used: set[str] = set()

    def alias(title: str, segment: str, wanted: str | None = None) -> str:
        base = wanted or _slug(title)
        candidates = [base, f"{base}__{_slug(segment, 20)}"] + [f"{base}_{n}" for n in range(2, 50)]
        chosen = next(c for c in candidates if c not in used)
        used.add(chosen)
        return chosen

    blocks: list[Block] = []
    for b_idx, b in enumerate(raw["blocks"], 1):
        segments: list[Segment] = []
        for s_idx, seg in enumerate(b["segments"], 1):
            items: list[Item] = []
            for it in seg["items"]:
                kind, title = it["type"], it.get("title", "")
                extra = overlay.get(it["id"], {})
                common = {"source_id": it["id"], "condition": it.get("conditionalAction")}
                if kind not in FILLABLE:
                    # Title, Description and the project views (PlannedLayout, Datasheets, ...) are display-only
                    shown = "Description" if kind == "Description" else "Title"
                    label = title if kind != "Description" else (_join(title, _plain(it.get("description"))) or title)
                    items.append(Item(id=alias("t_" + (title or kind), seg["name"]), type=shown, label=label, **common))
                elif kind == "Image":
                    for part in it["parts"]:
                        px = overlay.get(part["id"], {})
                        items.append(Item(
                            id=alias(part["title"], seg["name"], px.get("alias")), type="Image", label=part["title"], group=title,
                            required=part.get("required", False), source_part_id=part["id"],
                            description=_join(_plain(it.get("description")), _plain(part.get("description"))),
                            hint=px.get("hint"), **common,
                        ))
                else:
                    parts = it.get("parts", [])
                    options = [p["text"] for p in parts]
                    required = it.get("required", False) if kind != "Checkbox" else any(p.get("required") for p in parts)
                    if it["id"] in known_ids:
                        photo_eligible = extra.get("photo", False)
                    elif is_custom:
                        photo_eligible = _infer_photo_eligible(title, seg["name"], options)
                    else:
                        photo_eligible = False
                    items.append(Item(
                        id=alias(title, seg["name"], extra.get("alias")), type=kind, label=title,
                        options=options, option_ids={p["text"]: p["id"] for p in parts},
                        required=required, description=_plain(it.get("description")),
                        hint=extra.get("hint"), flags_when=extra.get("flags_when", {}),
                        computed=extra.get("computed"), photo=photo_eligible, **common,
                    ))
            segments.append(Segment(
                id=f"b{b_idx}s{s_idx}", title=seg["name"], items=items,
                color=seg.get("textColor"), bg_color=seg.get("backgroundColor"),
                condition=seg.get("conditionalAction"),
            ))
        blocks.append(Block(
            id=f"b{b_idx}", title=b["name"], segments=segments,
            color=b.get("textColor"), bg_color=b.get("backgroundColor"),
            condition=b.get("conditionalAction"),
        ))

    return Checklist(
        id=f"{name}_{raw.get('type', 'checklist')}", name=name,
        title=raw.get("name") or "Reonic example checklist",
        source_note="Loaded from Reonic's checklist format; hints and flag rules come from data/reonic_overlay.json."
        if not is_custom else "Loaded zero-shot from an uploaded Reonic checklist JSON.",
        blocks=blocks,
    )


def export(checklist: Checklist, items: dict) -> dict:
    """Result keyed by Reonic's own item and part ids, ready to write back."""
    out: dict[str, dict] = {}
    for item in checklist.items():
        ans = items.get(item.id)
        if not ans or not item.source_id or item.type in ("Title", "Description"):
            continue
        entry = out.setdefault(item.source_id, {"type": item.type, "title": item.group or item.label})
        evidence = [e.model_dump(exclude_none=True) for e in ans.evidence]
        if item.type == "Image":
            entry.setdefault("parts", {})[item.source_part_id] = {
                "title": item.label, "attachments": ans.value or [], "status": ans.status, "evidence": evidence}
            continue
        values = ans.value if isinstance(ans.value, list) else ([ans.value] if ans.value else [])
        if item.type == "Radio":
            entry["selectedPartId"] = item.option_ids.get(values[0]) if values else None
        elif item.type == "Checkbox":
            entry["checkedPartIds"] = [item.option_ids[v] for v in values if v in item.option_ids]
        elif item.type == "Freetext":
            entry["text"] = ans.value
        entry.update(status=ans.status, confidence=ans.confidence, evidence=evidence, note=ans.note)
    return out
