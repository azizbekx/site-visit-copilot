# Site Visit Copilot — 2-Minute Pitch + Live Demo Script

**Target:** 120 seconds sharp. **0:30 slides + 1:30 live demo on the Lindner visit** (Reonic track + Gemini / Gradium / Aikido side challenges).  
**Core message:** *Gemini perceives photos and speech independently; deterministic Python validates, reconciles, and flags — so the copilot never guesses and catches €3,000+ surprises before installation day.*

**Demo visit: Lindner.** One 1974 house, six photos, every catch in one place:

| Part of the house | What the copilot shows |
|---|---|
| Roof | Black beaver-tail roof. The homeowner says it is "ready, you can put the panels on right away"; the close-up shows slipped tiles over rotten battens → "Roof not ready for modules" warning |
| Building & access | Verified from the rear facade photo |
| Meter cabinet | Homeowner says "the meter cabinet is fine", photo shows a 1970s screw-fuse board → conflict; the house connection box photo is blurred with a hand over the lens → unusable, so that photo counts as missing |
| Heating room | Locked on the day → boiler photo missing; gas and hot water tank filled from the conversation |
| Outdoor unit | Heat pump spot in a 3 m side passage → too close to the neighbour |
| Customer & paperwork | Verified |

Backup visit if Lindner misbehaves: **Hartmann** (asbestos roof nobody mentioned, the same cabinet conflict, missing house connection box photo; assets `hartmann_voice_note.wav`, `hartmann_hak_35a.jpg`).

---

## Pre-Demo Setup (do this 5 minutes before going on stage)

1. Start the server:
   ```bash
   cd site-visit-copilot
   .venv/bin/uvicorn api:app --host 0.0.0.0 --port 8000
   ```
2. Reset Lindner to its starting state (a few seconds; do it after every rehearsal, and do not click in the app while it runs):
   ```bash
   .venv/bin/python -m scripts.generate_showcase_demo
   ```
   It must end with `board column: decide`, one conflict and two missing photos.
3. Open **one browser window** with three tabs, in this order:
   - **Tab 1 (Slides):** `docs/pitch-deck.html`, on the first slide.
   - **Tab 2 (Demo):** `http://localhost:8000` on the **Visits** board, Lindner one click away (top of **Needs decision**). Open Lindner once beforehand so photos and audio are cached, then go back to the board.
   - **Tab 3 (Phone fallback):** ready to paste the `/request/<token>` homeowner follow-up URL in case venue Wi-Fi blocks phone-to-laptop traffic.
4. In the file picker, pre-navigate to `site-visit-copilot/demo-assets/` so these are one click away:
   - `lindner_voice_note.wav` (consultant voice memo for Gradium STT)
   - `lindner_boiler_room.jpg` and `lindner_hak_35a.jpg` (the two photos the homeowner sends back)
5. Have a **backup screen recording** of the demo flow ready to play if the API or Wi-Fi fails.
6. Rehearse with a timer at least 3 times, resetting Lindner (step 2) after each run.

---

## Beat-by-Beat Script (2:00 total)

### `0:00 – 0:30` · Slides: Problem → Solution → Proof (30s)
**On screen:** Tab 1, pitch deck. Two or three slides at most.

*Use `docs/pipeline-showcase.html`: about 10 s per tab.*

> **01 Problem:** "Every site visit ends with 25 photos, a 30-minute conversation and a checklist typed by hand. Miss one thing and it costs you: a second trip for a missing photo, a €3,500 cabinet swap, an install day lost to an asbestos roof.
>
> **02 Solution:** Site Visit Copilot checks every visit in parallel: Gemini reads the photos, Gradium the voice notes, and a Python proof gate checks every answer. 97.9% on our evals, zero invented answers.
>
> **03 Pipeline:** Only step three is AI. Everything that validates, compares and flags is plain Python. Models perceive, Python decides. Let me show you a real visit."

**Click:** **Live Demo**.

**Click:** Switch to Tab 2.

---

### `0:30 – 0:38` · The Board → Lindner (8s)
**On screen:** **Visits** board (`Needs decision` · `Missing info` · `Waiting on homeowner` · `Ready to install`).

> "Every visit, sorted by what a person needs to do next. Here's the Lindner house."

**Click:** Open **Lindner** → **House** view.

---

### `0:38 – 0:53` · The House + the Roof Catch (15s)
**Click:** The **Roof** zone, then the tile close-up so the bounding box shows.

