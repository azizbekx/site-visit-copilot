"""Flag rules. Models only report what they perceive (findings); Python decides what gets flagged.

FINDINGS is the fixed catalogue of hazards a model may report. Its `look_for` text goes into
the prompts, so the prompt and the rules can never drift apart.
"""
from __future__ import annotations

import re

from .checklist import Checklist
from .models import Evidence, Finding, Flag, ItemAnswer, PhotoReading, TranscriptReading

MIN_FINDING_CONFIDENCE = 0.5

FINDINGS: dict[str, dict] = {
    "asbestos_suspect": {
        "level": "high",
        "text": "Possible asbestos: corrugated fibre cement roof",
        "advice": "Do not drill into or walk on it. Arrange a material test before planning modules on this surface.",
        "impact": "€1,500–€4,000 lab test / abatement risk",
        "look_for": "A roof of grey, weathered corrugated (wavy) fibre cement sheets, often with moss or lichen. Not clay or concrete tiles.",
    },
    "old_meter_cabinet": {
        "level": "high",
        "text": "Outdated meter cabinet: replacement likely needed",
        "advice": "Plan and price a new meter cabinet before PV or a heat pump can be connected.",
        "impact": "€2,500–€4,500 unplanned cabinet swap",
        "look_for": "A meter mounted on a wooden or dark board, round screw-in (porcelain) fuses, or no free space for another meter.",
    },
    "main_fuse_not_visible": {
        "level": "low",
        "text": "Main fuse rating not documented",
        "advice": "The rating decides whether a heat pump plus wallbox can be connected. Note it or photograph the fuses if the cover can be opened.",
        "impact": "Load capacity check needed",
        "look_for": "A house connection box whose cover is closed, or fuses whose rating cannot be read.",
    },
    "no_hot_water_tank": {
        "level": "medium",
        "text": "No hot water tank on site",
        "advice": "A heat pump will usually need a new hot water tank and floor space for it.",
        "impact": "€1,200–€2,000 new cylinder + space",
        "look_for": "A combi boiler with no cylinder next to it, or a small instantaneous water heater at a tap.",
    },
    "existing_pv": {
        "level": "medium",
        "text": "Existing PV system on the roof",
        "advice": "Check its age, inverter and feed-in contract; plan the new system around it.",
        "impact": "Inverter & feed-in coordination",
        "look_for": "Dark blue or black photovoltaic modules with a visible cell grid already on the roof.",
    },
    "existing_solar_thermal": {
        "level": "medium",
        "text": "Existing solar thermal collectors on the roof",
        "advice": "They take roof area and are tied into the hot water system; decide whether to keep or remove them.",
        "impact": "€800–€1,500 removal or layout change",
        "look_for": "One to three large flat glazed collectors with pipes at the edge and no cell grid.",
    },
    "existing_wallbox": {
        "level": "low",
        "text": "Existing wallbox",
        "advice": "Include its load when checking the main fuse and the meter cabinet.",
        "impact": "Grid load calculation impact",
        "look_for": "A wall-mounted car charger with a charging cable.",
    },
    "roof_damage": {
        "level": "high",  # rotten battens or broken tiles stop modules going on until the roof is fixed
        "text": "Roof not ready for modules: damaged tiles or battens",
        "advice": "Have a roofer repair the tiles and the battens under them before any module is mounted; rotten battens usually mean renewing that roof surface.",
        "impact": "€500–€1,500 roof repair before install",
        "look_for": "Cracked, broken, slipped or missing tiles.",
    },
    "shading": {
        "level": "low",
        "text": "Roof is shaded",
        "advice": "Run a shading analysis; consider optimisers or a different roof surface.",
        "impact": "Yield loss / optimiser sizing",
        "look_for": "A large tree or neighbouring building that clearly shades the roof surface.",
    },
    "hp_close_to_neighbours": {
        "level": "medium",
        "text": "Heat pump location is very close to a neighbouring building",
        "advice": "Check the noise limits at the boundary; consider another location or a quieter unit.",
        "impact": "TA Lärm noise compliance risk",
        "look_for": "The proposed outdoor unit location is less than about 5 m from the wall of a neighbouring BUILDING, for example a narrow passage between two houses. A fence or hedge nearby does not count.",
    },
    "difficult_access": {
        "level": "medium",
        "text": "Access looks difficult",
        "advice": "Clarify how scaffolding and the heat pump units get in before quoting.",
        "impact": "€600–€1,800 special scaffolding / crane",
        "look_for": "A conservatory, steep overgrown slope, very narrow passage or a badly cluttered boiler room that would block scaffolding or carrying a unit in.",
    },
    "listed_building": {
        "level": "high",
        "text": "Listed building",
        "advice": "PV on a listed building needs a heritage permit; clarify with the authority before planning.",
        "impact": "4–8 week heritage permit required",
        "look_for": "The homeowner says the building is listed or under heritage protection, or the building is plainly historic half-timbered.",
    },
}

# what a second trip to the site costs; counted once per visit, however many photos are missing
SECOND_VISIT_EUR = (250, 400)
_EUR_RANGE = re.compile(r"€([\d,]+)–€([\d,]+)")


def risk_estimates() -> dict:
    """Euro ranges behind the app's "estimated cost at risk" figure, read from the catalogue's own impact text,
    so the total cannot drift from what the planner is shown per hazard. Typical-case guesses, not quotes."""
    hazards = {}
    for code, spec in FINDINGS.items():
        m = _EUR_RANGE.search(spec.get("impact", ""))
        if m:
            hazards[code] = [int(m.group(1).replace(",", "")), int(m.group(2).replace(",", ""))]
    return {"hazards": hazards, "second_visit": list(SECOND_VISIT_EUR)}


