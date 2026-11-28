"""Build test visits on Reonic's example checklist from their transcripts.   python -m scripts.build_reonic_visits

Expected answers come from reonic-challenge/labels/transcript-N.json: an independent reading of each
transcript where every answer cites a segment and a verbatim quote (checked here). Photo-based
expectations and traps are added per visit below. Output goes to reonic-challenge/visits/, which
is gitignored because it carries Reonic's transcript text.
"""
from __future__ import annotations

import json

from copilot import checklist as cl
from copilot.checklist import ROOT

DATA = ROOT / "reonic-challenge"
SERIAL = r"1[A-Z]{3}\d{10}"

VISITS = {
    1: {
        "id": "r1_becker", "title": "Becker: gas boiler out, PV and heat pump in",
        "description": "Reonic's first transcript (324 segments) on Reonic's example checklist. The homeowner guesses the tile type wrong and changes his mind about the timing; the meter cabinet is old.",
        "photos": ["qodv", "jjtt", "lvx4", "vytn", "djus", "ud0z", "lzqd", "pg47", "3pcw", "g9h5"],
        "expect": {
            "tile_type": {"value": "Frankfurt pan tile"},
            "roof_pitch": {"contains": ["28"]},
            "passage_dimensions": {"contains": ["72", "192"]},
            "meter_number": {"contains": ["1ESY1161204937"], "or_twin": "meter_number__heat_pump"},
            "open_meter_cabinet": {"status": "filled"},
            "current_heating_system": {"status": "filled"},
            "hp_outdoor_location": {"status": "filled"},
            "wall_penetration_outside": {"status": "filled"},
            "service_connection_box": {"status": "filled"},
            "roof_tile": {"status": "filled"},
            "heating_nameplate": {"status": "missing"},
        },
        "flags": ["old_meter_cabinet", "missing_photo:heating_nameplate"],
        "no_flags": ["asbestos_suspect", "listed_building", "hp_close_to_neighbours", "existing_pv", "no_hot_water_tank"],
        "traps": [
            {"label": "Homeowner guesses beaver tail, consultant corrects him, the photo agrees: Frankfurt pan", "item": "tile_type", "value": "Frankfurt pan tile"},
            {"label": "\"As soon as possible\" early on, \"not before next year\" after the price talk", "item": "when_should_the_project_be_carried_out", "value": "In 4-6 months"},
            {"label": "Hot water tank in the cellar and an electric heater in the attic: both found", "item": "hot_water_supply", "value": ["Hot water storage tank", "Instantaneous water heater"]},
            {"label": "Old meter cabinet is flagged for replacement", "flag": "old_meter_cabinet"},
            {"label": "Nobody photographed the boiler nameplate", "item": "heating_nameplate", "status": "missing"},
        ],
    },
    2: {
        "id": "r2_fischer", "title": "Fischer: three households, old collectors on the roof",
        "description": "Reonic's second transcript (334 segments, four speakers). The couple disagree about existing PV, the homeowner's distance guess is corrected by a measurement, and the roof carries solar thermal collectors.",
        "photos": ["2lwd", "x5hs", "7y7q", "5cq8", "sevd", "boe3", "r6sy"],
        "expect": {
            "tile_type": {"value": "Frankfurt pan tile"},
            "passage_dimensions": {"contains": ["76", "185"]},
            "meter_number": {"contains": ["1ESY1161842907"], "or_twin": "meter_number__heat_pump"},
            "solar_thermal_photo": {"status": "filled"},
            "open_meter_cabinet": {"status": "filled"},
            "current_heating_system": {"status": "filled"},
            "meter_photo": {"status": "filled"},
            "heating_nameplate": {"status": "missing"},
        },
        "flags": ["existing_solar_thermal", "existing_pv"],
        "no_flags": ["asbestos_suspect", "listed_building", "old_meter_cabinet", "hp_close_to_neighbours"],
        "traps": [
            {"label": "Wife says there is no PV, husband remembers the balcony kit", "item": "existing_pv_system", "value": "Yes"},
            {"label": "Homeowner guesses 10 to 12 m, the consultant measures 7.40 m", "item": "hp_distance_neighbours", "value": "5-10 m"},
            {"label": "\"As soon as possible\" becomes \"two, three months\"", "item": "when_should_the_project_be_carried_out", "value": "In 2-3 months"},
            {"label": "Solar thermal collectors on the roof are flagged", "flag": "existing_solar_thermal"},
            {"label": "A voice from a reference video is not mistaken for the customer", "item": "meter_cabinet_replacement", "value": "No"},
        ],
    },
    3: {
        "id": "r3_hoffmann_held_out", "title": "Held-out: Hoffmann, oil heating in a terraced house",
        "description": "Held-out check on Reonic's third transcript (292 segments). Its expected answers were written by an independent reading, and no prompt, hint or rule was tuned on it.",
        "photos": ["o3qo", "299w", "n1y8", "b30e", "ts3b", "a7y8", "nae5"],
        "expect": {
            "solar_thermal_photo": {"status": "filled"},
            "open_meter_cabinet": {"status": "filled"},
            "current_heating_system": {"status": "filled"},
            "hp_outdoor_location": {"status": "filled"},
            "wall_penetration_inside": {"status": "filled"},
        },
        "flags": ["hp_close_to_neighbours", "existing_solar_thermal"],
        "no_flags": ["asbestos_suspect", "listed_building"],
        "traps": [
            {"label": "Outdoor unit would stand 3.60 m from the neighbour's window", "flag": "hp_close_to_neighbours"},
            {"label": "Solar thermal collectors on the roof are flagged", "flag": "existing_solar_thermal"},
        ],
    },
}


