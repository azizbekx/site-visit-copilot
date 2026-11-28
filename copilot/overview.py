"""What the board and the house diagram show: which part of the home each checklist item belongs to,
how each part is doing, and which board column a visit sits in.

Nothing here calls a model, and nothing here is stored in the checklist itself (its fingerprint
decides whether a saved run is still valid, so display-only data stays out of it).
"""
from __future__ import annotations

import re

from .checklist import Checklist
from .flags import FINDINGS
from .models import VisitResult

ZONES: list[tuple[str, str]] = [
    ("roof", "Roof"),
    ("facade", "Building & access"),
    ("electrical", "Meter cabinet"),
    ("heating", "Heating room"),
    ("outdoor", "Outdoor unit"),
    ("documents", "Customer & paperwork"),
]
ZONE_IDS = [z for z, _ in ZONES]

# first match wins; matched against "<label> <item id with spaces>" in lower case
_ITEM_RULES: list[tuple[str, tuple[str, ...]]] = [
    ("documents", ("signature", "power of attorney", "date of birth", "photo quality", "owner")),
    ("roof", ("solar thermal", "roof", "tile")),
    ("outdoor", ("outdoor", "outside", "wall opening", "neighbour", "neighbor", "heat pump location", "hp location")),
    ("heating", ("heating", "nameplate", "hot water", "indoor", "inside", "passage", "boiler")),
    ("electrical", ("meter", "fuse", "connection box", "wallbox", "control box")),
    ("roof", ("existing pv", "existing system", "solar already", "shading")),
    ("facade", ("scaffold", "building exterior", "listed", "heritage", "about the building")),
]
# when the item itself says nothing, the section it sits in decides
_SEGMENT_RULES: list[tuple[str, tuple[str, ...]]] = [
    ("heating", ("indoor",)),
    ("outdoor", ("outdoor",)),
    ("roof", ("roof",)),
    ("electrical", ("meter cabinet",)),
    ("facade", ("scaffold", "building")),
]

HAZARD_ZONE: dict[str, str] = {
    "asbestos_suspect": "roof",
    "existing_pv": "roof",
    "existing_solar_thermal": "roof",
    "roof_damage": "roof",
    "shading": "roof",
    "old_meter_cabinet": "electrical",
    "main_fuse_not_visible": "electrical",
    "existing_wallbox": "electrical",
    "no_hot_water_tank": "heating",
    "hp_close_to_neighbours": "outdoor",
    "difficult_access": "facade",
    "listed_building": "facade",
}
_NOT_HAZARDS = ("conflict:", "missing_photo:", "missing_info:", "needs_human:", "poor_photo:", "read_failed:")


def _match(text: str, rules: list[tuple[str, tuple[str, ...]]]) -> str | None:
    return next((zone for zone, words in rules if any(w in text for w in words)), None)


def item_zones(checklist: Checklist) -> dict[str, str]:
    """Every answerable item gets exactly one zone; what fits nowhere on a house is paperwork."""
    out: dict[str, str] = {}
    for block in checklist.blocks:
        for seg in block.segments:
            fallback = _match(seg.title.lower(), _SEGMENT_RULES) or "documents"
            for item in seg.items:
                if item.type in ("Title", "Description"):
                    continue
                text = f"{item.label} {item.id.replace('_', ' ')}".lower()
                out[item.id] = _match(text, _ITEM_RULES) or fallback
    return out


