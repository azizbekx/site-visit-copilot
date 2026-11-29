"""Generate the flagship 100% coherent demo visit: Bergmann (1974 detached home).

Stage 1: Generate anchor exterior house (P01) and anchor basement meter cabinet (P04).
Stage 2: Generate every other exterior photo conditioned on P01, and cellar photos + follow-up HAK conditioned on P04,
         so every single image visibly belongs to the exact same property.
Stage 3: Generate realistic 2-speaker site-visit audio (audio.wav) + consultant Gradium voice note (demo-assets/bergmann_voice_note.wav).
Stage 4: Create editable visit in uploads/bergmann_showcase/ and run the Gemini pipeline.
"""
from __future__ import annotations

import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from dotenv import load_dotenv
from google import genai
from google.genai import types
import httpx2

from copilot import checklist as cl
from copilot import overview, state
from copilot import visits as store
from copilot.pipeline import run_visit
from copilot.providers.gemini import GeminiProvider
from scripts.generate_records import (
    IMAGE_MODEL_PREFERENCE,
    TTS_MODEL_PREFERENCE,
    generate_dialogue_audio,
    generate_image,
    generate_single_audio,
)

VISIT_ID = "bergmann_showcase"
TITLE = "Bergmann: 1974 family home — chimney, cracked tiles & screw-fuse board"
DESCRIPTION = (
    "Flagship coherent demo visit: every exterior and basement photo belongs to the exact same 1974 house. "
    "Features a red-brick chimney & skylight, cracked roof tiles needing repair before PV, a homeowner contradiction "
    "claiming the outdated 1970s screw-fuse meter cabinet needs no replacement, and one missing house connection box photo."
)

TRANSCRIPT = [
    {"speaker": "Consultant", "start": "00:00", "text": "Good morning, Mr Bergmann. Thanks for showing me around today. You want to put solar PV on the south roof and switch from your gas boiler to a heat pump?"},
    {"speaker": "Homeowner", "start": "00:10", "text": "Yes, exactly. We own the house since we bought it in 2004, it is not a listed building, and we would love to install in 2 to 3 months."},
    {"speaker": "Consultant", "start": "00:21", "text": "Do you already have any solar panels, solar thermal collectors, or an EV wallbox installed?"},
    {"speaker": "Homeowner", "start": "00:28", "text": "No, the roof has no solar on it at all yet and we do not have a wallbox either."},
    {"speaker": "Consultant", "start": "00:35", "text": "Looking up at the south roof I see terracotta Frankfurt pan tiles, the red-brick chimney, and one skylight. I will also take a close-up from the skylight window."},
    {"speaker": "Homeowner", "start": "00:46", "text": "Sure, go right ahead. Out back along the terrace there is a wide, flat stone walkway, so setting up scaffolding is no problem at all."},
    {"speaker": "Consultant", "start": "00:56", "text": "Great, I will photograph the rear facade for the scaffolding team. Now down here in the basement — what is the situation with the electrical meter cabinet? Do you think it needs replacing?"},
    {"speaker": "Homeowner", "start": "01:08", "text": "Oh, an electrician checked our cables a few years ago, so the meter cabinet is fine and definitely does not need replacing."},
    {"speaker": "Consultant", "start": "01:17", "text": "Understood — I will still photograph the open meter board for our electrical planner to verify against current grid rules. And next door is your gas boiler with the standing hot water tank?"},
    {"speaker": "Homeowner", "start": "01:29", "text": "Yes, natural gas heating with a 200-litre hot water storage tank standing right beside it."},
    {"speaker": "Consultant", "start": "01:36", "text": "And outside on the gravel pad beside the side basement window is where you want the heat pump outdoor unit? How far is that to your neighbour's house?"},
    {"speaker": "Homeowner", "start": "01:46", "text": "I measured with a tape yesterday — it is right around 12 metres across the lawn to the neighbour's wall."},
    {"speaker": "Consultant", "start": "01:55", "text": "Plenty of clearance. Since the house connection box is behind those moving boxes today, I will send you a quick upload link so you can snap that one photo once they are moved."},
]

VOICE_NOTE_TEXT = (
    "Quick update from the Bergmann basement: we moved the boxes aside and opened the house connection box. "
    "The main fuse rating is 3 times 35 amps and the grid cable entry looks completely clean."
)


