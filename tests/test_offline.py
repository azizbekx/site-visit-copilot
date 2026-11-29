"""Offline tests: every step after perception, with the stand-in provider. No credits, no network."""
import pytest

from copilot import checklist as cl
from copilot.models import Evidence, Observation, PhotoReading, Segment, TranscriptReading
from copilot.pipeline import correct_item, run_visit, unlock_item
from copilot.providers.fake import FakeProvider
from copilot.reconcile import reconcile
from copilot.validate import clean_photo_reading, clean_transcript_reading
from copilot.visits import PROVIDED_IMAGES, get_visit, list_visits, parse_transcript
from evals.score import score_visit

CHECKLIST = cl.load()
needs_photos = pytest.mark.skipif(not PROVIDED_IMAGES.exists(), reason="Reonic's photos are not in the repo; put them in reonic-challenge/images")


def photo(pid, item_id, value, conf=0.9, usable=True):
    r = PhotoReading(photo_id=pid, observations=[Observation(item_id=item_id, values=[value], confidence=conf,
                                                             evidence=Evidence(type="photo", photo_id=pid))])
    r.quality.usable = usable
    return r


def said(item_id, value, conf=0.85, segment=1):
    return Observation(item_id=item_id, values=[value], confidence=conf,
                       evidence=Evidence(type="transcript", segment=segment, quote="x"))


def test_checklist_loads_with_unique_ids():
    ids = [i.id for i in CHECKLIST.items()]
    assert len(ids) == len(set(ids)) and "roof_tile_type" in ids


def test_agreeing_sources_fill_and_raise_confidence():
    out = reconcile(CHECKLIST, [photo("P01", "current_heating", "Gas", 0.8)], TranscriptReading(statements=[said("current_heating", "Gas", 0.8)]))
    a = out["current_heating"]
    assert (a.status, a.value) == ("filled", "Gas") and a.confidence > 0.9 and len(a.evidence) == 2


def test_photo_vs_conversation_is_a_conflict_not_a_guess():
    out = reconcile(CHECKLIST, [photo("P01", "meter_cabinet_replacement", "Yes")],
                    TranscriptReading(statements=[said("meter_cabinet_replacement", "No")]))
    a = out["meter_cabinet_replacement"]
    assert a.status == "conflict" and a.value == "Yes" and {c.source for c in a.candidates} == {"photo", "transcript"}


def test_nothing_known_is_missing_never_invented():
    out = reconcile(CHECKLIST, [], TranscriptReading())
    assert out["roof_tile_type"].status == "missing" and out["roof_tile_type"].value is None
    assert out["photos_roof_surfaces"].status == "missing"
    assert out["signature_consultant"].status == "skipped"


def test_weak_single_source_goes_to_a_human():
    out = reconcile(CHECKLIST, [photo("P01", "roof_tile_type", "Flat tile", 0.4)], TranscriptReading())
    assert out["roof_tile_type"].status == "needs_human"


def test_unusable_photo_is_not_evidence():
    out = reconcile(CHECKLIST, [photo("P01", "meter_type", "Digital", usable=False)], TranscriptReading())
    assert out["meter_type"].status == "missing" and out["photo_quality_ok"].value == "No"


def test_photo_slot_with_only_an_unusable_photo_is_a_gap_a_good_photo_fills():
    blurred = PhotoReading(photo_id="P05", slots=["photo_house_connection_box"])
    blurred.quality.usable = False
    a = reconcile(CHECKLIST, [blurred], TranscriptReading())["photo_house_connection_box"]
    assert a.status == "missing" and a.value == ["P05"] and "homeowner" in a.note  # goes into the homeowner form
    sharp = PhotoReading(photo_id="P07", slots=["photo_house_connection_box"])
    a = reconcile(CHECKLIST, [blurred, sharp], TranscriptReading())["photo_house_connection_box"]
    assert a.status == "filled" and a.value == ["P05", "P07"]