> "Six unsorted photos and a two-minute conversation, mapped onto the house — chimney and skylight included. Paperwork and access are done. On the roof, the homeowner told us it's ready for panels right away. Gemini found slipped tiles and rotten battens in the close-up: that roof gets renewed before a single module goes up."

---

### `0:53 – 1:13` · The Conflict, One Click, and a Bad Photo (20s)
**Click:** The **Meter cabinet** zone.

> "Here the two sources disagree. The homeowner said *'the meter cabinet is fine'* — a verified quote — but the photo shows a 1970s board with screw-in fuses. The copilot doesn't guess; it asks me."

**Click:** The conflict (**Compare**) → **Photo: Yes — use this**.

> "One click, and it's locked — no re-run will ever overwrite my decision."

**Click:** Photo **P05** (the blurred one).

> "And the house connection box photo: blurred, hand over the lens. It's marked unusable and counts as evidence for nothing, so the copilot treats that photo as missing."

**Click:** Close the photo.

---

### `1:13 – 1:23` · The Narrow Passage (10s)
**Click:** The **Outdoor unit** zone.

> "The heat pump is planned in a side passage, right across from the neighbour's window. Gemini sees less than five metres in the photo, the homeowner measured three. Two sources, one answer: too close. The live noise guideline says more than that, so the planner picks a quieter unit or another spot before the quote."

*(The noise-rules box is a live web search: point at the 4.6 m figure only if it shows up.)*

---

### `1:23 – 1:43` · Live Update: Gradium Voice Note (20s)
**Click:** **Voice note** → **Upload audio** → `demo-assets/lindner_voice_note.wav` → **Apply to checklist**.  
*(Talk while it runs: about 6 s to transcribe and a few more to update. The transcript may spell the name "Linder"; leave it. If nothing has happened after ~10 s, say "it'll land in a moment" and move on to the next beat.)*

> "Back in the car, the consultant drops a voice note — transcribed by **Gradium**. We only re-read the new sentence, so the checklist updates in seconds: main fuse 3 × 35 amps, filled in with its quote."

---

### `1:43 – 2:00` · Homeowner Follow-Up + Close (17s)
**Click:** The **Heating room** zone → **Ask Lindner for all 2 missing items in 1 form** (or **Ask homeowner (2 missing)** at the bottom).

> "The heating room was locked, so the boiler photo is missing, and the connection box photo was unusable. Both go to the homeowner as one mobile link, and Gemini checks what comes back. No second visit.
>
> Less paperwork, fewer second visits, no €3,000 surprises on installation day. Thank you."

*(Only if time is left or a judge asks: open the link in Tab 3 and upload `lindner_hak_35a.jpg` (the same connection box, sharp) and `lindner_boiler_room.jpg`. Both slots fill and the Lindner card moves to **Ready to install**. The "Retake photo P05" note stays on the blurred photo itself; it does not hold the card back.)*

---

### If you are running late

Drop the voice note beat (`1:23 – 1:43`) first; the homeowner link still closes the story. Drop the narrow passage second. Never drop the conflict.

### What happens to the Lindner card as you go

`Needs decision` → resolve the conflict → `Missing info` → create the homeowner link → `Waiting on homeowner` → both photos uploaded → `Ready to install`.

---

## Cut From the Stage Demo (keep for Q&A)

These are real features, but they don't fit in 1:30. Show them only if a judge asks:

- **Asbestos catch:** open **Hartmann** → **Roof**: a fibre-cement workshop roof flagged as suspected asbestos that nobody mentioned in the conversation.
- **Any Reonic checklist:** switch to **Neumann** (Reonic's 76-item, 18-photo-slot checklist) or **Weber** (custom EV Wallbox & Battery checklist with conditional sections) and **Export Reonic JSON**.
- **+ New visit from audio:** `demo-assets/new_visit_pack/` (3 photos + 2-speaker `baumann_visit.wav`, auto-diarised).
- **Scoreboard view:** 11 visits, 79 photos, 44 planted traps; 595/608 checks (97.9%), 198/198 grounded evidence, 75/75 photo slots, 36/36 false alarms avoided, 43/44 traps caught. Honest failures: one flash-glare meter close-up passed as usable (2/3 quality checks), and the Schneider combi-boiler photo didn't override a spoken 300 L tank claim.
- **Tavily guidance** on flagged hazards and **Aikido** security scanning.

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