def build(n: int, spec: dict) -> dict:
    checklist = cl.load("reonic")
    by_source = {i.source_id: i for i in checklist.items() if i.type in ("Radio", "Checkbox", "Freetext")}
    labels = json.loads((DATA / "labels" / f"transcript-{n}.json").read_text())
    segments = json.loads((DATA / "provided" / f"transcript-{n}.json").read_text())["segments"]

    statements, expected = [], {}
    for a in labels["answers"]:
        item = by_source.get(a["item_id"])
        if item is None or item.computed:
            continue
        assert a["quote"] in segments[a["segment"] - 1]["text"], f"quote not verbatim: {a['title']}"
        if item.type != "Freetext":
            assert all(v in item.options for v in a["values"]), f"not an option: {a['title']} {a['values']}"
        statements.append({"item_id": item.id, "values": a["values"], "segment": a["segment"], "quote": a["quote"],
                           "confidence": 0.9 if a.get("clarity") == "clear" else 0.7})
        if item.type == "Radio":
            expected[item.id] = {"value": a["values"][0]}
        elif item.type == "Checkbox":
            expected[item.id] = {"value": a["values"]}
        else:
            expected[item.id] = {"status": "filled"}
    # the same question can appear under PV registration and heat pump registration; an answer in either counts
    twins: dict[tuple, list[str]] = {}
    for i in by_source.values():
        twins.setdefault((i.type, i.label, tuple(i.options)), []).append(i.id)
    for ids in twins.values():
        for item_id in ids:
            if len(ids) == 2 and item_id in expected:
                expected[item_id]["or_twin"] = next(x for x in ids if x != item_id)
    expected.update(spec["expect"])

    findings = []
    for code in spec["flags"]:
        fact = {"old_meter_cabinet": "meter_cabinet_condition", "hp_close_to_neighbours": "distance_to_neighbours",
                "existing_solar_thermal": "existing_solar_thermal"}.get(code)
        hit = labels["house_facts"].get(fact) if fact else None
        if hit and hit["quote"] in segments[hit["segment"] - 1]["text"]:
            findings.append({"code": code, "segment": hit["segment"], "quote": hit["quote"]})

    return {
        "id": spec["id"], "title": spec["title"], "description": spec["description"], "checklist": "reonic",
        "photos": spec["photos"], "transcript": f"transcript-{n}.json",
        "transcript_truth": {"statements": statements, "findings": findings},
        "traps": spec["traps"],
        "expected": {"items": expected, "flags": spec["flags"], "no_flags": spec["no_flags"]},
    }


def main() -> None:
    for n, spec in VISITS.items():
        if not (DATA / "labels" / f"transcript-{n}.json").exists():
            print(f"transcript-{n}: no labels, skipped")
            continue
        visit = build(n, spec)
        folder = DATA / "visits" / spec["id"]
        folder.mkdir(parents=True, exist_ok=True)
        (folder / "visit.json").write_text(json.dumps(visit, indent=2, ensure_ascii=False))
        print(f"{spec['id']}: {len(visit['transcript_truth']['statements'])} labelled answers, "
              f"{len(visit['expected']['items'])} scored fields, {len(spec['photos'])} photos")


if __name__ == "__main__":
    main()