def test_photos_of_two_sides_are_not_rivals_when_the_conversation_says_which():
    """Wide walkway at the back (Yes) vs narrow side passage (No): "around back looks great for
    scaffolding" says the back is meant, so the side passage is a different place, not a conflict."""
    photos = [photo("P06", "scaffolding_possible", "No", 0.85), photo("P07", "scaffolding_possible", "Yes", 0.95)]
    a = reconcile(CHECKLIST, photos, TranscriptReading(statements=[said("scaffolding_possible", "Yes", 0.99)]))["scaffolding_possible"]
    assert (a.status, a.value) == ("filled", "Yes") and "P06" in a.note and "Photos disagree" not in a.note
    assert {e.photo_id for e in a.evidence if e.photo_id} == {"P07"}
    assert a.elsewhere == ["P06"]  # the side passage counts for the heat pump spot, not for scaffolding
    # with nothing said, two sides that disagree still go to a person
    a = reconcile(CHECKLIST, photos, TranscriptReading())["scaffolding_possible"]
    assert a.status == "conflict" and "Photos disagree" in a.note
    # a lone blocked photo against "no problem" in the conversation is still a real conflict
    a = reconcile(CHECKLIST, photos[:1], TranscriptReading(statements=[said("scaffolding_possible", "Yes", 0.99)]))["scaffolding_possible"]
    assert (a.status, a.value) == ("conflict", "No")


def test_photos_of_one_thing_that_disagree_still_conflict():
    out = reconcile(CHECKLIST, [photo("P01", "meter_cabinet_replacement", "Yes"), photo("P02", "meter_cabinet_replacement", "No")], TranscriptReading())
    assert out["meter_cabinet_replacement"].status == "conflict" and "Photos disagree" in out["meter_cabinet_replacement"].note


def test_none_option_conflicts_with_a_real_one():
    out = reconcile(CHECKLIST, [photo("P01", "solar_on_roof", "Solar thermal collectors")], TranscriptReading(statements=[said("solar_on_roof", "None")]))
    assert out["solar_on_roof"].status == "conflict"


def test_validation_drops_unknown_items_and_options():
    r = PhotoReading(photo_id="P01", slots=["photos_roof_surfaces", "not_a_slot", "roof_tile_type"], observations=[
        Observation(item_id="roof_tile_type", values=["Slate"], evidence=Evidence(type="photo")),
        Observation(item_id="made_up", values=["Yes"], evidence=Evidence(type="photo")),
        Observation(item_id="roof_tile_type", values=["beaver TAIL"], evidence=Evidence(type="photo")),
        Observation(item_id="photo_quality_ok", values=["Yes"], evidence=Evidence(type="photo")),
    ])
    clean = clean_photo_reading(CHECKLIST, r)
    assert clean.slots == ["photos_roof_surfaces"]
    assert [(o.item_id, o.values) for o in clean.observations] == [("roof_tile_type", ["Beaver tail"])]


def test_quotes_are_checked_against_the_transcript():
    segs = [Segment(idx=1, speaker="H", text="We own the house."), Segment(idx=2, speaker="H", text="It is heated with gas.")]
    reading = TranscriptReading(statements=[
        Observation(item_id="current_heating", values=["Gas"], confidence=0.8, evidence=Evidence(type="transcript", segment=1, quote="heated with gas")),
        Observation(item_id="is_owner", values=["Yes"], confidence=0.8, evidence=Evidence(type="transcript", segment=1, quote="I am the sole owner")),
    ])
    clean = clean_transcript_reading(CHECKLIST, reading, segs)
    by_item = {s.item_id: s for s in clean.statements}
    heating, owner = by_item["current_heating"], by_item["is_owner"]
    assert heating.evidence.verified and heating.evidence.segment == 2  # wrong segment number repaired
    assert not owner.evidence.verified and owner.confidence == 0.4  # invented quote is penalised


def test_plain_text_transcript_is_parsed():
    segs = parse_transcript("[00:01] Consultant: Do you own the house?\nHomeowner: Yes,\nsince 1994.")
    assert [(s.idx, s.speaker, s.text) for s in segs] == [(1, "Consultant", "Do you own the house?"), (2, "Homeowner", "Yes, since 1994.")]


@needs_photos
@pytest.mark.parametrize("visit_id", [v.id for v in list_visits() if v.kind == "test"])
def test_visit_passes_every_check(visit_id):
    visit = get_visit(visit_id)
    if visit.checklist not in cl.available():
        pytest.skip("this visit's checklist is not on this machine")
    score = score_visit(visit, run_visit(visit, cl.load(visit.checklist), FakeProvider()))
    misses = [r for r in score["rows"] if not r["ok"]]
    assert not misses, misses