def main() -> None:
    load_dotenv(ROOT / ".env")
    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise SystemExit("GEMINI_API_KEY is not set in .env")

    ipv4 = httpx2.Client(transport=httpx2.HTTPTransport(local_address="0.0.0.0"), timeout=120.0)
    client = genai.Client(api_key=api_key, http_options=types.HttpOptions(httpx_client=ipv4))
    img_model = os.getenv("GEMINI_IMAGE_MODEL") or IMAGE_MODEL_PREFERENCE[0]
    tts_model = os.getenv("GEMINI_TTS_MODEL") or TTS_MODEL_PREFERENCE[0]

    staging = ROOT / "runs" / "generated_assets" / VISIT_ID
    staging.mkdir(parents=True, exist_ok=True)
    demo_assets = ROOT / "demo-assets"
    demo_assets.mkdir(parents=True, exist_ok=True)

    p01 = staging / "01_house_south_roof.jpg"
    p04 = staging / "04_meter_cabinet_old.jpg"

    # Stage 1: Generate the two visual anchors (Exterior House + Basement Cellar Wall) in parallel
    print("[1/4] Generating anchor exterior house (P01) and anchor basement cabinet (P04)...", flush=True)
    anchor_jobs = [
        (
            p01,
            "Authentic handheld smartphone photo taken from the street on a bright sunny afternoon of a handsome 1974 "
            "warm pale cream-yellow stucco German detached two-storey single-family house. Steep pitched gable roof "
            "covered in warm terracotta-red wavy double-ribbed Frankfurt pan tiles (Frankfurter Pfanne), featuring one "
            "prominent red-brick chimney near the ridge and one rectangular skylight window on the south slope. Warm "
            "dark-brown wooden window frames, grey natural-stone base plinth, neat green garden hedge and grey stone "
            "driveway. Completely NO solar panels and NO trees shading the roof. Realistic documentary photography, "
            "no text or watermarks.",
        ),
        (
            p04,
            "Authentic handheld smartphone photo inside a 1974 German basement with painted pale cream-white concrete "
            "block walls and overhead basement lighting. Mounted openly on the wall is an outdated 1970s electrical "
            "meter board on a dark varnished wooden panel: clearly visible are one old black analogue Ferraris "
            "electricity meter with metallic spinning disc and mechanical counter wheels, six white porcelain round "
            "screw-in Diazed fuses, dated grey and black cables routed around the board, and zero modern DIN-rail "
            "circuit breakers, no surge protection, and zero spare meter bays. Sharp focus, realistic documentary photo.",
        ),
    ]
    with ThreadPoolExecutor(max_workers=2) as pool:
        futs = {pool.submit(generate_image, client, img_model, out, pr, True): out for out, pr in anchor_jobs}
        for fut in as_completed(futs):
            path, status = fut.result()
            print(f"  {path.relative_to(ROOT)}: {status}", flush=True)

    # Stage 2: Generate all coherent angles + follow-up HAK + spoken audio in parallel!
    print("\n[2/4] Generating coherent house angles, basement views, follow-up HAK, and spoken audio...", flush=True)
    coherent_jobs = [
        (
            staging / "02_roof_tile_damage.jpg",
            p01,
            "Authentic handheld smartphone close-up photo taken looking out from the rectangular skylight window of THIS "
            "EXACT SAME 1974 German house in the reference image, looking across the exact same warm terracotta-red wavy "
            "double-ribbed Frankfurt pan roof tiles (Frankfurter Pfanne) with the same red-brick chimney visible in the "
            "upper-left background against the same blue sky. Right in the foreground center of the frame, three roof "
            "tiles are visibly cracked, broken, and slipped with a large triangular corner piece missing, exposing the "
            "weathered wooden roof batten underneath. Sharp focus, sunny daylight, realistic site-visit photo, no text.",
        ),
        (
            staging / "03_rear_facade_scaffolding.jpg",
            p01,
            "Authentic handheld smartphone photo looking along the rear garden facade of THIS EXACT SAME 1974 warm pale "
            "cream-yellow stucco German detached house from the reference image (identical pale cream-yellow stucco, "
            "matching dark-brown wooden window frames, grey natural-stone base plinth, and terracotta-red Frankfurt pan "
            "roof eaves overhead). Shows a wide, flat, level grey paving-stone terrace and clear flat lawn strip over "
            "2.5 metres wide running straight along the house wall with zero bushes, stairs, or obstacles so scaffolding "
            "can easily stand. Same bright sunny afternoon light as the reference image.",
        ),
        (
            staging / "05_gas_boiler_and_tank.jpg",
            p04,
            "Authentic handheld smartphone photo taken in the utility room of THIS EXACT SAME 1974 German basement from "
            "the reference image (matching painted pale cream-white concrete block walls and cellar lighting). Shows a "
            "white floor-standing gas heating boiler next to a tall cylindrical white insulated 200-litre hot water "
            "storage tank, neat copper heating pipes, red expansion vessel, and a yellow-marked gas supply pipe. Sharp "
            "focus, realistic documentary photo.",
        ),
        (
            staging / "06_hp_outdoor_pad.jpg",
            p01,
            "Authentic handheld smartphone site-visit photo zoomed in on the planned heat pump outdoor unit spot right "
            "against the lower exterior side wall of THIS EXACT SAME 1974 warm pale cream-yellow stucco German house "
            "from the reference image (identical cream-yellow stucco wall, grey natural-stone plinth, dark-brown framed "
            "basement window). Shows a level rectangular grey gravel pad beside the basement window with a yellow "
            "folding wooden carpenter ruler opened out on the gravel marking the 1.5-metre footprint for the outdoor "
            "unit, opening onto a wide green side lawn with the nearest neighbouring house clearly ~12 metres away "
            "across the garden. Same bright sunny afternoon light as the reference image.",
        ),
        (
            demo_assets / "bergmann_hak_35a.jpg",
            p04,
            "Clear close-up handheld smartphone photo taken 2 metres away on THIS EXACT SAME painted pale cream-white "
            "concrete block basement wall from the reference image (identical wall texture, lighting, and vintage cellar "
            "feel). Mounted on the wall is an open grey plastic German house connection box (Hausanschlusskasten) "
            "showing three vertical porcelain NH knife-blade main fuses, a thick black underground grid cable entering "
            "cleanly from below, and a crisp white printed sticker inside the open cover clearly reading '3 x 35 A'. "
            "Sharp focus, realistic documentary photo.",
        ),
    ]

    with ThreadPoolExecutor(max_workers=6) as pool:
        futs = [pool.submit(generate_image, client, img_model, out, pr, True, ref) for out, ref, pr in coherent_jobs]
        futs.append(
            pool.submit(
                generate_dialogue_audio,
                api_key,
                tts_model,
                staging / "audio.wav",
                TRANSCRIPT,
                ("Charon", "Puck"),
                True,
            )
        )
        futs.append(
            pool.submit(
                generate_single_audio,
                api_key,
                tts_model,
                demo_assets / "bergmann_voice_note.wav",
                "Charon",
                VOICE_NOTE_TEXT,
                True,
            )
        )
        for fut in as_completed(futs):
            path, status = fut.result()
            print(f"  {path.relative_to(ROOT)}: {status}", flush=True)

    # Stage 3: Save directly editable visit into uploads/bergmann_showcase/
    print("\n[3/4] Writing editable visit record into uploads/bergmann_showcase/...", flush=True)
    if (store.UPLOAD_DIR / VISIT_ID).exists():
        store.delete_visit(VISIT_ID)
        state.forget_visit(VISIT_ID)

    ordered_photos = [
        staging / "01_house_south_roof.jpg",
        staging / "02_roof_tile_damage.jpg",
        staging / "03_rear_facade_scaffolding.jpg",
        staging / "04_meter_cabinet_old.jpg",
        staging / "05_gas_boiler_and_tank.jpg",
        staging / "06_hp_outdoor_pad.jpg",
    ]
    photo_files = [(p.name, p.read_bytes()) for p in ordered_photos]
    audio_path = staging / "audio.wav"
    audio_tuple = ("audio.wav", audio_path.read_bytes()) if audio_path.exists() else None

    visit = store.create_visit(
        title=TITLE,
        files=photo_files,
        transcript_raw=json.dumps(TRANSCRIPT, ensure_ascii=False),
        checklist="own",
        audio=audio_tuple,
        description=DESCRIPTION,
        visit_id=VISIT_ID,
    )
    print(f"  uploads/{visit.id}: {len(visit.photos)} photos, {len(visit.transcript)} segments, audio={'yes' if visit.audio_path else 'no'}", flush=True)

    # Stage 4: Run Gemini pipeline
    print("\n[4/4] Running Gemini extraction pipeline on bergmann_showcase...", flush=True)
    t0 = time.perf_counter()
    checklist = cl.load(visit.checklist)
    res = run_visit(visit, checklist, GeminiProvider(), reuse=False)
    store.save_result(res)
    dt = time.perf_counter() - t0
    zones = overview.zone_report(checklist, res)
    stage = overview.stage(zones, True, 0, False, 0)
    print(f"  Completed in {dt:.1f}s -> board stage: {stage}", flush=True)
    for pr in res.photos:
        print(f"  {pr.photo_id}: slots={pr.slots} findings={[f.code for f in pr.findings]} usable={pr.quality.usable}", flush=True)
    print("  Flags:", [f.code for f in res.flags], flush=True)
    for a in res.items.values():
        if a.status in ("conflict", "needs_human") or (a.status == "missing" and checklist.item(a.item_id) and checklist.item(a.item_id).required):
            print(f"  OPEN [{a.status}] {a.item_id}: val={a.value} note={a.note}", flush=True)


if __name__ == "__main__":
    main()
