"""Generate the single all-in-one stage demo visit: Lindner (1974 detached home).

    .venv/bin/python -m scripts.generate_showcase_demo                  # build what is missing, then run the pipeline
    .venv/bin/python -m scripts.generate_showcase_demo --regen rot      # regenerate one photo (house | rot | rear | passage | hak)
    .venv/bin/python -m scripts.generate_showcase_demo --skip-run       # stage photos and audio only

One visit that shows every feature in one place:

  roof          black beaver-tail roof (chimney + skylight for the house drawing); the homeowner says it is
                ready for panels, the close-up shows slipped tiles over rotten battens                    -> hazard
  access        clear rear facade                                                                        -> verified
  meter cabinet screw-fuse board vs. "the cabinet is fine"                                               -> conflict
                house connection box photo blurred, hand over the lens                                   -> missing photo + retake
  heating room  locked on the day, nothing photographed                                                  -> missing photo

The homeowner closes both gaps through one follow-up link: demo-assets/lindner_hak_35a.jpg (the same box,
sharp) and demo-assets/lindner_boiler_room.jpg.
  outdoor unit  3 m side passage between the house and the neighbour                                     -> hazard
  paperwork     owner, timeline, heritage and wishes all answered                                        -> verified

It is the same house as the Bergmann visit: the four photos that already work are copied from
runs/generated_assets/bergmann_showcase/, and the new ones are generated with those as reference
images, so every photo visibly belongs to one property. The Bergmann visit itself is not touched.
"""
from __future__ import annotations

import argparse
import json
import os
import shutil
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
from PIL import Image, ImageFilter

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

VISIT_ID = "lindner_showcase"
TITLE = "Lindner: 1974 family home — rotten roof battens, screw-fuse board & 3 m side passage"
DESCRIPTION = (
    "All-in-one demo visit, every photo from the same 1974 house: a black tiled roof the homeowner calls ready for "
    "panels while the close-up shows rotten battens, a homeowner "
    "who says the 1970s screw-fuse meter board is fine, a house connection box photo blurred by a hand over the lens, "
    "a heat pump spot in a 3 m passage to the neighbour's wall, and a locked heating room (boiler photo still missing)."
)

SOURCE = ROOT / "runs" / "generated_assets" / "bergmann_showcase"
STAGING = ROOT / "runs" / "generated_assets" / VISIT_ID
DEMO_ASSETS = ROOT / "demo-assets"

# photos that already work, copied unchanged (same pixels, so their cached readings are reused)
REUSED = {
    "01_house_south_roof.jpg": SOURCE / "01_house_south_roof.jpg",
    "02_roof_tile_damage.jpg": SOURCE / "02_roof_tile_damage.jpg",
    "03_rear_facade_scaffolding.jpg": SOURCE / "03_rear_facade_scaffolding.jpg",
    "04_meter_cabinet_old.jpg": SOURCE / "04_meter_cabinet_old.jpg",
}
# not part of the visit: what the homeowner sends back through the follow-up link during the demo
FOLLOW_UP = {
    "lindner_boiler_room.jpg": SOURCE / "05_gas_boiler_and_tank.jpg",
    "lindner_hak_35a.jpg": DEMO_ASSETS / "bergmann_hak_35a.jpg",
}

HOUSE = STAGING / "01_house_south_roof.jpg"  # the original red-roof photos stay as references
ROOF_CLOSE = STAGING / "02_roof_tile_damage.jpg"
REAR = STAGING / "03_rear_facade_scaffolding.jpg"
BOARD = STAGING / "04_meter_cabinet_old.jpg"
BLACK_HOUSE = STAGING / "01_house_black_roof.jpg"
BLACK_ROT = STAGING / "02_roof_rotten_battens.jpg"
BLACK_REAR = STAGING / "03_rear_facade_black_roof.jpg"
HAK_CLEAN = DEMO_ASSETS / "lindner_hak_35a.jpg"  # the sharp photo the homeowner sends back later
HAK_RAW = STAGING / "05_hak_raw.jpg"
HAK_BAD = STAGING / "05_hak_blurry.jpg"
PASSAGE = STAGING / "06_hp_side_passage.jpg"