@needs_photos
def test_model_never_sees_the_file_name():
    visit = get_visit("v01_asbestos_old_cabinet")
    assert all(p.id.startswith("P") and p.id not in p.original_name for p in visit.photos)


@needs_photos
def test_correction_is_locked_and_survives_a_rerun():
    visit = get_visit("v01_asbestos_old_cabinet")
    first = run_visit(visit, CHECKLIST, FakeProvider())
    assert first.items["meter_cabinet_replacement"].status == "conflict"
    fixed = correct_item(first, CHECKLIST, visit, "meter_cabinet_replacement", "Yes")
    assert fixed.items["meter_cabinet_replacement"].status == "corrected"
    assert "conflict:meter_cabinet_replacement" not in {f.code for f in fixed.flags}
    again = run_visit(visit, CHECKLIST, FakeProvider(), previous=fixed)
    assert again.items["meter_cabinet_replacement"].locked and again.items["meter_cabinet_replacement"].value == "Yes"
    reopened = unlock_item(again, CHECKLIST, visit, "meter_cabinet_replacement")
    assert reopened.items["meter_cabinet_replacement"].status == "conflict"


@needs_photos
def test_correction_rejects_values_outside_the_checklist():
    visit = get_visit("v03_clean_visit")
    result = run_visit(visit, CHECKLIST, FakeProvider())
    with pytest.raises(ValueError):
        correct_item(result, CHECKLIST, visit, "roof_tile_type", "Thatch")


def test_a_failed_read_is_flagged_as_failed_not_as_missing_evidence():
    from copilot.flags import build_flags
    photos = [PhotoReading(photo_id="P01", error="429 rate limited")]
    transcript = TranscriptReading(error="timeout")
    items = reconcile(CHECKLIST, photos, transcript)
    codes = {f.code for f in build_flags(CHECKLIST, items, photos, transcript)}
    assert {"read_failed:P01", "read_failed:transcript"} <= codes


def test_weak_hint_does_not_contradict_a_clear_answer():
    out = reconcile(CHECKLIST, [photo("P01", "hp_distance_neighbours", "<5 m", 0.45)],
                    TranscriptReading(statements=[said("hp_distance_neighbours", "10-20 m", 0.9)]))
    a = out["hp_distance_neighbours"]
    assert (a.status, a.value) == ("filled", "10-20 m") and "weakly suggests" in a.note
    strong = reconcile(CHECKLIST, [photo("P01", "hp_distance_neighbours", "<5 m", 0.9)],
                       TranscriptReading(statements=[said("hp_distance_neighbours", "10-20 m", 0.9)]))
    assert strong["hp_distance_neighbours"].status == "conflict"


needs_reonic = pytest.mark.skipif("reonic" not in cl.available(), reason="Reonic's example checklist is not in the repo")


@needs_reonic
def test_reonic_checklist_loads_with_readable_aliases_and_keeps_its_ids():
    c = cl.load("reonic")
    tile = c.item("tile_type")
    assert tile.type == "Radio" and "Frankfurt pan tile" in tile.options and tile.photo is True
    assert len(tile.source_id) == 36 and tile.option_ids["Pantile"]  # Reonic's ids survive for export
    slots = c.of_type("Image")
    assert len(slots) == 18 and all(s.source_part_id for s in slots)  # every upload slot is its own field
    assert c.item("is_the_building_listed_heritage").photo is False  # a photo cannot answer this


@needs_reonic
def test_reonic_export_is_keyed_by_reonic_ids():
    from copilot.reonic import export
    c = cl.load("reonic")
    items = reconcile(c, [photo("P01", "tile_type", "Pantile")], TranscriptReading(statements=[said("tile_type", "Pantile")]))
    out = export(c, items)
    tile = c.item("tile_type")
    assert out[tile.source_id]["selectedPartId"] == tile.option_ids["Pantile"] and out[tile.source_id]["status"] == "filled"


