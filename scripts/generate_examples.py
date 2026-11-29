"""Generate matched, self-contained synthetic site-visit photos with Gemini Nano Banana 2.1.

    .venv/bin/python -m scripts.generate_examples
    .venv/bin/python -m scripts.generate_examples --visit v07_schneider_synthetic --force

Saves JPEGs directly into visits/<visit_id>/photos/ so those synthetic test visits run
end-to-end without needing Reonic's private image pack.
"""
from __future__ import annotations

import argparse
import io
import os
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path

from dotenv import load_dotenv
from google import genai
from google.genai import types
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_IMAGE_MODEL = "gemini-nano-banana-2.1"

SPECS: dict[str, list[tuple[str, str]]] = {
    "v07_schneider_synthetic": [
        (
            "syn07a_roof_overview.jpg",
            "Authentic handheld smartphone photo taken from the street on a bright afternoon of a 1978 cream-stucco "
            "German detached two-storey single-family house. Steep pitched roof covered in warm red clay beaver-tail "
            "roof tiles (Biberschwanz), with one red brick chimney and two rectangular skylights. No solar panels and "
            "no trees shading the roof. Natural daylight, realistic documentary photography, no text or watermarks.",
        ),
        (
            "syn07b_tile_damage.jpg",
            "Close-up handheld smartphone photo looking down from a roof window at overlapping warm red clay "
            "beaver-tail roof tiles (flat tiles with rounded fish-scale lower edges, German Biberschwanz). Right in "
            "the center of the frame, two tiles are visibly cracked and broken with a corner piece missing, exposing "
            "the wooden batten underneath. Sharp focus, realistic overcast daylight, no text or watermarks.",
        ),
        (
            "syn07c_meter_cabinet_old.jpg",
            "Handheld smartphone photo taken in a German basement of an outdated 1960s electrical meter board "
            "mounted on a dark varnished wooden panel against a whitewashed masonry wall, open view. Shows one old "
            "black analogue Ferraris electricity meter with a clearly visible metallic spinning disc and mechanical "
            "number wheels, next to six white ceramic round screw-in Diazed fuses, dated wiring, and no free meter "
            "space and no modern DIN-rail breakers. Realistic basement lighting, sharp focus, no text overlays.",
        ),
        (
            "syn07d_meter_glare.jpg",
            "Severely flawed, unusable handheld smartphone close-up photo of an electricity meter taken with harsh "
            "on-camera flash in a dark basement. A huge blinding white flash reflection completely washes out and "
            "obscures the meter display and numbers, combined with heavy camera-shake motion blur across the whole "
            "image and the blurry edge of a finger intruding in the top-right corner. Realistic accidental bad photo.",
        ),
        (
            "syn07e_combi_boiler.jpg",
            "Handheld smartphone photo of a small German basement utility room showing a compact white wall-hung "
            "gas condensing combi boiler mounted on a white tiled wall, with a yellow-marked gas supply pipe and "
            "copper heating pipes going straight down into the wall, plus a small red wall-mounted expansion vessel. "
            "There is NO hot water storage tank or standing cylinder anywhere in the room, only empty tiled floor "
            "beneath the boiler. Realistic basement lighting, sharp focus.",
        ),
        (
            "syn07f_hp_narrow_passage.jpg",
            "Handheld smartphone photo looking down a very narrow gravel side passage squeezed tightly between two "
            "German houses: on the left is a cream-stucco house wall with a basement window, and directly across just "
            "3 metres away on the right is the solid exterior wall and ground-floor window of the neighbouring house. "
            "Clearly a tight corridor under 4 metres wide between two buildings. Natural daylight, realistic photo.",
        ),
        (
            "syn07g_scaffolding_path.jpg",
            "Handheld smartphone photo taken along the rear facade of a 1978 cream-stucco German detached house, "
            "framing the wide, flat, level grey interlocking paving stone walkway and flat lawn strip (over 2.5 "
            "metres wide, completely clear of bushes, stairs, conservatories, or obstacles) running directly along "
            "the house wall where scaffolding can easily stand. Natural daylight, realistic photography.",
        ),
    ],
    "v08_weber_wallbox_custom": [
        (
            "syn08a_modern_cabinet.jpg",
            "Handheld smartphone photo of a modern white metal German electrical meter cabinet with its door wide "
            "open in a clean bright basement. Inside is one modern digital LCD electricity meter on the left, neat "
            "rows of modern white DIN-rail miniature circuit breakers and RCD switches, surge protection, and an "
            "empty spare meter bay on the right with plenty of free space. Sharp focus, even basement lighting.",
        ),
        (
            "syn08b_hak_50a.jpg",
            "Clear close-up handheld smartphone photo of an open grey plastic German house connection box "
            "(Hausanschlusskasten) mounted on a concrete basement wall, showing three vertical porcelain NH "
            "knife-blade main fuses with a thick black underground grid cable entering from below. A clean white "
            "printed sticker label inside the box clearly reads '3 x 50 A' in bold black print. Sharp focus.",
        ),
        (
            "syn08c_garage_wall.jpg",
            "Handheld smartphone photo inside a clean German single-car residential garage showing an empty smooth "
            "white-painted concrete side wall next to the front fender of a parked silver electric hatchback car. A "
            "small dark pencil X mark is drawn on the empty wall at chest height marking where a new EV wallbox "
            "charger will be mounted. No charger is installed yet. Realistic natural light from the open garage door.",
        ),
        (
            "syn08d_battery_wall.jpg",
            "Handheld smartphone photo of a clean dry German basement utility room showing a white painted concrete "
            "wall with an existing red-and-black wall-mounted solar PV inverter on the left, and a spacious empty "
            "clear wall and tiled floor space right next to it on the right where a home battery storage unit will "
            "stand. Realistic indoor basement lighting, sharp focus.",
        ),
        (
            "syn08e_roof_pv.jpg",
            "Handheld smartphone photo from the garden looking up at the south-facing dark grey tiled pitched roof "
            "of a modern German single-family house that already has a neat array of 20 dark blue-black photovoltaic "
            "solar PV modules with clearly visible silicon cell grids mounted on the roof. Natural daylight, clear "
            "realistic photography, no text or watermarks.",
        ),
    ],
}