BLACK_TILES = "matt anthracite-black (dark charcoal grey) beaver-tail clay tiles: the same flat tiles with rounded lower edges laid like fish scales, same rows and pattern, only the colour changed from red to anthracite black"
GENERATED: dict[str, tuple[Path, Path, str]] = {
    "house": (
        BLACK_HOUSE,
        HOUSE,
        "Edit of the reference photo: THIS EXACT SAME house, street, hedges, driveway, neighbours, sky and camera "
        "angle, pixel for pixel. The ONLY change: the whole main roof is now covered with " + BLACK_TILES + ". "
        "Keep the red-brick chimney, the single skylight, the cream-yellow stucco walls, the brown windows and the "
        "grey stone plinth exactly as they are. The neighbouring houses keep their own roofs. Realistic smartphone photo, no text.",
    ),
    "rot": (
        BLACK_ROT,
        ROOF_CLOSE,
        "Edit of the reference photo: THIS EXACT SAME view out of the open skylight window across the roof, same "
        "red-brick chimney, same sky, same dark wooden skylight frame in the foreground. The roof is now covered with "
        + BLACK_TILES + ". In the open patch next to the skylight several anthracite tiles have slipped and broken, "
        "and the timber underneath is clearly ROTTEN: the roof battens are dark brown to black, soft, split and "
        "crumbling, with fuzzy white fungal growth, green moss and wet water stains, one batten sagging and broken "
        "in the middle, and the underlay beneath is torn and stained. It must be obvious at a glance that the wood "
        "is decayed and that the roof cannot carry solar modules before it is renewed. Realistic smartphone photo, no text.",
    ),
    "rear": (
        BLACK_REAR,
        REAR,
        "Edit of the reference photo: THIS EXACT SAME rear view of the house, terrace, stone walkway, lawn, fence, "
        "garden table, hose and sky, same camera angle. The ONLY change: the roof of this house is now covered with "
        + BLACK_TILES + ". Keep the skylight. The neighbouring houses in the background keep their red roofs. "
        "Realistic smartphone photo, no text.",
    ),
    "hak": (
        HAK_RAW,
        HAK_CLEAN,
        "Accidental, badly failed handheld smartphone photo of THIS EXACT SAME open grey house connection box from "
        "the reference image (same three NH fuses, same cream-white painted brick basement wall, same rusty pipes "
        "along the ceiling). The photographer's own hand got in the way: big out-of-focus fingers and part of the "
        "palm cover the right half of the frame, completely hiding the open lid and the paper label on it. The camera "
        "moved while the picture was taken, so the whole image is smeared with heavy motion blur, and the on-camera "
        "flash throws a harsh white glare across the fuses. No text or number can be read anywhere. Realistic botched "
        "phone photo, no text overlays.",
    ),
    "passage": (
        PASSAGE,
        HOUSE,
        "Authentic handheld smartphone site-visit photo looking straight down a narrow gravel side passage squeezed "
        "between two houses. On the LEFT is the side wall of THIS EXACT SAME 1974 warm pale cream-yellow stucco "
        "German house from the reference image (identical cream-yellow stucco, grey natural-stone base plinth, one "
        "dark-brown framed basement window low in the wall, a grey downpipe). Directly opposite on the RIGHT, only "
        "about 3 metres away, stands the plain white rendered side wall of the NEIGHBOURING house with a "
        "ground-floor window, running parallel for the whole length of the passage. On the gravel against the left "
        "wall, next to the basement window, a yellow folding wooden carpenter ruler lies opened out, marking the "
        "footprint planned for a heat pump outdoor unit. Clearly a tight corridor between two buildings, far too "
        "narrow for a car. Same bright sunny afternoon light as the reference image, sharp focus, no text.",
    ),
}

ORDER = [
    BLACK_HOUSE.name,
    BLACK_ROT.name,
    BLACK_REAR.name,
    "04_meter_cabinet_old.jpg",
    HAK_BAD.name,
    PASSAGE.name,
]