def zone_report(checklist: Checklist, result: VisitResult | None) -> list[dict]:
    """Per zone: counts by state, the worst state, the hazards found there, and its items in checklist order."""
    zones = item_zones(checklist)
    report = {z: {"id": z, "label": label, "state": "empty", "ok": 0, "conflict": 0, "review": 0, "missing": 0,
                  "hazards": [], "items": []} for z, label in ZONES}
    for item_id, zone in zones.items():
        report[zone]["items"].append(item_id)
    if result is None:
        return list(report.values())
    for item in checklist.items():
        ans = result.items.get(item.id)
        if not ans or item.id not in zones or ans.status == "skipped":
            continue
        z = report[zones[item.id]]
        if ans.status in ("filled", "corrected"):
            z["ok"] += 1
        elif ans.status == "conflict":
            z["conflict"] += 1
        elif ans.status == "needs_human":
            z["review"] += 1
        elif ans.status == "missing" and item.required:
            z["missing"] += 1  # an empty optional field is not a gap
    for flag in result.flags:
        if flag.code.startswith(_NOT_HAZARDS) or flag.code not in FINDINGS:
            continue
        zone = HAZARD_ZONE.get(flag.code) or zones.get(flag.item_id or "", "documents")
        report[zone]["hazards"].append({"code": flag.code, "level": flag.level, "text": flag.text})
    for z in report.values():
        z["state"] = ("conflict" if z["conflict"] else "review" if z["review"] else "missing" if z["missing"]
                      else "ok" if z["ok"] else "empty")
    return list(report.values())


def progress(report: list[dict]) -> dict:
    verified = sum(z["ok"] for z in report)
    return {"verified": verified, "tracked": verified + sum(z["conflict"] + z["review"] + z["missing"] for z in report)}


def unread(result: VisitResult | None) -> bool:
    """A photo or the conversation that could not be read counts for nothing until it is read again."""
    return bool(result) and any(f.code.startswith("read_failed:") for f in result.flags)


def stage(report: list[dict], has_result: bool, open_requests: int = 0, done: bool = False, unread: bool = False) -> str:
    """The board column. Each one names what a person does next:
    new -> analyse; decide -> settle conflicts and checks; gaps -> get what is missing;
    waiting -> the homeowner has been asked; ready -> hand to the planner; done -> a person closed it.
    Hazards do not hold a visit back: they are facts for the planner, shown on the card."""
    if not has_result:
        return "new"
    if unread or any(z["conflict"] or z["review"] for z in report):
        return "decide"
    if any(z["missing"] for z in report):
        return "waiting" if open_requests else "gaps"
    return "done" if done else "ready"  # 'done' only holds while the checklist is still complete


def issues(report: list[dict], has_result: bool, unread: bool = False) -> list[dict]:
    """Short lines for a board card, most important first."""
    if not has_result:
        return [{"tone": "muted", "text": "Not analysed yet"}]
    out = [{"tone": "conflict", "text": "A photo or the conversation could not be read: run again"}] if unread else []
    hazards = [h for z in report for h in z["hazards"]]
    for h in hazards:
        if h["level"] == "high":
            out.append({"tone": "hazard", "text": h["text"]})
    n = sum(z["conflict"] for z in report)
    if n:
        out.append({"tone": "conflict", "text": f"{n} answer{'s' if n > 1 else ''} where sources disagree"})
    n = sum(z["review"] for z in report)
    if n:
        out.append({"tone": "review", "text": f"{n} item{'s' if n > 1 else ''} to check"})
    n = sum(z["missing"] for z in report)
    if n:
        out.append({"tone": "missing", "text": f"{n} required item{'s' if n > 1 else ''} missing"})
    others = sum(1 for h in hazards if h["level"] != "high")
    if others:
        out.append({"tone": "note", "text": f"{others} thing{'s' if others > 1 else ''} for the planner to know"})
    return out or [{"tone": "ok", "text": "Everything required is verified"}]


def customer_name(title: str) -> tuple[str, str]:
    """('Becker', 'gas boiler out, PV and heat pump in') from our 'Name: what happened' titles.
    A title without that shape is returned whole, with no second part."""
    t = re.sub(r"\s*\(working copy\)\s*$", "", title).strip()
    head, sep, rest = t.partition(":")
    if not sep:
        return t, ""
    if head.strip().lower() in ("held-out", "held out"):
        name, _, rest = rest.strip().partition(",")
        return name.strip(), rest.strip()
    return head.strip(), rest.strip()
