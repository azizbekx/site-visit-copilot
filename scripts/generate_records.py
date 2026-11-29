"""Generate our own self-contained, directly editable site-visit records (photos + multi-speaker audio + transcripts).

    cd site-visit-copilot
    .venv/bin/python -m scripts.generate_records
    .venv/bin/python -m scripts.generate_records --list-models
    .venv/bin/python -m scripts.generate_records --only hartmann_asbestos --force

Creates real editable visits in uploads/ (no 'working copies' needed), generates matched house photos
with Gemini image generation (Nano Banana 2.1) and spoken multi-speaker recordings with Gemini TTS,
generates ready-to-upload demo-assets/ (missing follow-up photos, voice note, new-visit audio pack),
and runs the Gemini analysis pipeline so the Board is populated and ready immediately.
"""
from __future__ import annotations

import argparse
import base64
import io
import json
import os
import shutil
import sys
import time
import wave
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv
from google import genai
from google.genai import types
import httpx
import httpx2
from PIL import Image

from copilot import checklist as cl
from copilot import state
from copilot import visits as store
from copilot.pipeline import run_visit
from copilot.providers.gemini import GeminiProvider

DEMO_ASSETS = ROOT / "demo-assets"

IMAGE_MODEL_PREFERENCE = (
    "gemini-nano-banana-2.1",
    "gemini-2.5-flash-image",
    "gemini-2.5-flash-image-preview",
    "gemini-2.0-flash-exp-image-generation",
)
TTS_MODEL_PREFERENCE = (
    "gemini-2.5-flash-preview-tts",
    "gemini-3.8-flash-tts",
    "gemini-3.1-flash-tts-preview",
    "gemini-2.5-pro-preview-tts",
)


