# Site Visit Copilot — 2-Minute Live Demo Script

**Target:** 120 seconds sharp (Reonic track + Gemini / Gradium / Aikido side challenges).  
**Core message:** *Gemini perceives photos and speech independently; deterministic Python validates, reconciles, and flags — so the copilot never guesses and catches €3,000+ surprises before installation day.*

---

## Pre-Demo Setup (do this 5 minutes before going on stage)

1. Start the server:
   ```bash
   cd site-visit-copilot
   .venv/bin/uvicorn api:app --host 0.0.0.0 --port 8000
   ```
2. Open **two browser tabs** at `http://localhost:8000`:
   - **Tab 1 (Demo):** Open on the **Board** view, which shows our 5 original, directly editable Gemini-generated customer visits (`Hartmann`, `Neumann`, `Weber`, `Richter`, `Krause`) — each with matched Nano Banana 2.1 photos and multi-speaker Gemini TTS audio recordings (no "working copies" needed; benchmark fixtures stay cleanly in **Validation**).
   - **Tab 2 (Phone fallback):** Ready to paste the `/request/<token>` homeowner follow-up URL in case venue Wi-Fi blocks phone-to-laptop LAN traffic.
3. Ready-to-upload files are already generated in `site-visit-copilot/demo-assets/`:
   - `hartmann_hak_35a.jpg` (Hartmann's missing 3×35 A house connection box photo)
   - `weber_cable_route.jpg` (Weber's missing garage cable-route photo)
   - `hartmann_voice_note.wav` (spoken consultant voice memo for Gradium STT)
   - `new_visit_pack/` (3 photos + 2-speaker `baumann_visit.wav` for creating a brand-new visit live from audio)
4. Keep the **Validation** scoreboard cached (`runs/evals/latest_gemini.json`) so switching to it is instant.

---

## Beat-by-Beat Script (2:00 total)

### `0:00 – 0:15` · The Problem & The Board (15s)
**On screen:** **Board** view (`Decide` · `Gaps` · `Waiting` · `Ready`).

> "Installers don't lack demand — they lack capacity. Every site visit dumps messy basement photos and a 30-minute conversation onto a consultant. Miss one detail — an asbestos roof or a 1950s meter board — and you eat a €3,000 installation-day surprise or a €350 second visit.
>
> **Site Visit Copilot** reads unsorted photos and conversations independently with Gemini, then uses deterministic Python to reconcile them into Reonic's checklist — organized here by what needs human action next."

---

### `0:15 – 0:45` · Spatial House Overview, Hazards & Grounded Evidence (30s)
**Click:** Open **Hartmann** → **House & Issues** view.

> "Here is a visit mapped directly onto the home — roof, meter cabinet, heating, outdoor unit — with an upfront **estimated cost at risk** and the playable site-visit audio recording right in the transcript drawer.
>
> Look at two catches immediately:
> 1. On the **Roof**, Gemini spotted a grey corrugated fibre-cement workshop roof — **high-priority asbestos warning** — even though nobody mentioned it. *(Click roof / hazard to highlight the photo & bounding box.)*
> 2. At the **Meter Cabinet**, we have a **conflict**: the homeowner said *'the meter cabinet is fine and won't need replacing'* — exact verbatim quote verified in the transcript — while the photo shows a 1960s wooden board with round screw-in fuses."

**Click:** Resolve the conflict to **Yes (replacement needed)** in one click.

> "One click locks my decision — future photos or re-runs will never overwrite a human confirmation."

---

### `0:45 – 1:15` · Live Refine Loop: Gradium Voice Note + Homeowner Follow-Up (30s)
**Click:** **Voice note** button → record a 4-second note (or upload `demo-assets/hartmann_voice_note.wav`):  
*"Main fuse rating is 3 times 35 amps and the grid cable entry looks completely clean."* → Confirm & add.

> "On site, the consultant can drop a quick voice note via **Gradium speech-to-text**. We only run Gemini on the new segment, so the checklist updates incrementally in a few seconds."

**Click:** Missing **House connection box photo** → **Request** button (opens unified mobile follow-up link modal).  
*(Open the link in Tab 2 or send it to your phone and upload `demo-assets/hartmann_hak_35a.jpg` to show live status updating.)*

> "And for anything still missing — like the house connection box photo — one click generates a single mobile follow-up link for the homeowner. When they upload it, Gemini verifies the slot automatically and updates the checklist — avoiding a second visit."

---

### `1:15 – 1:35` · Any Reonic Checklist & Export (20s)
**Click:** Briefly switch to **Neumann** (Reonic 76-item checklist) or **Weber** (custom EV Wallbox & Battery checklist) and point to **Export Reonic JSON** (plus **+ New visit** with direct audio recording & auto-diarization).

> "This isn't hardcoded to one form. It runs Reonic's full **76-item, 18-photo-slot example checklist** on real 300-segment transcripts and exports keyed by Reonic's own item and part IDs — and it runs zero-shot on **any uploaded Reonic JSON**, like this custom EV Wallbox & Battery checklist with conditional sections that hide automatically when a heat pump isn't planned."

---

### `1:35 – 2:00` · Proof It Works, Honest Failures & Close (25s)
**Click:** **Scoreboard** view.

> "How do we know it works? We built an automated eval suite of **11 complete visits, 79 photos, and 44 planted traps** — including Reonic's transcripts, **two held-out visits** we never tuned on, and self-contained synthetic visits generated with **Gemini Nano Banana 2.1**.
>
> Across all 11 visits we pass **595 of 608 checks (97.9%)** — **198/198** grounded evidence checks with **zero invented answers**, **75/75** photo slots, **36/36** clean false-alarm checks, and **43/44** traps caught. And we openly track where it still fails: one harsh flash-glare meter close-up still slipped past as usable (`2/3` quality checks), and on our synthetic Schneider house the combi-boiler photo wasn't confident enough to override a spoken 300 L tank claim. Everything is hardened and scanned with **Aikido**.
>
> Less paperwork, fewer second visits, and no €3,000 surprises on installation day. Happy to take questions."

---

## Quick Q&A Cheat Sheet (for judges after the 2 minutes)

- **"How is this not just one giant prompt?"**  
  Two strictly separated perception passes (parallel per-photo Gemini vision with `box_2d`, and parallel per-block transcript extraction with verbatim quotes) → pure Python validation (drops invalid options and verifies every quote against the source transcript) → pure Python reconciliation (agree = filled, disagree = conflict, weak single source = please check, nothing = missing) → deterministic hazard catalogue (`flags.py`).
- **"How do you prevent hallucinations?"**  
  Every transcript claim must match an exact substring in the transcript (otherwise penalized/dropped), file names and EXIF are stripped before Gemini sees a photo (`P01`, `P02`...), and missing fields stay `missing` rather than guessed.
- **"What about privacy / security?"**  
  No Reonic data committed to git, API keys only in `.env`, uploads strictly validated (image decode, 15 MB / 60 MP decompression bomb guard, neutral IDs), `ffmpeg` locked to `-protocol_whitelist pipe`, security headers (`nosniff`, `X-Frame-Options: DENY`), scanned via Aikido + `pip-audit`/`npm audit`.
- **"What's the business impact?"**  
  Saves ~20–30 min of manual checklist paperwork per visit, avoids €250–€400 second site trips via the homeowner follow-up link loop, and surfaces €1,500–€4,500 installation-day risks (asbestos, screw-fuse cabinets, missing hot-water tanks) before the quote goes out.