def generate_one(client: genai.Client, model: str, out_path: Path, prompt: str, force: bool = False) -> tuple[Path, str]:
    if out_path.exists() and not force:
        return out_path, "skipped (exists)"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    resp = client.models.generate_content(
        model=model,
        contents=prompt,
        config=types.GenerateContentConfig(response_modalities=["IMAGE"]),
    )
    parts = [p for cand in (resp.candidates or []) for p in (cand.content.parts or []) if p.inline_data]
    if not parts:
        raise RuntimeError(f"No image returned for {out_path.name}")
    raw = parts[0].inline_data.data
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    img.thumbnail((1400, 1400))
    img.save(out_path, format="JPEG", quality=86, optimize=True)
    return out_path, f"generated ({out_path.stat().st_size // 1024} KB)"


def main() -> None:
    load_dotenv()
    ap = argparse.ArgumentParser()
    ap.add_argument("--visit", choices=sorted(SPECS), help="Generate photos for one visit only")
    ap.add_argument("--model", default=os.getenv("GEMINI_IMAGE_MODEL") or DEFAULT_IMAGE_MODEL)
    ap.add_argument("--force", action="store_true", help="Regenerate photos even if they already exist")
    ap.add_argument("--workers", type=int, default=4)
    args = ap.parse_args()

    api_key = os.getenv("GEMINI_API_KEY")
    if not api_key:
        raise SystemExit("GEMINI_API_KEY is not set in .env")
    client = genai.Client(api_key=api_key)

    selected = {args.visit: SPECS[args.visit]} if args.visit else SPECS
    jobs = [
        (ROOT / "visits" / vid / "photos" / filename, prompt)
        for vid, items in selected.items()
        for filename, prompt in items
    ]
    print(f"Generating {len(jobs)} photo(s) using {args.model}...")
    with ThreadPoolExecutor(max_workers=args.workers) as pool:
        futs = {pool.submit(generate_one, client, args.model, path, prompt, args.force): path for path, prompt in jobs}
        for fut in as_completed(futs):
            path, status = fut.result()
            print(f"  {path.relative_to(ROOT)}: {status}")


if __name__ == "__main__":
    main()