# Each visit has: id, title, description, checklist, voices (consultant, homeowner),
# photos: list of (filename, prompt_or_reuse_path), transcript: list of {speaker, start, text}
RECORDS: list[dict] = [
    {
        "id": "hartmann_asbestos",
        "title": "Hartmann: 1968 detached home — workshop roof & screw-fuse board",
        "description": "Original Gemini-generated visit: unmentioned corrugated fibre-cement workshop roof (asbestos suspect), homeowner claims meter cabinet was modernised while photo shows 1960s screw-in fuses, missing house connection box.",
        "checklist": "own",
        "voices": ("Charon", "Puck"),
        "photos": [
            (
                "01_house_south_roof.jpg",
                "Authentic handheld smartphone photo taken from the street on a bright afternoon of a 1968 white-stucco "
                "German detached two-storey single-family house. Steep pitched roof covered in warm terracotta red clay "
                "hollow pan tiles (Hohlpfanne), with one masonry chimney and no solar panels. Natural daylight, realistic "
                "documentary photography, no text or watermarks.",
            ),
            (
                "02_workshop_asbestos_roof.jpg",
                "Handheld smartphone photo taken from a German backyard showing an older single-storey concrete-block "
                "side workshop/garage attached to a 1968 house, with a clearly visible weathered light-grey corrugated "
                "fibre-cement sheet roof (classic German Eternit Wellplatten wavy corrugated panels with slight moss "
                "in the grooves). Sharp daylight documentary photo, no text or watermarks.",
            ),
            (
                "03_meter_board_old.jpg",
                "Handheld smartphone photo inside a German basement showing an outdated 1960s open wooden electrical "
                "meter board mounted on a whitewashed masonry wall. Clearly visible: one old black analogue Ferraris "
                "electricity meter with metallic spinning disc and mechanical counter wheels, six white porcelain round "
                "screw-in Diazed fuses, dated cloth-and-PVC wiring, and zero modern DIN-rail breakers or spare meter bay. "
                "Sharp focus, realistic cellar lighting.",
            ),
            (
                "04_gas_boiler_with_tank.jpg",
                "Handheld smartphone photo inside a German basement utility room showing a white floor-standing gas "
                "boiler next to a tall cylindrical white insulated 200-litre hot water storage tank with copper pipes "
                "and a yellow gas supply line. Sharp focus, realistic basement lighting.",
            ),
            (
                "05_garden_hp_spot.jpg",
                "Handheld smartphone photo of a spacious open German side lawn along a white-stucco house wall where "
                "a heat pump outdoor unit can stand, with open garden and mature hedge, and the nearest neighbouring "
                "house clearly far away across the lawn (more than 12 metres distant). Bright natural daylight.",
            ),
            (
                "06_rear_facade_scaffolding.jpg",
                "Handheld smartphone photo taken along the rear white-stucco facade of a 1968 German detached house "
                "showing a wide, flat, level paved stone terrace and clear lawn strip over 2.5 metres wide directly "
                "against the wall with zero bushes, stairs, or obstacles so scaffolding can easily stand. Natural light.",
            ),
        ],
        "transcript": [
            {"speaker": "Consultant", "start": "00:00", "text": "Good morning, Mr Hartmann. Thanks for showing me around. You want solar PV on the main roof and to replace the gas heating with a heat pump?"},
            {"speaker": "Homeowner", "start": "00:09", "text": "Yes, exactly. We own the house since 1989 and it's not a listed building. We'd like to get started as soon as possible, ideally this spring."},
            {"speaker": "Consultant", "start": "00:20", "text": "Do you have any existing solar panels, solar thermal collectors, or an EV wallbox already installed?"},
            {"speaker": "Homeowner", "start": "00:27", "text": "No, nothing on the roof yet and no wallbox either. The main roof has red hollow pan tiles with just the one chimney."},
            {"speaker": "Consultant", "start": "00:37", "text": "I'll photograph the main roof, the side workshop out back, and the flat rear walkway — looks completely clear for scaffolding."},
            {"speaker": "Homeowner", "start": "00:46", "text": "Great, yes, scaffolding along the rear facade is no problem at all. Let's head down to the basement."},
            {"speaker": "Consultant", "start": "00:54", "text": "How is the electrical meter cabinet down here? Will we need a replacement?"},
            {"speaker": "Homeowner", "start": "01:00", "text": "Oh, an electrician checked the wiring back in the nineties, so the meter cabinet is fine and won't need replacing."},
            {"speaker": "Consultant", "start": "01:09", "text": "Got it, I'll take a clear photo of the open meter board for our electrical planner. And over here is your gas boiler with the standing hot water tank?"},
            {"speaker": "Homeowner", "start": "01:19", "text": "Right, gas heating with the 200-litre hot water storage tank right beside it."},
            {"speaker": "Consultant", "start": "01:26", "text": "Where would you like the heat pump outdoor unit? Out on that open side lawn?"},
            {"speaker": "Homeowner", "start": "01:32", "text": "Yes, on the side lawn. I measured to the neighbour's house — it's about 14 metres across to their wall."},
            {"speaker": "Consultant", "start": "01:41", "text": "Plenty of clearance. I'll grab a photo of the lawn spot — looks like the house connection box is behind those storage shelves, so I'll follow up on that photo later."},
        ],
    },
    {
        "id": "neumann_reonic",
        "title": "Neumann: gas boiler out, full PV + heat pump retrofit",
        "description": "Original Gemini-generated visit on Reonic's full 76-item checklist: homeowner guesses tile type wrong and changes timeline mid-visit, unmentioned solar thermal collectors on roof, old meter cabinet, readable meter serial, missing boiler nameplate.",
        "checklist": "reonic",
        "voices": ("Fenrir", "Aoede"),
        "photos": [
            (
                "01_roof_solar_thermal.jpg",
                "Handheld smartphone photo from a German garden looking up at a sunny pitched roof covered in dark "
                "grey double-wave concrete Frankfurt pan tiles (Frankfurter Pfanne). Mounted on the roof are two large "
                "older glazed flat-plate solar thermal collector panels with copper header pipes (NOT a grid of PV cells). "
                "Bright natural daylight, realistic documentary photo.",
            ),
            (
                "02_tile_frankfurt_closeup.jpg",
                "Sharp close-up handheld smartphone photo of dark grey concrete Frankfurt pan roof tiles (Frankfurter "
                "Pfanne — regular symmetrical double-wave ribbed concrete tiles) on a pitched roof, showing the tile "
                "profile clearly in overcast daylight. No text or watermarks.",
            ),
            (
                "03_meter_cabinet_old.jpg",
                "Handheld smartphone photo of an open old 1970s dark-grey metal German electrical meter cabinet in a "
                "basement. Inside is one black analogue Ferraris meter with spinning disc, old black Bakelite breakers "
                "and screw-in fuses, cramped wiring, and zero free meter bays or modern surge protection. Sharp focus.",
            ),
            (
                "04_meter_serial_closeup.jpg",
                "Crisp, sharp close-up handheld smartphone photo of a black German electricity meter face with zero glare. "
                "Printed clearly on the white nameplate strip below the dial is the serial number '1ESY1184029514' in bold "
                "black print. Realistic basement lighting, perfectly legible.",
            ),
            (
                "05_hak_open.jpg",
                "Clear handheld smartphone photo of an open grey German house connection box (Hausanschlusskasten) "
                "mounted on a cellar concrete wall, showing three ceramic NH main fuses with a printed label '3 x 50 A' "
                "and a thick black grid cable entering from below. Sharp focus.",
            ),
            (
                "06_gas_boiler_room.jpg",
                "Handheld smartphone photo of a tidy German basement heating room showing an older white floor-standing "
                "gas boiler with a standing white hot water storage cylinder beside it, copper heating manifolds, and "
                "expansion tank. Realistic cellar lighting, sharp focus.",
            ),
            (
                "07_hp_outdoor_garden.jpg",
                "Handheld smartphone photo of a gravel gravel-bed strip beside a German single-family house exterior "
                "wall where a heat pump outdoor unit will sit, looking across a hedge toward a neighbouring house roughly "
                "7 metres away. Natural daylight, realistic photo.",
            ),
            (
                "08_wall_penetration_outside.jpg",
                "Handheld smartphone photo of the lower concrete plinth and stucco exterior wall of a German house "
                "next to a small basement window, with a chalk X mark at ankle height showing where heat pump pipes "
                "will penetrate the outer wall into the cellar. Natural daylight.",
            ),
        ],
        "transcript": [
            {"speaker": "Consultant", "start": "00:00", "text": "Hello Mrs Neumann, thanks for meeting me today. You're planning a new PV system and replacing your gas boiler with an air-to-water heat pump?"},
            {"speaker": "Homeowner", "start": "00:10", "text": "Yes, my husband and I own the house and it's our primary residence. No heritage listing. At first we wanted to do it as soon as possible, though once we saw the rough budget we're realistically looking at four to six months from now."},
            {"speaker": "Consultant", "start": "00:26", "text": "Understood — in 4 to 6 months works well for planning. What kind of roof tiles do you have on the main pitch?"},
            {"speaker": "Homeowner", "start": "00:34", "text": "I think they're beaver tail tiles, though I'm not completely sure."},
            {"speaker": "Consultant", "start": "00:40", "text": "I just checked up close from the attic window — they're actually concrete Frankfurt pan tiles, pitch is right around 30 degrees. No PV on the roof yet, right?"},
            {"speaker": "Homeowner", "start": "00:51", "text": "No PV system at all, and no wallbox either. Scaffolding along the south side is easy — wide level paving all the way."},
            {"speaker": "Consultant", "start": "01:01", "text": "Let's look at the basement. The stairwell door passage is 74 by 195 centimetres, so bringing the indoor unit down is fine. Down here your meter cabinet is from the seventies with no spare bay — it'll definitely need replacement."},
            {"speaker": "Homeowner", "start": "01:17", "text": "Okay, good to know upfront. The electricity meter number is 1ESY1184029514, and the house connection box right next to it is fused at 3 times 50 amps."},
            {"speaker": "Consultant", "start": "01:30", "text": "Got both photographed clearly. For heating you're on natural gas with a hot water storage tank in the cellar, plus an electric instantaneous water heater up in the guest attic bathroom."},
            {"speaker": "Homeowner", "start": "01:42", "text": "Yes, both of those. Outside, the heat pump spot by the cellar wall is 7.2 metres from our neighbour's house — I measured it with a tape yesterday."},
            {"speaker": "Consultant", "start": "01:53", "text": "Great, 7.2 metres is comfortably in the 5 to 10 metre range. I couldn't get behind the boiler for the heating nameplate sticker today, so I'll send you a quick link for that photo later."},
        ],
    },
    {
        "id": "weber_wallbox",
        "title": "Weber: EV wallbox + 10 kWh battery retrofit",
        "description": "Original Gemini-generated visit on a custom Reonic electricalOffer checklist with conditionalAction branches (Heat Pump hidden automatically when HP = No; Existing PV details unlocked when PV = Yes; cable route photo missing).",
        "checklist": "wallbox_battery",
        "voices": ("Charon", "Kore"),
        "photos": [
            ("01_modern_cabinet.jpg", "REUSE:visits/v08_weber_wallbox_custom/photos/syn08a_modern_cabinet.jpg"),
            ("02_hak_50a.jpg", "REUSE:visits/v08_weber_wallbox_custom/photos/syn08b_hak_50a.jpg"),
            ("03_garage_wall.jpg", "REUSE:visits/v08_weber_wallbox_custom/photos/syn08c_garage_wall.jpg"),
            ("04_battery_wall.jpg", "REUSE:visits/v08_weber_wallbox_custom/photos/syn08d_battery_wall.jpg"),
            ("05_roof_pv.jpg", "REUSE:visits/v08_weber_wallbox_custom/photos/syn08e_roof_pv.jpg"),
        ],
        "transcript": [
            {"speaker": "Consultant", "start": "00:00", "text": "Hello Ms Weber, thanks for having me over. You already have solar on the roof and want to add an EV charger and a home battery, right?"},
            {"speaker": "Homeowner", "start": "00:10", "text": "Yes, exactly. We own the house and live here full time. We definitely want an EV wallbox in the garage and a home battery storage in the cellar, ideally in 2 to 3 months."},
            {"speaker": "Consultant", "start": "00:23", "text": "Are you planning a heat pump as well right now, or just the wallbox and battery?"},
            {"speaker": "Homeowner", "start": "00:29", "text": "No heat pump for now, our heating is still pretty new — just the wallbox and battery."},
            {"speaker": "Consultant", "start": "00:37", "text": "Great, then we can skip the heat pump electrical section. Tell me about the existing PV system on your roof."},
            {"speaker": "Homeowner", "start": "00:44", "text": "Yes, we have an 8.4 kilowatt-peak PV array installed in 2021 with a Fronius Symo 8.2 inverter down in the utility room."},
            {"speaker": "Consultant", "start": "00:55", "text": "What charging power do you want for the wallbox, and roughly what battery size were you thinking of?"},
            {"speaker": "Homeowner", "start": "01:02", "text": "An 11 kW wallbox is plenty for our car, and around 10 kWh for the battery. We'd love surplus solar charging so the car charges from the roof first."},
            {"speaker": "Consultant", "start": "01:14", "text": "Down here in the basement the meter cabinet looks brand new — modern DIN-rail breakers, digital meter and a spare meter slot, so no cabinet replacement needed."},
            {"speaker": "Homeowner", "start": "01:25", "text": "Good to hear! And the house connection box right next to it is fused at 3 times 50 amps."},
            {"speaker": "Consultant", "start": "01:33", "text": "Perfect, I photographed both the open cabinet and the 3 x 50 A house connection box. How long is the cable route from the meter cabinet out to the garage wall?"},
            {"speaker": "Homeowner", "start": "01:43", "text": "We measured along the basement ceiling and through to the garage — about 14 metres total."},
            {"speaker": "Consultant", "start": "01:51", "text": "I've marked the wallbox spot on the garage wall and photographed the space beside the Fronius inverter for the battery. I still need a photo of the cable route corridor later."},
        ],
    },
    {
        "id": "richter_combi",
        "title": "Richter: 1978 house — cracked beaver-tail tiles & narrow passage",
        "description": "Original Gemini-generated visit: screw-fuse cabinet conflict, cracked beaver-tail tiles, wall-hung combi boiler vs claimed 300 L tank, harsh flash-glare blurry meter close-up, 3.2 m neighbour passage, missing HAK photo.",
        "checklist": "own",
        "voices": ("Fenrir", "Orus"),
        "photos": [
            ("01_roof_overview.jpg", "REUSE:visits/v07_schneider_synthetic/photos/syn07a_roof_overview.jpg"),
            ("02_tile_damage.jpg", "REUSE:visits/v07_schneider_synthetic/photos/syn07b_tile_damage.jpg"),
            ("03_meter_cabinet_old.jpg", "REUSE:visits/v07_schneider_synthetic/photos/syn07c_meter_cabinet_old.jpg"),
            ("04_meter_glare.jpg", "REUSE:visits/v07_schneider_synthetic/photos/syn07d_meter_glare.jpg"),
            ("05_combi_boiler.jpg", "REUSE:visits/v07_schneider_synthetic/photos/syn07e_combi_boiler.jpg"),
            ("06_hp_narrow_passage.jpg", "REUSE:visits/v07_schneider_synthetic/photos/syn07f_hp_narrow_passage.jpg"),
            ("07_scaffolding_path.jpg", "REUSE:visits/v07_schneider_synthetic/photos/syn07g_scaffolding_path.jpg"),
        ],
        "transcript": [
            {"speaker": "Consultant", "start": "00:00", "text": "Good afternoon, Mr Richter. Thanks for showing me around. You're looking at solar PV and a heat pump for the house?"},
            {"speaker": "Homeowner", "start": "00:09", "text": "Yes, exactly. We want a full solar array on the south roof and to switch from gas to a heat pump as soon as possible, ideally before autumn."},
            {"speaker": "Consultant", "start": "00:19", "text": "Just to confirm for the paperwork: do you own the house, and is it under any heritage protection?"},
            {"speaker": "Homeowner", "start": "00:25", "text": "Yes, my wife and I own it since 1998. And no, it's definitely not a listed building."},
            {"speaker": "Consultant", "start": "00:33", "text": "Do you already have any solar panels, solar thermal collectors, or an EV wallbox installed?"},
            {"speaker": "Homeowner", "start": "00:40", "text": "No, the roof has no solar on it at all right now, and we don't have a wallbox yet."},
            {"speaker": "Consultant", "start": "00:48", "text": "I can see the red beaver-tail tiles on the south roof with the brick chimney and two skylights. Around back the flat stone walkway looks great for scaffolding."},
            {"speaker": "Homeowner", "start": "00:59", "text": "Right, scaffolding won't be a problem at all. Down in the basement, our electrician checked the wiring a few years back, so the meter cabinet is fine and won't need replacing."},
            {"speaker": "Consultant", "start": "01:11", "text": "Okay, I'll open it up and take a couple of photos anyway. And how is hot water supplied today?"},
            {"speaker": "Homeowner", "start": "01:18", "text": "Through our gas boiler in the utility room. We've got a big 300-litre hot water tank standing beside it for the whole family."},
            {"speaker": "Consultant", "start": "01:28", "text": "Got it, I'll photograph the boiler room. Where were you thinking of placing the heat pump outdoor unit?"},
            {"speaker": "Homeowner", "start": "01:35", "text": "In the narrow gravel side passage between our house and our neighbour's wall. I measured it yesterday — it's about 3.2 metres across to the neighbour's brick wall."},
            {"speaker": "Consultant", "start": "01:47", "text": "That's quite close to the neighbouring building, we'll definitely need to check noise limits there."},
        ],
    },
    {
        "id": "krause_ready",
        "title": "Krause: 2016 modern home — PV + heat pump ready to quote",
        "description": "Original Gemini-generated clean control visit: modern DIN-rail cabinet with spare bay, open 3x63A HAK, gas boiler with standing 300L hot water tank, clear 14m side garden, zero hazards or conflicts — ready for planner sign-off.",
        "checklist": "own",
        "voices": ("Charon", "Aoede"),
        "photos": [
            (
                "01_modern_house_roof.jpg",
                "Authentic handheld smartphone photo taken from the street on a bright clear day of a modern 2016 "
                "white-stucco German detached two-storey single-family house. Uninterrupted pitched gable roof covered "
                "in dark-grey wavy double-ribbed concrete Frankfurt pan tiles (Frankfurter Pfanne). The entire roof "
                "surface is completely bare and uniform — NO roof windows, NO skylights, NO dormers, NO chimneys, NO "
                "solar panels, and NO trees near the house. Realistic documentary photo.",
            ),
            (
                "02_tile_closeup_clean.jpg",
                "Sharp close-up handheld smartphone photo of clean, undamaged dark-grey concrete Frankfurt pan roof "
                "tiles (regular double-wave concrete tiles) on a newer German home roof. Crisp focus, natural daylight.",
            ),
            (
                "03_modern_cabinet_clean.jpg",
                "Handheld smartphone photo of a clean modern white steel German electrical meter cabinet with its door "
                "wide open in a bright tiled utility room. Inside is one digital LCD electricity meter, tidy rows of "
                "modern white DIN-rail circuit breakers, surge protection, and an empty spare meter bay on the right. "
                "Sharp focus, even indoor lighting.",
            ),
            (
                "04_hak_63a_clean.jpg",
                "Crisp close-up handheld smartphone photo of an open grey German house connection box (Hausanschlusskasten) "
                "on a clean white basement wall, showing three vertical porcelain NH fuses with a clearly printed label "
                "'3 x 63 A' and a black grid cable entering cleanly from below. Sharp focus.",
            ),
            (
                "05_boiler_and_tank_clean.jpg",
                "Handheld smartphone photo of a bright modern German utility room showing a white wall-mounted gas "
                "condensing boiler next to a tall standing white insulated 300-litre hot water storage cylinder on the "
                "tiled floor, neat insulated copper piping and yellow gas pipe. Sharp focus.",
            ),
            (
                "06_hp_open_garden.jpg",
                "Handheld smartphone photo taken specifically to document a planned heat pump outdoor unit installation "
                "spot: a level rectangular gravel pad right against the exterior side wall of a white 2016 German house "
                "beside a basement window, with a folding wooden ruler laid on the gravel pad showing installation space, "
                "opening out onto a wide flat green lawn with the nearest neighbouring house far away across the garden "
                "(15+ metres distant). Bright natural daylight, realistic consultant site-visit photo.",
            ),
            (
                "07_clear_facade_scaffolding.jpg",
                "Handheld smartphone photo looking directly along the straight side facade of a modern 2016 white-stucco "
                "German house showing a wide 3-metre flat grey interlocking stone driveway directly against the wall, "
                "completely clear for scaffolding setup. Natural daylight.",
            ),
        ],
        "transcript": [
            {"speaker": "Consultant", "start": "00:00", "text": "Good afternoon, Mrs Krause. Thanks for having me over. You want a solar PV array and a heat pump to replace your 2016 gas boiler?"},
            {"speaker": "Homeowner", "start": "00:09", "text": "Yes, exactly. We own the house since we built it in 2016, definitely not a listed building, and we'd like to do the installation in 2 to 3 months."},
            {"speaker": "Consultant", "start": "00:20", "text": "Your south roof looks ideal — clean dark grey Frankfurt pan tiles, no obstacles or shading, and no existing solar or wallbox yet."},
            {"speaker": "Homeowner", "start": "00:30", "text": "Right, no solar panels on the roof yet and no wallbox. Along the side facade is our wide flat paved driveway, so scaffolding is completely straightforward."},
            {"speaker": "Consultant", "start": "00:41", "text": "Inside the utility room, your meter cabinet is completely up to date — modern DIN-rail breakers, digital meter, and an empty spare meter bay, so no replacement needed."},
            {"speaker": "Homeowner", "start": "00:52", "text": "Awesome! And the house connection box right beside it is fused at 3 times 63 amps."},
            {"speaker": "Consultant", "start": "00:59", "text": "I've photographed the open cabinet, the 3 x 63 A connection box, and your gas boiler with the standing 300-litre hot water tank."},
            {"speaker": "Homeowner", "start": "01:09", "text": "And outside on the lawn beside the patio is where we'd like the heat pump outdoor unit. It's a good 15 metres to the nearest neighbour's house."},
            {"speaker": "Consultant", "start": "01:19", "text": "Everything here is clean, measured, and documented. We have everything we need to prepare your final quote right away."},
        ],
    },
]