TRANSCRIPT = [
    {"speaker": "Consultant", "start": "00:00", "text": "Good morning, Mr Lindner. Thanks for showing me around today. You want to put solar PV on the south roof and switch from your gas boiler to a heat pump?"},
    {"speaker": "Homeowner", "start": "00:10", "text": "Yes, exactly. We own the house since we bought it in 2004, it is not a listed building, and we would love to install in 2 to 3 months."},
    {"speaker": "Consultant", "start": "00:21", "text": "Do you already have any solar panels, solar thermal collectors, or an EV wallbox installed?"},
    {"speaker": "Homeowner", "start": "00:28", "text": "No, the roof has no solar on it at all yet and we do not have a wallbox either."},
    {"speaker": "Consultant", "start": "00:35", "text": "Looking up at the south roof I see black beaver-tail tiles, the red-brick chimney, and one skylight. I will also take a close-up of the tiles from the skylight window."},
    {"speaker": "Homeowner", "start": "00:46", "text": "Sure, go right ahead, but honestly the roof is in great shape. It is the original roof from 1974 and it is ready, you can put the panels on right away. Out back along the terrace there is a wide, flat stone walkway, so setting up scaffolding is no problem at all."},
    {"speaker": "Consultant", "start": "00:59", "text": "Great, I will photograph the rear facade for the scaffolding team. Now down here in the basement — what is the situation with the electrical meter cabinet? Do you think it needs replacing?"},
    {"speaker": "Homeowner", "start": "01:11", "text": "Oh, an electrician checked our cables a few years ago, so the meter cabinet is fine and definitely does not need replacing."},
    {"speaker": "Consultant", "start": "01:20", "text": "Understood — I will still photograph the open meter board for our electrical planner, plus the house connection box right next to it. And your heating is behind this door?"},
    {"speaker": "Homeowner", "start": "01:31", "text": "Yes, but that room is locked today and my son has the key. It is natural gas heating with a 200-litre hot water storage tank standing right beside the boiler."},
    {"speaker": "Consultant", "start": "01:45", "text": "No problem. I will send you a quick upload link, so you can take a photo of the boiler and the tank once the room is open. And where should the heat pump outdoor unit go?"},
    {"speaker": "Homeowner", "start": "01:56", "text": "In the gravel side passage between our house and the neighbour's house. I measured it with a tape yesterday — it is about 3 metres across to the neighbour's wall."},
    {"speaker": "Consultant", "start": "02:08", "text": "That is very close to the neighbouring building, so our planner will have to check the noise limits there. I will take a photo of the passage."},
]

VOICE_NOTE = DEMO_ASSETS / "lindner_voice_note.wav"
VOICE_NOTE_TEXT = (
    "Voice note for the Lindner visit. Mr Lindner just found last year's electrician report: "
    "the main fuse rating at the house connection is 3 times 35 amps."
)


