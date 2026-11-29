"""What the board and the house diagram show: which part of the home each checklist item belongs to,
how each part is doing, and which board column a visit sits in.

Nothing here calls a model, and nothing here is stored in the checklist itself (its fingerprint
decides whether a saved run is still valid, so display-only data stays out of it).
"""
from __future__ import annotations

import re

from .checklist import Checklist
from .flags import FINDINGS
from .models import Flag, VisitResult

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


def _hazard_zone(flag: Flag, zones: dict[str, str], result: VisitResult) -> str:
    """Where a hazard is drawn. When every photo behind it was set aside in that zone as showing a
    different part of the house (a narrow side passage next to a clear scaffolding path), it moves
    to the zone where those photos do count, e.g. the heat pump spot."""
    zone = HAZARD_ZONE.get(flag.code) or zones.get(flag.item_id or "", "documents")
    photos = {e.photo_id for e in flag.evidence if e.photo_id}
    set_aside = {p for i, a in result.items.items() if zones.get(i) == zone for p in a.elsewhere}
    if not photos or not photos <= set_aside:
        return zone
    for item_id, ans in result.items.items():
        other = zones.get(item_id)
        if other and other != zone and ans.type != "Image" and photos & {e.photo_id for e in ans.evidence}:
            return other
    return zone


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
        zone = _hazard_zone(flag, zones, result)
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


_EXTERIOR_SLOTS = (
    "roof", "exterior", "building", "scaffold", "solar", "hp_location", "hp_outdoor", "wall_opening", "wall_penetration"
)
_HEATING_SLOTS = ("heating", "hp_indoor", "indoor")
_METER_SLOTS = ("meter", "connection_box", "service_connection")


def _active_values(result: VisitResult, item_ids: tuple[str, ...]) -> tuple[list[str], str | None]:
    """Return (lowercased values, status) for the first non-missing item in `item_ids`."""
    for item_id in item_ids:
        ans = result.items.get(item_id)
        if not ans or ans.status not in ("filled", "corrected", "conflict", "needs_human") or ans.value is None:
            continue
        vals = ans.value if isinstance(ans.value, list) else [ans.value]
        cleaned = [str(v).strip() for v in vals if isinstance(v, str) and str(v).strip()]
        if cleaned:
            return cleaned, ans.status
    return [], None


def _is_confirmed_no(vals: list[str], status: str | None) -> bool:
    return status in ("filled", "corrected") and bool(vals) and all(v.lower() in ("no", "none") for v in vals)


def _is_yes(vals: list[str]) -> bool:
    return any(v.lower() == "yes" for v in vals)


def _item_provenance(result: VisitResult, item_ids: tuple[str, ...]) -> tuple[str | None, str | None]:
    """Return (source, note) for the first present item in `item_ids`:
    source is 'conflict' | 'photo' | 'transcript' | None."""
    for item_id in item_ids:
        ans = result.items.get(item_id)
        if not ans or ans.status not in ("filled", "corrected", "conflict", "needs_human"):
            continue
        if ans.status == "conflict":
            return "conflict", ans.note
        has_photo = any(e.type == "photo" for e in ans.evidence)
        has_human = any(e.type == "human" for e in ans.evidence)
        has_tr = any(e.type == "transcript" for e in ans.evidence)
        if has_photo or has_human:
            return "photo", ans.note
        if has_tr:
            return "transcript", ans.note
    return None, None


def _finding_provenance(result: VisitResult, code: str) -> str | None:
    """Was this hazard code seen in a usable photo, or only mentioned in the transcript?"""
    in_photo = any(
        f.code == code and f.confidence >= 0.5
        for r in result.photos if not r.error and r.quality.usable
        for f in r.findings
    )
    if in_photo:
        return "photo"
    in_tr = any(f.code == code and f.confidence >= 0.5 for f in result.transcript.findings)
    return "transcript" if in_tr else None