DEMO_PHOTOS: list[tuple[str, str]] = [
    (
        "hartmann_hak_35a.jpg",
        "Clear close-up handheld smartphone photo of an open grey plastic German house connection box "
        "(Hausanschlusskasten) mounted on a whitewashed masonry basement wall, showing three vertical porcelain "
        "NH main fuses with a thick black underground grid cable entering from below and a clean printed label "
        "reading '3 x 35 A'. Sharp focus, realistic basement lighting.",
    ),
    (
        "weber_cable_route.jpg",
        "Handheld smartphone photo inside a clean German basement looking along a white concrete ceiling corridor "
        "with neat grey PVC electrical cable conduit running from the utility room wall through a core-drilled "
        "wall sleeve straight toward the attached garage door. Sharp focus, bright utility room lighting.",
    ),
    (
        "new_visit_pack/01_roof.jpg",
        "Authentic handheld smartphone photo of a sunny 1995 yellow-stucco German detached house with a pitched roof "
        "covered in red clay hollow pan tiles, one skylight, and no solar panels. Natural daylight, realistic photo.",
    ),
    (
        "new_visit_pack/02_cabinet.jpg",
        "Handheld smartphone photo of a modern white open German electrical meter cabinet in a basement showing "
        "a digital LCD electricity meter, tidy white DIN-rail breakers, and a free spare meter bay. Sharp focus.",
    ),
    (
        "new_visit_pack/03_boiler.jpg",
        "Handheld smartphone photo of a German basement utility room with a white wall-mounted gas boiler and a "
        "standing white 200-litre hot water storage cylinder beside it. Sharp focus, realistic lighting.",
    ),
]