def spoil(src: Path, out: Path) -> None:
    """Camera shake on top of what the image model produced, so nothing in the photo is readable on every run."""
    im = Image.open(src).convert("RGB")
    # the phone moved while the shutter was open: average copies shifted along a diagonal
    steps, acc = 18, None
    for k in range(steps):
        shifted = im.copy()
        shifted.paste(im, (k * 2 - steps, k - steps // 2))
        acc = shifted if acc is None else Image.blend(acc, shifted, 1.0 / (k + 1))
    acc.filter(ImageFilter.GaussianBlur(2.2)).save(out, format="JPEG", quality=84, optimize=True)


def main() -> None:
    load_dotenv(ROOT / ".env")
    ap = argparse.ArgumentParser()
    ap.add_argument("--regen", nargs="*", default=[], choices=sorted(GENERATED), help="Regenerate these photos even if they exist")
    ap.add_argument("--regen-audio", action="store_true", help="Regenerate the spoken recording and the voice note")
    ap.add_argument("--skip-run", action="store_true", help="Stage photos and audio only; do not create the visit")
    ap.add_argument("--fresh", action="store_true", help="Ignore cached Gemini readings when running the pipeline")
    args = ap.parse_args()

    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise SystemExit("GEMINI_API_KEY is not set in .env")
    STAGING.mkdir(parents=True, exist_ok=True)
    DEMO_ASSETS.mkdir(parents=True, exist_ok=True)
    # copied once and then kept: a later change to the Bergmann photos must not swap the house under this visit
    pending = {STAGING / n: s for n, s in REUSED.items()} | {DEMO_ASSETS / n: s for n, s in FOLLOW_UP.items()}
    pending = {dst: src for dst, src in pending.items() if not dst.exists()}
    for src in pending.values():
        if not src.exists():
            raise SystemExit(f"Missing {src.relative_to(ROOT)}: run scripts.generate_bergmann_demo once first.")

    ipv4 = httpx2.Client(transport=httpx2.HTTPTransport(local_address="0.0.0.0"), timeout=180.0)
    client = genai.Client(api_key=api_key, http_options=types.HttpOptions(httpx_client=ipv4))
    img_model = os.getenv("GEMINI_IMAGE_MODEL") or IMAGE_MODEL_PREFERENCE[0]
    tts_model = os.getenv("GEMINI_TTS_MODEL") or TTS_MODEL_PREFERENCE[0]

    print(f"[1/4] Photos that already work: {len(pending)} to copy, the rest already staged.", flush=True)
    for dst, src in pending.items():
        shutil.copy2(src, dst)
        print(f"  {dst.relative_to(ROOT)}", flush=True)

    print(f"[2/4] Generating new photos ({img_model}) and audio ({tts_model})...", flush=True)
    with ThreadPoolExecutor(max_workers=5) as pool:
        futs = [
            pool.submit(generate_image, client, img_model, out, prompt, key in args.regen, ref)
            for key, (out, ref, prompt) in GENERATED.items()
        ]
        futs.append(pool.submit(generate_dialogue_audio, api_key, tts_model, STAGING / "audio.wav", TRANSCRIPT,
                                ("Charon", "Puck"), args.regen_audio))
        futs.append(pool.submit(generate_single_audio, api_key, tts_model, VOICE_NOTE, "Charon", VOICE_NOTE_TEXT,
                                args.regen_audio))
        for fut in as_completed(futs):
            try:
                path, status = fut.result()
                print(f"  {path.relative_to(ROOT)}: {status}", flush=True)
            except Exception as e:  # one failed asset must not lose the others
                print(f"  [failed] {e}", flush=True)
    if not all(p.exists() for p in (HAK_RAW, PASSAGE, BLACK_HOUSE, BLACK_ROT, BLACK_REAR)):
        raise SystemExit("A required photo is missing; run again.")
    spoil(HAK_RAW, HAK_BAD)
    print(f"  {HAK_BAD.relative_to(ROOT)}: camera shake added", flush=True)

    if args.skip_run:
        return

    print(f"[3/4] Writing uploads/{VISIT_ID}/ ...", flush=True)
    if (store.UPLOAD_DIR / VISIT_ID).exists():
        store.delete_visit(VISIT_ID)
        state.forget_visit(VISIT_ID)
    audio_path = STAGING / "audio.wav"
    visit = store.create_visit(
        title=TITLE,
        files=[(name, (STAGING / name).read_bytes()) for name in ORDER],
        transcript_raw=json.dumps(TRANSCRIPT, ensure_ascii=False),
        checklist="own",
        audio=("audio.wav", audio_path.read_bytes()) if audio_path.exists() else None,
        description=DESCRIPTION,
        visit_id=VISIT_ID,
    )
    print(f"  {len(visit.photos)} photos, {len(visit.transcript)} segments, audio={'yes' if visit.audio_path else 'no'}", flush=True)

    print("[4/4] Running the pipeline...", flush=True)
    t0 = time.perf_counter()
    checklist = cl.load(visit.checklist)
    res = run_visit(visit, checklist, GeminiProvider(), reuse=not args.fresh)
    store.save_result(res)
    zones = overview.zone_report(checklist, res)
    print(f"  {time.perf_counter() - t0:.1f}s -> board column: {overview.stage(zones, True, 0, False, overview.unread(res))}", flush=True)
    for pr in res.photos:
        print(f"  {pr.photo_id}: slots={pr.slots} hazards={[f.code for f in pr.findings]} usable={pr.quality.usable} {pr.quality.issues}", flush=True)
    for z in zones:
        print(f"  zone {z['label']:<22} {z['state']:<9} ok={z['ok']} conflict={z['conflict']} check={z['review']} "
              f"missing={z['missing']} hazards={[h['code'] for h in z['hazards']]}", flush=True)
    print("  flags:", [f.code for f in res.flags], flush=True)
    print("  house:", overview.house_profile(checklist, res)["traits"], flush=True)
    for a in res.items.values():
        item = checklist.item(a.item_id)
        if a.status in ("conflict", "needs_human") or (a.status == "missing" and item and item.required):
            print(f"  OPEN [{a.status}] {a.item_id}: {a.value} | {a.note}", flush=True)


if __name__ == "__main__":
    main()