@needs_reonic
def test_quality_checkboxes_are_ticked_only_when_every_photo_passes():
    c = cl.load("reonic")
    glare = PhotoReading(photo_id="P01")
    glare.quality.usable, glare.quality.issues = False, ["glare on the display"]
    ans = reconcile(c, [glare, PhotoReading(photo_id="P02")], TranscriptReading())["photo_quality_check"]
    assert "No distracting reflections" not in ans.value and "Correct brightness (adjust the brightness settings)" in ans.value
    assert "different angles" in ans.note and ans.evidence[0].photo_id == "P01"


def test_one_photo_of_a_small_heater_does_not_overrule_a_confirmed_tank():
    from copilot.flags import build_flags
    from copilot.models import Finding
    heater = photo("P01", "hot_water_supply", "Instantaneous water heater")
    heater.findings = [Finding(code="no_hot_water_tank", confidence=0.9, evidence=Evidence(type="photo", photo_id="P01"))]
    tank = photo("P02", "hot_water_supply", "Hot water tank")
    items = reconcile(CHECKLIST, [heater, tank], TranscriptReading())
    assert "no_hot_water_tank" not in {f.code for f in build_flags(CHECKLIST, items, [heater, tank], TranscriptReading())}
    alone = reconcile(CHECKLIST, [heater], TranscriptReading())
    assert "no_hot_water_tank" in {f.code for f in build_flags(CHECKLIST, alone, [heater], TranscriptReading())}


@needs_reonic
def test_free_text_cannot_overrule_a_hazard():
    from copilot.flags import build_flags
    from copilot.models import Finding
    c = cl.load("reonic")
    heater = photo("P01", "hot_water_supply", "Instantaneous water heater")
    heater.findings = [Finding(code="no_hot_water_tank", confidence=0.9, evidence=Evidence(type="photo", photo_id="P01"))]
    note = TranscriptReading(statements=[said("more_information_about_the_hot_water", "There is no hot water tank in the house.")])
    items = reconcile(c, [heater], note)
    assert "no_hot_water_tank" in {f.code for f in build_flags(c, items, [heater], note)}


def test_free_text_collects_what_was_said_in_order_without_repeats():
    out = reconcile(CHECKLIST, [], TranscriptReading(statements=[
        said("customer_wishes", "Solar and a battery", segment=2), said("customer_wishes", "solar and a battery", segment=5),
        said("customer_wishes", "Also a wallbox in the garage", segment=19)]))
    a = out["customer_wishes"]
    assert a.value == "Solar and a battery; Also a wallbox in the garage" and [e.segment for e in a.evidence] == [2, 5, 19]


def test_bounding_boxes_are_validated_and_propagated_to_flags():
    from copilot.flags import build_flags
    from copilot.models import Finding
    r = PhotoReading(
        photo_id="P01",
        observations=[Observation(
            item_id="meter_cabinet_replacement", values=["Yes"], confidence=0.95,
            evidence=Evidence(type="photo", photo_id="P01", note="screw-in fuses", box_2d=[120, 200, 680, 750]),
        )],
        findings=[
            Finding(code="old_meter_cabinet", confidence=0.95, detail="wooden board", box_2d=[100, 150, 700, 800]),
            Finding(code="asbestos_suspect", confidence=0.9, detail="bad box", box_2d=[900, 100, 100, 200]),  # invalid
        ],
    )
    clean = clean_photo_reading(CHECKLIST, r)
    assert clean.observations[0].evidence.box_2d == [120, 200, 680, 750]
    assert clean.findings[0].box_2d == [100, 150, 700, 800]
    assert clean.findings[1].box_2d is None  # invalid inverted box stripped cleanly
    items = reconcile(CHECKLIST, [clean], TranscriptReading())
    flags = {f.code: f for f in build_flags(CHECKLIST, items, [clean], TranscriptReading())}
    assert flags["old_meter_cabinet"].evidence[0].box_2d == [100, 150, 700, 800]
    assert flags["old_meter_cabinet"].impact is not None