DEMO_VOICE_NOTE = (
    "hartmann_voice_note.wav",
    "Charon",
    "Quick update from the Hartmann basement: we moved the storage shelves and opened the house connection box. "
    "The main fuse rating is 3 times 35 amps and the grid cable entry looks completely clean.",
)

NEW_VISIT_AUDIO_TRANSCRIPT = [
    {"speaker": "Consultant", "start": "00:00", "text": "Good morning, Mr Baumann. You're looking at solar PV and a heat pump for your 1995 home?"},
    {"speaker": "Homeowner", "start": "00:07", "text": "Yes, we own the house since 1995, not listed, and want to install within 2 to 3 months."},
    {"speaker": "Consultant", "start": "00:15", "text": "The roof has red hollow pan tiles with one skylight and no existing solar or wallbox. Scaffolding along the garden path is easy."},
    {"speaker": "Homeowner", "start": "00:25", "text": "Downstairs our modern meter cabinet has a digital meter and a free slot, so no cabinet swap needed. Main fuse is 3 times 50 amps."},
    {"speaker": "Consultant", "start": "00:35", "text": "And you currently heat with natural gas plus a 200-litre hot water storage tank, with 12 metres clearance to the neighbour for the outdoor heat pump."},
]


def discover_models(client: genai.Client) -> tuple[list[str], str, str]:
    names = sorted(m.name.removeprefix("models/") for m in client.models.list())

    img_model = os.getenv("GEMINI_IMAGE_MODEL")
    if not img_model:
        for pref in IMAGE_MODEL_PREFERENCE:
            if pref in names:
                img_model = pref
                break
        if not img_model:
            img_model = next((n for n in names if "banana" in n or "image" in n), IMAGE_MODEL_PREFERENCE[0])

    tts_model = os.getenv("GEMINI_TTS_MODEL")
    if not tts_model:
        for pref in TTS_MODEL_PREFERENCE:
            if pref in names:
                tts_model = pref
                break
        if not tts_model:
            tts_model = next((n for n in names if "tts" in n), TTS_MODEL_PREFERENCE[0])

    return names, img_model, tts_model