# a hazard seen in one source is dropped when the reconciled checklist answer contradicts it
OVERRULED_BY = {"no_hot_water_tank": ("storage tank", "hot water tank")}

LEVEL_ORDER = {"high": 0, "medium": 1, "low": 2}


def collect_findings(photos: list[PhotoReading], transcript: TranscriptReading) -> dict[str, list[Finding]]:
    by_code: dict[str, list[Finding]] = {}
    for reading in photos:
        for f in reading.findings:
            if f.code in FINDINGS and f.confidence >= MIN_FINDING_CONFIDENCE:
                ev = f.evidence or Evidence(type="photo", photo_id=reading.photo_id, note=f.detail)
                by_code.setdefault(f.code, []).append(f.model_copy(update={"evidence": ev}))
    for f in transcript.findings:
        if f.code in FINDINGS and f.confidence >= MIN_FINDING_CONFIDENCE and f.evidence:
            by_code.setdefault(f.code, []).append(f)
    return by_code


def build_flags(
    checklist: Checklist,
    items: dict[str, ItemAnswer],
    photos: list[PhotoReading],
    transcript: TranscriptReading,
) -> list[Flag]:
    flags: list[Flag] = []
    seen: set[str] = set()

    def add(code: str, evidence: list[Evidence], item_id: str | None = None) -> None:
        if code in seen:
            # same hazard from a second route: keep one flag, merge the evidence
            flag = next(f for f in flags if f.code == code)
            for e in evidence:
                if e not in flag.evidence:
                    flag.evidence.append(e)
            return
        spec = FINDINGS[code]
        seen.add(code)
        flags.append(Flag(code=code, level=spec["level"], text=spec["text"], advice=spec["advice"],
                          impact=spec.get("impact"), item_id=item_id, evidence=list(evidence)))

    # 1. hazards the models perceived, unless the filled checklist says otherwise:
    #    one photo of a heater under a sink does not mean the house has no hot water tank
    answered = " | ".join(
        v.lower() for a in items.values() if a.status in ("filled", "corrected") and a.type in ("Radio", "Checkbox")
        for v in (a.value if isinstance(a.value, list) else [a.value]) if isinstance(v, str))
    for code, found in collect_findings(photos, transcript).items():
        if any(word in answered for word in OVERRULED_BY.get(code, ())):
            continue
        add(code, [f.evidence for f in found if f.evidence])

    # 2. hazards implied by a checklist answer (declared in the checklist itself)
    for item in checklist.items():
        ans = items.get(item.id)
        if ans and item.flags_when and isinstance(ans.value, str) and ans.status in ("filled", "corrected"):
            code = item.flags_when.get(ans.value)
            if code in FINDINGS:
                add(code, ans.evidence, item.id)

    # 3. gaps and contradictions, one flag per item
    for item in checklist.items():
        ans = items.get(item.id)
        if not ans:
            continue
        if ans.status == "conflict":
            flags.append(Flag(code=f"conflict:{item.id}", level="high", item_id=item.id,
                              text=f"Sources disagree: {item.label}", advice=ans.note,
                              impact="Verify before quoting", evidence=ans.evidence))
        elif ans.status == "missing" and item.required:
            if item.type == "Image":
                flags.append(Flag(code=f"missing_photo:{item.id}", level="medium", item_id=item.id,
                                  text=f"Missing photo: {item.label}",
                                  advice="Ask the consultant or the homeowner for this photo.",
                                  impact=f"Avoid €{SECOND_VISIT_EUR[0]}–€{SECOND_VISIT_EUR[1]} second visit"))
            else:
                flags.append(Flag(code=f"missing_info:{item.id}", level="medium", item_id=item.id,
                                  text=f"Missing information: {item.label}",
                                  advice="Not shown in any photo and not mentioned in the conversation."))
        elif ans.status == "needs_human":
            flags.append(Flag(code=f"needs_human:{item.id}", level="low", item_id=item.id,
                              text=f"Please check: {item.label}", advice=ans.note, evidence=ans.evidence))

    # 4. a source the model could not read is not the same as a source that is missing
    for reading in photos:
        if reading.error:
            flags.append(Flag(code=f"read_failed:{reading.photo_id}", level="high",
                              text=f"Photo {reading.photo_id} could not be read",
                              advice=f"Run again. Until then this photo counts for nothing. ({reading.error[:160]})",
                              evidence=[Evidence(type="photo", photo_id=reading.photo_id, note="not read")]))
    if transcript.error:
        flags.append(Flag(code="read_failed:transcript", level="high", text="The conversation could not be read",
                          advice=f"Run again. Until then answers come from photos only. ({transcript.error[:160]})"))

    # 5. photos that should be retaken
    for reading in photos:
        if not reading.quality.usable:
            issues = ", ".join(reading.quality.issues) or "unusable"
            flags.append(Flag(code=f"poor_photo:{reading.photo_id}", level="low",
                              text=f"Retake photo {reading.photo_id}: {issues}",
                              impact="Retake before leaving site",
                              evidence=[Evidence(type="photo", photo_id=reading.photo_id, note=issues,
                                                 box_2d=reading.quality.box_2d)]))

    flags.sort(key=lambda f: LEVEL_ORDER[f.level])
    return flags