def test_conditional_action_hides_and_shows_items_dynamically():
    from copilot.reonic import from_reonic
    raw = {
        "name": "Conditional Heat Pump Check",
        "type": "h360Offer",
        "blocks": [{
            "name": "Heat Pump", "textColor": "#ffffff", "backgroundColor": "#1E4FD8",
            "segments": [{
                "name": "Basics", "textColor": "#0F172A", "backgroundColor": "#EFF4FF",
                "items": [
                    {
                        "id": "q-has-hp", "type": "Radio", "title": "Heat pump planned?", "description": "",
                        "required": True, "isDropdown": False,
                        "parts": [{"id": "p-yes", "text": "Yes"}, {"id": "p-no", "text": "No"}],
                    },
                    {
                        "id": "q-distance", "type": "Radio", "title": "Distance to neighbouring building", "description": "",
                        "required": True, "isDropdown": False,
                        "conditionalAction": {"action": "show", "condition": {"type": "partFilled", "filled": True, "itemId": "q-has-hp", "partId": "p-yes"}},
                        "parts": [{"id": "p-close", "text": "< 5 m"}, {"id": "p-far", "text": "> 10 m"}],
                    },
                ],
            }],
        }],
    }
    c = from_reonic(raw, name="custom_cond")
    # zero-shot custom checklist infers visual eligibility for distance to neighbouring building
    assert c.item("distance_to_neighbouring_building").photo is True

    # when No is selected, dependent item is hidden (skipped)
    when_no = reconcile(c, [], TranscriptReading(statements=[said("heat_pump_planned", "No")]))
    assert when_no["distance_to_neighbouring_building"].status == "skipped"

    # when Yes is selected, dependent item becomes active (missing until answered)
    when_yes = reconcile(c, [], TranscriptReading(statements=[said("heat_pump_planned", "Yes")]))
    assert when_yes["distance_to_neighbouring_building"].status == "missing"


def test_every_item_and_hazard_has_a_place_on_the_house():
    from copilot import overview
    from copilot.flags import FINDINGS
    assert set(FINDINGS) <= set(overview.HAZARD_ZONE)
    for name in cl.available():
        c = cl.load(name)
        zones = overview.item_zones(c)
        answerable = [i.id for i in c.items() if i.type not in ("Title", "Description")]
        assert set(zones) == set(answerable) and set(zones.values()) <= set(overview.ZONE_IDS)
    z = overview.item_zones(CHECKLIST)
    assert z["roof_tile_type"] == "roof" and z["photo_house_connection_box"] == "electrical"
    assert z["photos_heating_system"] == "heating" and z["photos_hp_location"] == "outdoor"
    assert z["scaffolding_possible"] == "facade" and z["is_owner"] == "documents"
    assert z["existing_wallbox"] == "electrical"  # sits under "Roof planning" in the checklist, belongs to the electrics


def test_board_stage_follows_what_a_person_has_to_do_next():
    from copilot import overview
    from copilot.flags import build_flags
    from copilot.models import VisitResult

    def report(photos, statements):
        tr = TranscriptReading(statements=statements)
        items = reconcile(CHECKLIST, photos, tr)
        res = VisitResult(visit_id="x", provider="fake", checklist_id=CHECKLIST.id, created_at="", items=items,
                          flags=build_flags(CHECKLIST, items, photos, tr), photos=photos, transcript=tr)
        return overview.zone_report(CHECKLIST, res)

    assert overview.stage(overview.zone_report(CHECKLIST, None), False) == "new"
    conflict = report([photo("P01", "current_heating", "Gas")], [said("current_heating", "Oil")])
    heating = next(z for z in conflict if z["id"] == "heating")
    assert heating["state"] == "conflict" and overview.stage(conflict, True) == "decide"
    gaps = report([], [said("current_heating", "Gas")])
    assert next(z for z in gaps if z["id"] == "heating")["state"] == "missing"  # required photo of the heating is absent
    assert overview.stage(gaps, True) == "gaps" and overview.stage(gaps, True, open_requests=1) == "waiting"
    assert overview.stage(gaps, True, done=True) == "gaps"  # 'done' cannot hide an open gap
    clean = [dict(z, conflict=0, review=0, missing=0) for z in gaps]
    assert overview.stage(clean, True) == "ready" and overview.stage(clean, True, done=True) == "done"
    assert overview.stage(clean, True, unread=True) == "decide"  # an unread photo is not a clean visit