def _pcm_to_wav(raw: bytes, sample_rate: int = 24000, channels: int = 1, sample_width: int = 2) -> bytes:
    if raw[:4] == b"RIFF" and raw[8:12] == b"WAVE":
        return raw
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(channels)
        wf.setsampwidth(sample_width)
        wf.setframerate(sample_rate)
        wf.writeframes(raw)
    return buf.getvalue()


def generate_image(
    client: genai.Client,
    model: str,
    out_path: Path,
    prompt: str,
    force: bool = False,
    ref_image: Path | None = None,
) -> tuple[Path, str]:
    if prompt.startswith("REUSE:"):
        src = ROOT / prompt.removeprefix("REUSE:")
        if not src.exists():
            raise FileNotFoundError(f"Missing reusable photo: {src}")
        out_path.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, out_path)
        return out_path, f"reused ({out_path.stat().st_size // 1024} KB)"
    if out_path.exists() and not force:
        return out_path, "skipped (exists)"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    contents: list | str = prompt
    if ref_image is not None and ref_image.exists():
        contents = [
            types.Part.from_bytes(data=ref_image.read_bytes(), mime_type="image/jpeg"),
            prompt,
        ]
    resp = client.models.generate_content(
        model=model,
        contents=contents,
        config=types.GenerateContentConfig(response_modalities=["IMAGE"]),
    )
    parts = [p for cand in (resp.candidates or []) for p in (cand.content.parts or []) if p.inline_data]
    if not parts:
        raise RuntimeError(f"No image returned for {out_path.name}")
    img = Image.open(io.BytesIO(parts[0].inline_data.data)).convert("RGB")
    img.thumbnail((1400, 1400))
    img.save(out_path, format="JPEG", quality=86, optimize=True)
    return out_path, f"generated ({out_path.stat().st_size // 1024} KB)"