def house_profile(checklist: Checklist, result: VisitResult | None) -> dict:
    """Derive a parametric schematic profile of the home purely from reconciled checklist items,
    hazards, and usable photo descriptions, tracking whether each feature comes from a photo,
    from the transcript only, or is in conflict between sources."""
    default = {
        "derived": False,
        "roof_type": "gable",
        "roof_pitch": 35,
        "roof_material": "tiles",
        "roof_features": [],
        "solar_array": None,
        "roof_far_side": [],
        "solar_thermal_count": 2,
        "building_style": "standard",
        "stories": 2,
        "facade_features": [],
        "heating_type": "gas_wall",
        "has_hot_water_tank": True,
        "meter_style": "modern",
        "close_neighbour": False,
        "neighbour_distance": None,
        "feature_sources": {},
        "feature_notes": {},
        "trait_items": [],
        "traits": [],
    }
    if result is None:
        return default

    flags = {f.code for f in result.flags}
    feature_sources: dict[str, str] = {}
    feature_notes: dict[str, str] = {}

    def record(key: str, src: str, note: str | None = None) -> None:
        feature_sources[key] = src
        if note:
            feature_notes[key] = note

    # Bucket usable photo descriptions by subject so basement pipes/chimneys don't leak onto the roof
    ext_parts: list[str] = []
    heat_parts: list[str] = []
    meter_parts: list[str] = []
    for r in result.photos:
        if r.error or not r.quality.usable or not r.description:
            continue
        desc = r.description.lower()
        slots_str = " ".join(r.slots).lower()
        if any(k in slots_str for k in _EXTERIOR_SLOTS):
            ext_parts.append(desc)
        if any(k in slots_str for k in _HEATING_SLOTS):
            heat_parts.append(desc)
        if any(k in slots_str for k in _METER_SLOTS):
            meter_parts.append(desc)
        if not r.slots:
            ext_parts.append(desc)
    ext_text = " | ".join(ext_parts)
    heat_text = " | ".join(heat_parts)
    meter_text = " | ".join(meter_parts)

    bldg_vals, _ = _active_values(result, ("more_information_about_the_building",))
    bldg_text = " ".join(v.lower() for v in bldg_vals)
    pitch_vals, _ = _active_values(result, ("roof_pitch",))
    pitch_text = " ".join(v.lower() for v in pitch_vals)
    pitch_src, pitch_note = _item_provenance(result, ("roof_pitch",))

    # 1. Roof geometry & material
    pitch_nums = [int(m) for m in re.findall(r"\b(\d{1,2})\s*(?:°|deg|degrees?)\b", pitch_text)]
    # statements are kept in spoken order, so a later figure corrects an earlier guess: the last one wins
    explicit_pitch = max(18, min(48, pitch_nums[-1])) if pitch_nums else None
    is_flat = ("flat roof" in ext_text or "flat gravel" in ext_text or "flat roof" in bldg_text) and not explicit_pitch
    roof_type = "flat" if is_flat else "gable"
    roof_pitch = 0 if is_flat else (explicit_pitch if explicit_pitch is not None else 35)
    if explicit_pitch is not None:
        record("roof_pitch", pitch_src or "transcript", pitch_note)
    elif is_flat:
        record("roof_type", "photo" if ("flat roof" in ext_text or "flat gravel" in ext_text) else "transcript")

    tile_vals, _ = _active_values(result, ("roof_tile_type", "tile_type"))
    tile_src, tile_note = _item_provenance(result, ("roof_tile_type", "tile_type"))
    tile_text = " ".join(v.lower() for v in tile_vals)
    if "asbestos_suspect" in flags or "corrugated" in ext_text:
        roof_material = "corrugated"
        record("roof_material", "photo" if ("corrugated" in ext_text or _finding_provenance(result, "asbestos_suspect") == "photo") else "transcript")
    elif roof_type == "flat":
        roof_material = "flat_gravel"
        record("roof_material", "photo" if "flat gravel" in ext_text else "transcript")
    elif "beaver" in tile_text or "beaver tail" in ext_text:
        roof_material = "beaver_tail"
        record("roof_material", tile_src or "photo", tile_note)
    else:
        roof_material = "tiles"
        if tile_src == "conflict":
            record("roof_material", "conflict", tile_note)

    # 2. Roof features (reconciled answers + flags + exterior photo descriptions)
    roof_features: list[str] = []
    pv_vals, pv_st = _active_values(result, ("existing_pv_system",))
    st_vals, st_st = _active_values(result, ("solar_thermal_system",))
    solar_vals, solar_st = _active_values(result, ("solar_on_roof",))
    solar_low = " ".join(v.lower() for v in solar_vals)
    pv_item_src, pv_item_note = _item_provenance(result, ("existing_pv_system", "solar_on_roof"))
    st_item_src, st_item_note = _item_provenance(result, ("solar_thermal_system", "solar_on_roof"))

    has_pv = "existing_pv" in flags or _is_yes(pv_vals) or "pv" in solar_low
    if _is_confirmed_no(pv_vals, pv_st) and "existing_pv" not in flags:
        has_pv = False
    pv_in_photo = _finding_provenance(result, "existing_pv") == "photo" or pv_item_src == "photo"
    pv_quotes = [
        (e.quote or "").lower()
        for item_id in ("existing_pv_system", "solar_on_roof")
        for e in (result.items[item_id].evidence if item_id in result.items else [])
        if e.type == "transcript" and e.quote
    ] + [
        f"{f.detail} {f.evidence.quote or ''}".lower()
        for f in result.transcript.findings
        if f.code == "existing_pv"
    ]
    balcony_only_pv = (
        has_pv
        and not pv_in_photo
        and bool(pv_quotes)
        and all(any(w in q for w in ("balcony", "balkon", "plug-in", "plug in")) for q in pv_quotes)
        and not any("roof" in q for q in pv_quotes)
    )
    if balcony_only_pv:
        has_pv = False
        record("balcony_pv", "transcript", "Plug-in balcony module mentioned in conversation; not on the roof.")
    if has_pv:
        roof_features.append("pv")
        if solar_st == "conflict" or pv_st == "conflict":
            record("pv", "conflict", pv_item_note)
        elif pv_in_photo:
            record("pv", "photo")
        else:
            record("pv", "transcript", "Mentioned in conversation; not shown in uploaded photos.")

    has_st = "existing_solar_thermal" in flags or _is_yes(st_vals) or "thermal" in solar_low
    if _is_confirmed_no(st_vals, st_st) and "existing_solar_thermal" not in flags:
        has_st = False
    if _is_confirmed_no(solar_vals, solar_st) and "existing_solar_thermal" not in flags:
        has_st = False
    if has_st:
        roof_features.append("solar_thermal")
        if solar_st == "conflict" or st_st == "conflict":
            record("solar_thermal", "conflict", st_item_note)
        elif _finding_provenance(result, "existing_solar_thermal") == "photo" or st_item_src == "photo" or "solar thermal" in ext_text:
            record("solar_thermal", "photo")
        else:
            record("solar_thermal", "transcript", "Mentioned in conversation; not shown in uploaded photos.")

    # Extract collector count when photo description states it (default 2, standard residential DHW array)
    word_nums = {"one": 1, "two": 2, "three": 3, "four": 4, "five": 4, "six": 4}
    st_count = 2
    m_st = re.search(r"\b(one|two|three|four|five|six|[1-6])\s+(?:large\s+|flat\s+|glazed\s+)?solar\s+thermal", ext_text)
    if m_st:
        tok = m_st.group(1)
        st_count = word_nums.get(tok, min(4, int(tok)) if tok.isdigit() else 2)

    obs_vals, obs_st = _active_values(result, ("roof_obstacles",))
    obs_low = " ".join(v.lower() for v in obs_vals)
    obs_none = _is_confirmed_no(obs_vals, obs_st)
    obs_photo_vals = {
        v.lower()
        for r in result.photos if not r.error and r.quality.usable
        for o in r.observations if o.item_id == "roof_obstacles"
        for v in o.values
    }

    if not obs_none and ("chimney" in obs_low or "chimney" in ext_text):
        roof_features.append("chimney")
        record("chimney", "photo" if ("chimney" in ext_text or "chimney" in obs_photo_vals) else "transcript")
    if not obs_none and ("skylight" in obs_low or "skylight" in ext_text or "roof window" in ext_text):
        roof_features.append("skylights")
        record("skylights", "photo" if ("skylight" in ext_text or "roof window" in ext_text or "skylight" in obs_photo_vals) else "transcript")
    if not obs_none and ("dormer" in obs_low or "dormer" in ext_text or "dormer" in pitch_text):
        roof_features.append("dormer")
        in_photo = "dormer" in ext_text or "dormer" in obs_photo_vals
        record("dormer", "photo" if in_photo else "transcript",
               None if in_photo else "Mentioned in conversation; not shown in uploaded photos.")
    if not obs_none and ("satellite" in obs_low or "satellite dish" in ext_text):
        roof_features.append("satellite_dish")
        record("satellite_dish", "photo" if ("satellite dish" in ext_text or "satellite dish" in obs_photo_vals) else "transcript")
    if "roof_damage" in flags:
        roof_features.append("damage")
        record("damage", _finding_provenance(result, "roof_damage") or "photo")

    # One disputed array is still one array. When the single "solar on the roof" answer is in conflict
    # (the photo says one kind, the conversation the other), the schematic draws the kind a photo shows.
    solar_array: str | None = None
    if has_pv and has_st and solar_st == "conflict":
        pv_seen = _finding_provenance(result, "existing_pv") == "photo"
        st_seen = _finding_provenance(result, "existing_solar_thermal") == "photo"
        if pv_seen != st_seen:
            solar_array = "pv" if pv_seen else "solar_thermal"
    elif has_pv and has_st and solar_st in ("filled", "corrected"):
        # once the answer is settled it names the kind; the overruled hazard flag must not bring a second array back
        named_pv, named_st = "pv" in solar_low, "thermal" in solar_low
        if named_pv != named_st:
            solar_array = "pv" if named_pv else "solar_thermal"

    # Which roof side is each feature on? A photo shows one side, so windows seen only in another
    # photo—or only in conversation, absent from the photographed solar slope—belong on the far slope
    # and must not be drawn next to the panels.
    seen_in: dict[str, set[str]] = {"solar": set(), "dormer": set(), "skylights": set()}
    for r in result.photos:
        if r.error or not r.quality.usable:
            continue
        slots_str = " ".join(r.slots).lower()
        exterior = not r.slots or any(k in slots_str for k in _EXTERIOR_SLOTS)
        desc = (r.description or "").lower() if exterior else ""
        obstacles = [v.lower() for o in r.observations if o.item_id == "roof_obstacles" for v in o.values]
        codes = {f.code for f in r.findings if f.confidence >= 0.5}
        solar_obs = any(
            v.strip().lower() not in ("", "no", "none")
            for o in r.observations if o.item_id in ("solar_on_roof", "existing_pv_system", "solar_thermal_system")
            for v in o.values
        )
        if codes & {"existing_pv", "existing_solar_thermal"} or solar_obs or re.search(r"\bsolar\b|\bpv\b|photovoltaic", desc):
            seen_in["solar"].add(r.photo_id)
        if "dormer" in desc or any("dormer" in v for v in obstacles):
            seen_in["dormer"].add(r.photo_id)
        if "skylight" in desc or "roof window" in desc or any("skylight" in v for v in obstacles):
            seen_in["skylights"].add(r.photo_id)
    roof_far_side = [
        f for f in ("dormer", "skylights")
        if f in roof_features and seen_in["solar"] and not (seen_in[f] & seen_in["solar"])
    ]

    # 3. Building style & stories
    listed_vals, listed_st = _active_values(result, ("listed_building", "is_the_building_listed_heritage"))
    listed_src, listed_note = _item_provenance(result, ("listed_building", "is_the_building_listed_heritage"))
    if ("listed_building" in flags or _is_yes(listed_vals) or "half-timbered" in ext_text) and not _is_confirmed_no(listed_vals, listed_st):
        building_style = "half_timbered"
        in_photo = "half-timbered" in ext_text or _finding_provenance(result, "listed_building") == "photo"
        record("building_style", "conflict" if listed_src == "conflict" else ("photo" if in_photo else "transcript"), listed_note)
    elif any(w in bldg_text or w in ext_text for w in ("mid-terrace", "terraced", "row house", "reihenhaus")):
        building_style = "terraced"
        record("building_style", "photo" if "terrace" in ext_text else "transcript")
    else:
        building_style = "standard"

    all_stories_text = f"{bldg_text} {ext_text}"
    if "bungalow" in all_stories_text or (
        ("single-story" in ext_text or "one-story" in ext_text)
        and not any(w in all_stories_text for w in ("two-story", "2-story", "three-story", "3-story"))
    ):
        stories = 1
    else:
        stories = 2

    # 4. Facade & surroundings
    facade_features: list[str] = []
    wb_vals, wb_st = _active_values(result, ("existing_wallbox",))
    wb_src, wb_note = _item_provenance(result, ("existing_wallbox",))
    if ("existing_wallbox" in flags or _is_yes(wb_vals)) and not _is_confirmed_no(wb_vals, wb_st):
        facade_features.append("wallbox")
        in_photo = _finding_provenance(result, "existing_wallbox") == "photo" or wb_src == "photo"
        record("wallbox", "conflict" if wb_src == "conflict" else ("photo" if in_photo else "transcript"), wb_note)
    if "conservatory" in ext_text or "conservatory" in bldg_text:
        facade_features.append("conservatory")
        record("conservatory", "photo" if "conservatory" in ext_text else "transcript")
    if "shading" in flags or "tree" in obs_low or "large tree" in ext_text:
        facade_features.append("shading_tree")
        in_photo = _finding_provenance(result, "shading") == "photo" or "large tree" in ext_text or "shading by trees" in obs_photo_vals
        record("shading_tree", "photo" if in_photo else "transcript")

    # 5. Heating room
    heat_vals, _ = _active_values(result, ("current_heating",))
    heat_src, heat_note = _item_provenance(result, ("current_heating",))
    heat_low = " ".join(v.lower() for v in heat_vals)
    if "oil" in heat_low or "oil boiler" in heat_text:
        heating_type = "oil"
    elif re.search(r"floor[- ]standing(?:\s+\w+){0,3}\s+boiler", heat_text):
        heating_type = "floor_boiler"
    else:
        heating_type = "gas_wall"
    if heat_src == "conflict":
        record("heating_type", "conflict", heat_note)
    elif heat_text:
        record("heating_type", "photo")
    elif heat_src:
        record("heating_type", heat_src, heat_note)

    hw_vals, hw_st = _active_values(result, ("hot_water_supply",))
    hw_src, hw_note = _item_provenance(result, ("hot_water_supply",))
    hw_low = " ".join(v.lower() for v in hw_vals)
    if "no_hot_water_tank" in flags:
        has_hot_water_tank = False
    elif hw_st in ("filled", "corrected") and "instantaneous" in hw_low and "tank" not in hw_low:
        has_hot_water_tank = False
    else:
        has_hot_water_tank = True
    if hw_src == "conflict":
        record("hot_water_tank", "conflict", hw_note)
    elif not has_hot_water_tank:
        record("hot_water_tank", _finding_provenance(result, "no_hot_water_tank") or hw_src or "photo", hw_note)

    # 6. Meter cabinet
    meter_type_vals, meter_type_st = _active_values(result, ("meter_type",))
    meter_rep_vals, meter_rep_st = _active_values(result, ("meter_cabinet_replacement",))
    meter_rep_src, meter_rep_note = _item_provenance(result, ("meter_cabinet_replacement", "meter_type"))
    meter_type_low = " ".join(v.lower() for v in meter_type_vals)
    if "old_meter_cabinet" in flags or "ferraris" in meter_type_low or "analogue" in meter_type_low:
        meter_style = "old"
    elif meter_rep_st in ("filled", "corrected") and _is_yes(meter_rep_vals):
        meter_style = "old"
    elif meter_type_st in ("filled", "corrected") and "digital" in meter_type_low and "screw-in" not in meter_text:
        meter_style = "modern"
    elif "wooden board" in meter_text or "screw-in" in meter_text or "ferraris" in meter_text:
        meter_style = "old"
    else:
        meter_style = "modern"
    if meter_rep_st == "conflict" or meter_type_st == "conflict":
        record("meter_style", "conflict", meter_rep_note)
    elif meter_style == "old":
        in_photo = _finding_provenance(result, "old_meter_cabinet") == "photo" or "ferraris" in meter_text or "screw-in" in meter_text or meter_rep_src == "photo"
        record("meter_style", "photo" if in_photo else "transcript")

    # 7. Outdoor unit clearance
    dist_vals, dist_st = _active_values(result, ("hp_distance_neighbours",))
    dist_src, dist_note = _item_provenance(result, ("hp_distance_neighbours",))
    dist_low = " ".join(v.lower() for v in dist_vals)
    close_neighbour = "hp_close_to_neighbours" in flags or dist_low.startswith("<")
    if dist_st in ("filled", "corrected") and not dist_low.startswith("<") and "hp_close_to_neighbours" not in flags:
        close_neighbour = False
    neighbour_distance: str | None = dist_vals[0] if dist_vals else ("<5 m" if close_neighbour else None)
    if close_neighbour:
        in_photo = _finding_provenance(result, "hp_close_to_neighbours") == "photo" or dist_src == "photo"
        record("close_neighbour", "conflict" if dist_src == "conflict" else ("photo" if in_photo else "transcript"), dist_note)
    elif neighbour_distance and dist_src:
        record("close_neighbour", dist_src, dist_note)

    # 8. Structured summary trait items with provenance (conflicts first so mismatches jump out)
    trait_items: list[dict] = []

    def add_trait(label: str, key: str, default_src: str = "photo") -> None:
        src = feature_sources.get(key, default_src)
        item = {"label": label, "source": src}
        if key in feature_notes:
            item["detail"] = feature_notes[key]
        trait_items.append(item)

    if feature_sources.get("roof_material") == "conflict":
        note = feature_notes.get("roof_material", "")
        add_trait("Tile type · photos disagree" if "photos disagree" in note.lower() else "Tile type", "roof_material")
    elif roof_material == "corrugated":
        add_trait("Corrugated roof", "roof_material")
    elif roof_material == "beaver_tail":
        add_trait("Beaver-tail tiles", "roof_material")

    if building_style == "half_timbered":
        add_trait("Half-timbered", "building_style")
    elif building_style == "terraced":
        add_trait("Mid-terrace", "building_style", "transcript")

    if roof_type == "flat":
        add_trait("Flat roof", "roof_type")
    elif explicit_pitch is not None:
        add_trait(f"{roof_pitch}° roof", "roof_pitch", "transcript")

    if solar_array and feature_sources.get(solar_array) == "conflict":
        add_trait("Solar · PV or thermal?", solar_array)
    else:
        if "solar_thermal" in roof_features and solar_array in (None, "solar_thermal"):
            add_trait("Solar thermal", "solar_thermal")
        if "pv" in roof_features and solar_array in (None, "pv"):
            add_trait("Existing PV", "pv")
        elif balcony_only_pv:
            add_trait("Balcony PV", "balcony_pv", "transcript")
    if "dormer" in roof_features:
        add_trait("Dormer", "dormer")
    elif "chimney" in roof_features and "skylights" in roof_features:
        add_trait("Chimney & skylights", "chimney")
    if "shading_tree" in facade_features:
        add_trait("Tree shading", "shading_tree")
    if "conservatory" in facade_features:
        add_trait("Conservatory", "conservatory")
    if "wallbox" in facade_features:
        add_trait("Wallbox", "wallbox")
    if meter_style == "old" or feature_sources.get("meter_style") == "conflict":
        add_trait("Old meter board", "meter_style")
    if not has_hot_water_tank or feature_sources.get("hot_water_tank") == "conflict":
        add_trait("No hot water tank" if not has_hot_water_tank else "Hot water tank", "hot_water_tank")
    elif feature_sources.get("heating_type") == "conflict":
        add_trait("Heating type", "heating_type")
    elif heating_type == "oil":
        add_trait("Oil heating", "heating_type")
    elif heating_type == "floor_boiler":
        add_trait("Floor boiler", "heating_type")
    if close_neighbour:
        add_trait("Neighbour <5 m", "close_neighbour")

    # Sort conflicts first, then photo-verified, then transcript-only
    order = {"conflict": 0, "photo": 1, "transcript": 2}
    trait_items.sort(key=lambda t: order.get(t["source"], 3))
    trait_items = trait_items[:6]

    return {
        "derived": True,
        "roof_type": roof_type,
        "roof_pitch": roof_pitch,
        "roof_material": roof_material,
        "roof_features": roof_features,
        "solar_array": solar_array,
        "roof_far_side": roof_far_side,
        "solar_thermal_count": st_count,
        "building_style": building_style,
        "stories": stories,
        "facade_features": facade_features,
        "heating_type": heating_type,
        "has_hot_water_tank": has_hot_water_tank,
        "meter_style": meter_style,
        "close_neighbour": close_neighbour,
        "neighbour_distance": neighbour_distance,
        "feature_sources": feature_sources,
        "feature_notes": feature_notes,
        "trait_items": trait_items,
        "traits": [t["label"] for t in trait_items],
    }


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


_UMLAUTS = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss"})


def customer_email(title: str) -> str | None:
    """Contact address the follow-up email is addressed to: 'familie.becker@example.com' for 'Becker: …'.
    The homeowners in our visits are fictional, so the address is a placeholder on a reserved domain
    that can never reach a real mailbox. A title without a customer name has no address."""
    if ":" not in title:
        return None
    slug = customer_name(title)[0].lower().translate(_UMLAUTS)
    if not re.fullmatch(r"[a-z]+(-[a-z]+)?", slug):
        return None
    return f"familie.{slug}@example.com"