def test_customer_name_from_title():
    from copilot.overview import customer_name
    assert customer_name("Becker: gas boiler out, PV and heat pump in") == ("Becker", "gas boiler out, PV and heat pump in")
    assert customer_name("Held-out: Hoffmann, oil heating in a terraced house") == ("Hoffmann", "oil heating in a terraced house")
    assert customer_name("Brandt: workshop roof (working copy)")[0] == "Brandt"
    assert customer_name("New site visit") == ("New site visit", "")


def test_requested_photo_is_filed_under_its_slot_and_checked_when_unrecognised():
    from copilot.models import Photo
    from copilot.pipeline import bind_requested_slot
    asked = Photo(id="P09", path="/x", original_name="x.jpg", requested_slot="photo_house_connection_box")
    recognised = bind_requested_slot(CHECKLIST, asked, PhotoReading(photo_id="P09", slots=["photo_house_connection_box"]))
    assert recognised.unconfirmed_slots == []
    items = reconcile(CHECKLIST, [recognised], TranscriptReading())
    assert items["photo_house_connection_box"].status == "filled"

    unrecognised = bind_requested_slot(CHECKLIST, asked, PhotoReading(photo_id="P09", slots=["photos_roof_surfaces"]))
    assert unrecognised.slots[0] == "photo_house_connection_box" and unrecognised.unconfirmed_slots == ["photo_house_connection_box"]
    items = reconcile(CHECKLIST, [unrecognised], TranscriptReading())
    assert items["photo_house_connection_box"].status == "needs_human" and "homeowner" in items["photo_house_connection_box"].note
    # a request for something that is not a photo slot changes nothing
    odd = Photo(id="P10", path="/x", original_name="x.jpg", requested_slot="roof_tile_type")
    assert bind_requested_slot(CHECKLIST, odd, PhotoReading(photo_id="P10")).slots == []


def test_house_profile_adapts_to_visit_evidence():
    from copilot import overview
    from copilot.flags import build_flags
    from copilot.models import VisitResult

    blank = overview.house_profile(CHECKLIST, None)
    assert blank["derived"] is False and blank["roof_type"] == "gable" and blank["traits"] == []

    # Flat gravel roof + oil heating + no hot water tank + old meter + close neighbour
    photos = [
        PhotoReading(photo_id="P01", slots=["photos_roof_surfaces"], description="Flat gravel roof with a vent pipe and hatch"),
        PhotoReading(photo_id="P02", slots=["photos_heating_system"], description="Oil boiler with orange burner and tanks",
                     observations=[Observation(item_id="current_heating", values=["Oil"], confidence=0.95, evidence=Evidence(type="photo", photo_id="P02"))]),
        PhotoReading(photo_id="P03", slots=["photos_meter_cabinet"], description="Old wooden board with Ferraris meter and screw-in fuses",
                     observations=[Observation(item_id="meter_type", values=["Analogue (Ferraris)"], confidence=0.95, evidence=Evidence(type="photo", photo_id="P03"))]),
        PhotoReading(photo_id="P04", slots=["photos_hp_location"], description="Narrow passage between two houses",
                     observations=[Observation(item_id="hp_distance_neighbours", values=["<5 m"], confidence=0.9, evidence=Evidence(type="photo", photo_id="P04"))]),
    ]
    tr = TranscriptReading(statements=[said("hot_water_supply", "Instantaneous water heater")])
    items = reconcile(CHECKLIST, photos, tr)
    res = VisitResult(visit_id="flat_oil", provider="fake", checklist_id=CHECKLIST.id, created_at="", items=items,
                      flags=build_flags(CHECKLIST, items, photos, tr), photos=photos, transcript=tr)
    hp = overview.house_profile(CHECKLIST, res)
    assert hp["derived"] is True
    assert hp["roof_type"] == "flat" and hp["roof_pitch"] == 0 and hp["roof_material"] == "flat_gravel"
    assert hp["heating_type"] == "oil" and hp["has_hot_water_tank"] is False
    assert hp["meter_style"] == "old" and hp["close_neighbour"] is True