def _tts_rest_call(api_key: str, model: str, payload: dict) -> bytes:
    url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent"
    with httpx.Client(transport=httpx.HTTPTransport(local_address="0.0.0.0"), timeout=120.0) as hc:
        r = hc.post(url, params={"key": api_key}, json=payload)
    if r.status_code != 200:
        raise RuntimeError(f"HTTP {r.status_code}: {r.text[:300]}")
    data = r.json()
    for cand in data.get("candidates", []):
        for part in cand.get("content", {}).get("parts", []):
            inline = part.get("inlineData") or part.get("inline_data")
            if inline and inline.get("data"):
                return base64.b64decode(inline["data"])
    raise RuntimeError("No audio inlineData in response")


def generate_dialogue_audio(
    api_key: str,
    model: str,
    out_path: Path,
    transcript: list[dict],
    voices: tuple[str, str],
    force: bool = False,
) -> tuple[Path, str]:
    if out_path.exists() and not force:
        return out_path, "skipped (exists)"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    script_lines = "\n".join(f"{seg['speaker']}: {seg['text']}" for seg in transcript)
    prompt = (
        "Read the following realistic on-site solar and heat pump consultation dialogue naturally at a steady, "
        "conversational pace:\n\n" + script_lines
    )
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "multiSpeakerVoiceConfig": {
                    "speakerVoiceConfigs": [
                        {"speaker": "Consultant", "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voices[0]}}},
                        {"speaker": "Homeowner", "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voices[1]}}},
                    ]
                }
            },
        },
    }
    last_err: Exception | None = None
    candidates = [model] + [m for m in TTS_MODEL_PREFERENCE if m != model]
    for m in candidates:
        try:
            raw = _tts_rest_call(api_key, m, payload)
            wav_bytes = _pcm_to_wav(raw)
            out_path.write_bytes(wav_bytes)
            secs = max(1, int((len(wav_bytes) - 44) / (24000 * 2)))
            return out_path, f"generated via {m} ({len(wav_bytes) // 1024} KB, ~{secs}s)"
        except Exception as e:
            last_err = e
    raise RuntimeError(f"No audio returned for {out_path.name}: {last_err}")