@needs_photos
def test_house_profile_distinguishes_real_test_visits():
    from copilot import overview

    v01 = run_visit(get_visit("v01_asbestos_old_cabinet"), CHECKLIST, FakeProvider())
    p01 = overview.house_profile(CHECKLIST, v01)
    assert p01["roof_material"] == "corrugated" and p01["meter_style"] == "old"

    v04 = run_visit(get_visit("v04_listed_building"), CHECKLIST, FakeProvider())
    p04 = overview.house_profile(CHECKLIST, v04)
    assert p04["building_style"] == "half_timbered" and p04["roof_material"] == "beaver_tail"
    assert "damage" in p04["roof_features"] and p04["has_hot_water_tank"] is False

    v05 = run_visit(get_visit("v05_forgotten_collectors"), CHECKLIST, FakeProvider())
    p05 = overview.house_profile(CHECKLIST, v05)
    assert "solar_thermal" in p05["roof_features"]
    assert p05["feature_sources"]["solar_thermal"] == "conflict"
    assert "wallbox" in p05["facade_features"] and "conservatory" in p05["facade_features"]
    assert p05["feature_sources"]["wallbox"] == "photo"
    assert p05["meter_style"] == "modern" and p05["heating_type"] == "gas_wall"




def test_house_profile_takes_the_last_stated_roof_pitch():
    """A free-text answer keeps statements in spoken order ("40 degrees; 35 degrees"): the later figure is the correction."""
    from copilot import overview
    from copilot.models import ItemAnswer, VisitResult

    ans = ItemAnswer(item_id="roof_pitch", type="Freetext", value="40 degrees; 35 degrees", status="filled", confidence=1.0,
                     evidence=[Evidence(type="transcript", segment=188, quote="forty degrees, I think"),
                               Evidence(type="transcript", segment=286, quote="Thirty-five degrees. Not forty.")])
    res = VisitResult(visit_id="pitch", provider="fake", checklist_id=CHECKLIST.id, created_at="", items={"roof_pitch": ans},
                      flags=[], photos=[], transcript=TranscriptReading())
    hp = overview.house_profile(CHECKLIST, res)
    assert hp["roof_pitch"] == 35
    assert "35° roof" in hp["traits"] and "40° roof" not in hp["traits"]


def test_house_profile_places_unphotographed_dormer_on_far_side_and_skips_balcony_pv_on_roof():
    """A plug-in balcony kit is not a rooftop PV array, and a dormer absent from the solar roof photo goes on the far slope."""
    from copilot import overview
    from copilot.models import Finding, Flag, ItemAnswer, VisitResult

    photos = [
        PhotoReading(
            photo_id="P03",
            slots=["roof_surfaces_to_cover", "solar_thermal_photo"],
            description="Pitched tiled roof with two solar thermal collectors.",
            findings=[Finding(code="existing_solar_thermal", confidence=0.95, detail="Two solar thermal collectors")],
        ),
    ]
    items = {
        "existing_pv_system": ItemAnswer(
            item_id="existing_pv_system", type="Radio", value="Yes", status="filled", confidence=0.95,
            evidence=[Evidence(type="transcript", segment=84, quote="Well, Jonas has that plug-in thing on his balcony. Up top.")],
        ),
        "solar_thermal_system": ItemAnswer(
            item_id="solar_thermal_system", type="Radio", value="Yes", status="filled", confidence=0.95,
            evidence=[Evidence(type="photo", photo_id="P03")],
        ),
        "roof_pitch": ItemAnswer(
            item_id="roof_pitch", type="Freetext", value="40 degrees on main roof, flatter on dormers", status="filled", confidence=0.95,
            evidence=[Evidence(type="transcript", segment=63, quote="Forty on the main roof. The dormers are flatter.")],
        ),
    }
    res = VisitResult(visit_id="fischer_like", provider="fake", checklist_id=CHECKLIST.id, created_at="", items=items,
                      flags=[Flag(code="existing_solar_thermal", level="medium", text="Solar thermal"),
                             Flag(code="existing_pv", level="medium", text="Existing PV")],
                      photos=photos, transcript=TranscriptReading())
    hp = overview.house_profile(CHECKLIST, res)
    assert "pv" not in hp["roof_features"]
    assert "solar_thermal" in hp["roof_features"]
    assert "dormer" in hp["roof_features"] and "dormer" in hp["roof_far_side"]
    assert "Balcony PV" in hp["traits"] and "Existing PV" not in hp["traits"]