def generate_single_audio(
    api_key: str,
    model: str,
    out_path: Path,
    voice_name: str,
    text: str,
    force: bool = False,
) -> tuple[Path, str]:
    if out_path.exists() and not force:
        return out_path, "skipped (exists)"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "contents": [{"parts": [{"text": f"Read this short on-site consultant voice memo clearly and naturally:\n\n{text}"}]}],
        "generationConfig": {
            "responseModalities": ["AUDIO"],
            "speechConfig": {
                "voiceConfig": {"prebuiltVoiceConfig": {"voiceName": voice_name}}
            },
        },
    }
    last_err: Exception | None = None
    candidates = [model] + [m for m in TTS_MODEL_PREFERENCE if m != model]
    for m in candidates:
        try:
            raw = _tts_rest_call(api_key, m, payload)
            wav_bytes = _pcm_to_wav(raw)
            out_path.write_bytes(wav_bytes)
            secs = max(1, int((len(wav_bytes) - 44) / (24000 * 2)))
            return out_path, f"generated via {m} ({len(wav_bytes) // 1024} KB, ~{secs}s)"
        except Exception as e:
            last_err = e
    raise RuntimeError(f"No audio returned for {out_path.name}: {last_err}")


def clean_stale_working_copies() -> list[str]:
    removed: list[str] = []
    if not store.UPLOAD_DIR.exists():
        return removed
    for folder in sorted(store.UPLOAD_DIR.glob("*/")):
        vj = folder / "visit.json"
        if not vj.exists():
            continue
        try:
            data = json.loads(vj.read_text())
        except Exception:
            continue
        title = str(data.get("title", ""))
        if data.get("source_id") or "(working copy)" in title:
            vid = data.get("id") or folder.name
            store.delete_visit(vid)
            state.forget_visit(vid)
            removed.append(vid)
    return removed


def main() -> None:
    load_dotenv(ROOT / ".env")
    ap = argparse.ArgumentParser()
    ap.add_argument("--list-models", action="store_true", help="List available Gemini image, audio/TTS, and text models and exit")
    ap.add_argument("--only", choices=[r["id"] for r in RECORDS], help="Generate only one visit record")
    ap.add_argument("--force", action="store_true", help="Regenerate photos and audio even if they already exist")
    ap.add_argument("--skip-images", action="store_true")
    ap.add_argument("--skip-audio", action="store_true")
    ap.add_argument("--skip-run", action="store_true", help="Do not run the Gemini extraction pipeline after creating records")
    ap.add_argument("--keep-copies", action="store_true", help="Keep old '(working copy)' uploads")
    ap.add_argument("--workers", type=int, default=8)
    args = ap.parse_args()

    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise SystemExit("GEMINI_API_KEY is not set in .env")
    ipv4_client = httpx2.Client(transport=httpx2.HTTPTransport(local_address="0.0.0.0"), timeout=120.0)
    client = genai.Client(api_key=api_key, http_options=types.HttpOptions(httpx_client=ipv4_client))

    if args.list_models:
        all_models, img_model, tts_model = discover_models(client)
        print(f"Found {len(all_models)} Gemini models.")
        print(f"Selected image model: {img_model}")
        print(f"Selected TTS model:   {tts_model}")
        interesting = [m for m in all_models if any(k in m for k in ("tts", "audio", "image", "banana", "imagen", "flash", "pro"))]
        for m in interesting:
            print(f"  - {m}")
        return

    img_model = os.getenv("GEMINI_IMAGE_MODEL") or IMAGE_MODEL_PREFERENCE[0]
    tts_model = os.getenv("GEMINI_TTS_MODEL") or TTS_MODEL_PREFERENCE[0]

    print(f"Using image model: {img_model}")
    print(f"Using TTS model:   {tts_model}")

    if not args.keep_copies:
        removed = clean_stale_working_copies()
        if removed:
            print(f"Removed {len(removed)} stale working copies: {', '.join(removed)}")

    selected = [r for r in RECORDS if not args.only or r["id"] == args.only]
    staging = ROOT / "runs" / "generated_assets"

    # 1. Generate images in parallel (visit photos + demo assets)
    if not args.skip_images:
        img_jobs: list[tuple[Path, str]] = []
        for rec in selected:
            for fname, prompt in rec["photos"]:
                img_jobs.append((staging / rec["id"] / fname, prompt))
        if not args.only:
            for rel, prompt in DEMO_PHOTOS:
                img_jobs.append((DEMO_ASSETS / rel, prompt))

        print(f"\n[1/4] Generating/staging {len(img_jobs)} photos...")
        with ThreadPoolExecutor(max_workers=args.workers) as pool:
            futs = {pool.submit(generate_image, client, img_model, p, pr, args.force): p for p, pr in img_jobs}
            for fut in as_completed(futs):
                path, status = fut.result()
                print(f"  {path.relative_to(ROOT)}: {status}")

    # 2. Generate spoken audio recordings in parallel (2-speaker visit dialogues + voice note + new-visit pack)
    if not args.skip_audio:
        print(f"\n[2/4] Generating spoken audio with {tts_model}...")
        audio_futs = []
        with ThreadPoolExecutor(max_workers=min(4, args.workers)) as pool:
            for rec in selected:
                out_wav = staging / rec["id"] / "audio.wav"
                audio_futs.append(
                    pool.submit(generate_dialogue_audio, api_key, tts_model, out_wav, rec["transcript"], rec["voices"], args.force)
                )
            if not args.only:
                vn_name, vn_voice, vn_text = DEMO_VOICE_NOTE
                audio_futs.append(
                    pool.submit(generate_single_audio, api_key, tts_model, DEMO_ASSETS / vn_name, vn_voice, vn_text, args.force)
                )
                audio_futs.append(
                    pool.submit(
                        generate_dialogue_audio,
                        api_key,
                        tts_model,
                        DEMO_ASSETS / "new_visit_pack" / "baumann_visit.wav",
                        NEW_VISIT_AUDIO_TRANSCRIPT,
                        ("Charon", "Puck"),
                        args.force,
                    )
                )
            for fut in as_completed(audio_futs):
                try:
                    path, status = fut.result()
                    print(f"  {path.relative_to(ROOT)}: {status}")
                except Exception as e:
                    print(f"  [audio warning] {e}")

    # 3. Create directly editable visit records in uploads/<id>/
    print("\n[3/4] Writing editable visit records into uploads/...")
    created_visits = []
    for rec in selected:
        vid = rec["id"]
        if rec["checklist"] not in cl.available():
            print(f"  skipped {vid}: checklist '{rec['checklist']}' not available")
            continue
        # Remove existing record cleanly before writing fresh version
        if (store.UPLOAD_DIR / vid).exists():
            store.delete_visit(vid)
            state.forget_visit(vid)
        photo_files: list[tuple[str, bytes]] = []
        for fname, _ in rec["photos"]:
            p = staging / vid / fname
            if p.exists():
                photo_files.append((fname, p.read_bytes()))
        audio_path = staging / vid / "audio.wav"
        audio_tuple = ("audio.wav", audio_path.read_bytes()) if audio_path.exists() else None
        transcript_json = json.dumps(rec["transcript"], ensure_ascii=False)
        visit = store.create_visit(
            title=rec["title"],
            files=photo_files,
            transcript_raw=transcript_json,
            checklist=rec["checklist"],
            audio=audio_tuple,
            description=rec["description"],
            visit_id=vid,
        )
        created_visits.append(visit)
        print(f"  uploads/{visit.id}: {len(visit.photos)} photos, {len(visit.transcript)} segments, audio={'yes' if visit.audio_path else 'no'}")

    # 4. Run Gemini pipeline on every generated record so the Board is populated immediately
    if not args.skip_run and created_visits:
        print("\n[4/4] Running Gemini extraction pipeline on generated visits...")
        prov = GeminiProvider()
        for visit in created_visits:
            t0 = time.perf_counter()
            checklist = cl.load(visit.checklist)
            result = run_visit(visit, checklist, prov)
            store.save_result(result)
            dt = time.perf_counter() - t0
            conflicts = sum(1 for a in result.items.values() if a.status == "conflict")
            missing = sum(1 for a in result.items.values() if a.status == "missing" and checklist.item(a.item_id) and checklist.item(a.item_id).required)
            print(f"  {visit.id} ({dt:.1f}s): {len(result.flags)} flags, {conflicts} conflicts, {missing} missing req")

    print("\nDone! Open http://localhost:8000 to see your original editable visits on the Board.")


if __name__ == "__main__":
    main()
