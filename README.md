# Site Visit Copilot

Reonic track, Big Berlin Hack, 28–29 November 2026.

An installer's consultant visits a home, takes photos and talks to the homeowner. This copilot takes the unsorted photos and the conversation and fills out the site-visit checklist: every answer with its evidence (exact transcript quotes and photo bounding boxes), photos sorted into the right slots, and flags for what is missing, contradictory or easy to overlook.

- **2-minute demo script:** [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md)
- **Pitch deck:** [docs/PITCH_DECK.md](docs/PITCH_DECK.md) · printable slides: [docs/pitch-deck.html](docs/pitch-deck.html)

## Status

| Part | State |
|---|---|
| Reonic's example checklist (76 items, 18 photo slots) | Loaded from Reonic's own format; results export keyed by Reonic's item and part ids |
| Any custom Reonic checklist (`POST /api/checklists` + bundled `wallbox_battery.json`) | Working zero-shot, including `conditionalAction` show/hide branches |
| Reonic's provided transcripts (fictional, ~300 segments each) | Read by Gemini in parallel per checklist block (~30 s); every quote verified verbatim |
| Photos and conversation read by Gemini (`gemini-3.5-flash`) | Working, with live SSE run stream and 2D bounding boxes (`box_2d`) on photo evidence and hazards |
| Self-contained original visits (`scripts/generate_records.py`) | Working: 5 complete directly editable visits (`Hartmann`, `Neumann`, `Weber`, `Richter`, `Krause`) with matched Gemini Nano Banana 2.1 photos and multi-speaker Gemini TTS audio recordings — no working copies needed |
| Audio-first `+ New visit` & Gradium voice notes | Working: upload or record full site-visit audio (auto-diarised by Gemini audio + playable in the transcript drawer), or drop quick on-site voice notes via Gradium STT (~5 s to transcribe, ~7 s incremental checklist update) |
| Spatial 3D house overview, board of visits, chat thread, Euro risk estimates | Working: board stage, parametric house profile, zone states and estimated cost at risk are derived deterministically from the reconciled checklist |
| Unified homeowner follow-up link (`/request/{token}`) | Working: one mobile form for missing photos **and** missing questions; requested photos are verified against the target slot and marked "please check" on mismatch. The link is shared as a ready email draft (recipient, subject and body pre-filled; the recipient is a placeholder `familie.<name>@example.com` address because the homeowners are fictional, and can be changed in the dialog; opened in the consultant's own mail app or Gmail) or as a WhatsApp / SMS message; the app itself sends nothing |
| Offline test suite & frontend build | 57 pytest tests passing; TypeScript + Vite production build green |
| Aikido security scanning | Connected to GitHub. Resolved all 6 Aikido Python SCA alerts (2 Critical: `starlette`, `pillow`; 1 High: `python-multipart`; 3 Medium: `pytest`, `python-dotenv`, `pydantic`) by pinning exact patched versions in `requirements.txt`, plus upload hardening, ffmpeg pipe whitelist, decompression bomb guard, size limits, and security headers (`npm audit` and `pip-audit` clean) |
| Tavily guidance on flagged hazards (`copilot/research.py`) | Working: each planner flag has a "guidance" box that runs a live Tavily search for the relevant German rule (TRGS 519 asbestos, VDE-AR-N 4100 meter cabinets, §14a EnWG) and shows the answer with cited sources; results are cached for 24 h |
| ClickHouse storage, Vonage SMS | Not started (intentionally kept out of scope to keep the core pipeline reliable) |

## Results

Eleven complete test visits, **79 photos**, **44 planted traps** (`runs/evals/latest_gemini.json`):

| Test set | Checks passed | Traps caught |
|---|---|---|
| Reonic checklist + Reonic transcripts 1 & 2 (prompts tuned on these) | **170 / 172** | **10 / 10** |
| Reonic checklist + Reonic transcript 3 (**held-out**, run once) | **61 / 64** | **2 / 2** |
| Own short checklist, 5 visits (`v01`–`v05`, prompts tuned on these) | **217 / 219** | **16 / 16** |
| Own short checklist, 1 visit (**held-out**, `v06`) | **47 / 49** | **5 / 5** |
| Synthetic Nano Banana 2.1 visit on own checklist (`v07_schneider_synthetic`) | **53 / 57** | **6 / 7** |
| Synthetic Nano Banana 2.1 visit on custom Reonic `electricalOffer` checklist (`v08_weber_wallbox_custom`) | **47 / 47** | **4 / 4** |
| **Total (11 visits)** | **595 / 608 (97.9%)** | **43 / 44 (97.7%)** |

Breakdown by check type:
- **Evidence grounded:** `198 / 198` (100% — every checked answer cites a quote that exists in the transcript or a photo; this measures grounding, the *Checklist items* row measures correctness)
- **Photo slot sorting:** `75 / 75` (100%)
- **False alarms avoided:** `36 / 36` (100%)
- **Flags caught:** `40 / 41` (97.6%)
- **Checklist items:** `201 / 211` (95.3%)
- **Photo quality checks:** `2 / 3`

The held-out rows (`r3_hoffmann_held_out`, `v06_held_out`) and the two synthetic visits (`v07`, `v08`) are the honest measure: expected answers were written before Gemini saw them and nothing was tuned on them afterwards. Scores move by a check or two between uncached runs.

Expected answers for Reonic's transcripts were written by a second model (Claude) reading each transcript without seeing Gemini's output; every answer cites a segment and a verbatim quote. The code check in `scripts/build_reonic_visits.py` proves each quote exists, and ten of the labels were hand-audited against the surrounding conversation: all ten were correct.

One scoring rule was added after the first run on transcript 1: the checklist asks some questions twice (under PV registration and under heat pump registration), and an answer in either section counts.

## How it works

Only steps 2 and 3 call a model. Everything that decides is plain Python.

```
photos + transcript (+ Gradium voice notes) + any Reonic checklist
        │
 1. ingest       photos get neutral ids (P01, P02 …); file names and EXIF never reach a model
        │
 2. photos       one independent Gemini call per photo (parallel): slot, usable/blur/glare/finger,
        │        visibly answered questions, hazards, and 2D bounding boxes (box_2d)
 3. transcript   read without the photos, one focused Gemini call per checklist block + hazards:
        │        statements with verbatim quote and segment number
        │
 4. validate     drop unknown fields/options; verify every quote in the transcript,
        │        repair wrong segment numbers, penalise missing quotes
 5. reconcile    per field: agree → filled; disagree → conflict; weak single source → please check;
        │        nothing → missing (never invented); evaluate conditionalAction show/hide rules
 6. flags        deterministic rules over hazards and field statuses → planner flags + € risk range
```

- **Two independent sources.** Photos and conversation are read separately, so a disagreement is real information. A homeowner saying *"the cabinet is fine"* next to a photo of screw-in fuses becomes a conflict a person resolves with one click.
- **Models perceive, Python decides.** The hazard catalogue in `copilot/flags.py` feeds both the prompts and the deterministic rules (plus Euro cost-at-risk ranges), so they cannot drift apart.
- **People change their minds.** Statements are kept in spoken order and the last clear one wins (*"ASAP"* early in the visit → *"in 2–3 months"* after discussing price).
- **Corrections are locked.** A field a person sets is never overwritten by a re-run, voice note, or new photo.
- **Incremental updates.** Adding a photo or Gradium voice note reads only the new photo or new segment and reuses the rest.
- **Any checklist.** `copilot/reonic.py` adapts Reonic's JSON format (including `conditionalAction` rules) into the internal model, showing models readable names instead of UUIDs and exporting back to Reonic's original IDs. `data/reonic_overlay.json` adds domain recognition hints for Reonic's default template; uploaded custom checklists (like `data/checklists/wallbox_battery.json`) work zero-shot without any overlay.

## Test visits

| Visit | Checklist | What it tests |
|---|---|---|
| **Becker** (`r1_becker`) | Reonic (76 items) | Transcript 1 (~300 segments). Homeowner guesses tile type wrong and is corrected; timing changes mid-visit; old meter cabinet; boiler nameplate never photographed |
| **Fischer** (`r2_fischer`) | Reonic (76 items) | Transcript 2, 4 speakers. Couple disagree about existing PV; guessed distance corrected by measurement; voice from a video not mistaken for the customer |
| **Hoffmann** (`r3_hoffmann_held_out`, **held-out**) | Reonic (76 items) | Transcript 3. Outdoor unit 3.60 m from neighbour; solar thermal on the roof |
| **Brandt, Keller, Aydin, Vogel, Lang** (`v01`–`v05`) | own | Asbestos workshop roof, misremembered hot water & fuse, unusable photo, listed building, clean control visit with zero false alarms |
| **Novak** (`v06_held_out`, **held-out**) | own | Existing PV, tree shading, old meter board |
| **Schneider** (`v07_schneider_synthetic`) | own | **Self-contained synthetic visit** (7 Gemini Nano Banana 2.1 photos of one 1978 house): screw-fuse cabinet conflict, combi boiler vs. claimed 300 L tank, cracked beaver-tail tiles, flash-glare/blur/finger bad photo, 3.2 m neighbour passage, missing HAK photo |
| **Weber** (`v08_weber_wallbox_custom`) | `wallbox_battery` (custom Reonic JSON) | **Self-contained synthetic visit** (5 Gemini Nano Banana 2.1 photos): zero-shot custom `electricalOffer` checklist with `conditionalAction` hiding Heat Pump section when HP = No and unlocking Existing PV details when PV = Yes |

```bash
.venv/bin/python -m pytest -q                 # 57 offline tests, no network
.venv/bin/python -m evals.run                 # all 11 test visits through Gemini
.venv/bin/python -m evals.run --provider fake # offline stand-in: tests the Python steps only
```

The offline stand-in answers from hand-written labels instead of a model. It says nothing about model accuracy and the scoreboard labels its runs accordingly.

## What the Gemini runs taught us

We read every miss before changing anything and never changed an expected answer to match the model.

| Miss | Cause | Fix |
|---|---|---|
| Outdoor photos landed in three slots at once | The prompt said "every slot it fits" | Ask for the one slot the photo was taken for |
| Photo said "< 5 m to neighbours", homeowner had measured 12 m | The model measured to the fence | Hint: distance to a building; a weak hint is not a contradiction of a clear answer |
| "Scaffolding possible: Yes" from any street view | Over-eager inference | Only a photo taken to show the ground along a facade counts |
| Analogue meter reported on a clean visit | A gas meter in the background of the boiler photo | Answer only about a photo's main subject |
| Meter number and date of birth found in one run, skipped in the next | 39 questions over 324 segments in a single call | One call per checklist block, in parallel: steadier recall, same latency |
| "No hot water tank" flagged although a tank was confirmed | One photo of a small heater in the attic | A hazard from one source is dropped when the reconciled answer contradicts it |

One attempted fix made things worse and was reverted: splitting photo quality into five separate checks flagged three good photos as unusable.

### Where it still fails

- **Synthetic visit `v07` (Schneider):** Homeowner claims a 300 L hot water tank while the photo shows a wall-hung combi boiler with no tank beneath it — Gemini saw the combi boiler but did not emit a high-confidence `Instantaneous water heater` observation to force a conflict, so the spoken claim stayed `filled` instead of `conflict`. Also flagged a scaffolding conflict on a clear walkway photo.
- **Held-out transcript 3 (Hoffmann):** "Other customer wishes" was left empty although stated, and tile type / meter cabinet came back as conflicts because the test case paired transcript 3 with unrelated photos from the pool (the copilot surfaced a real mismatch).
- **Glare close-up (`v02`):** One meter close-up with flash glare over the display is still judged usable (`2/3` quality checks overall — `v07`'s harsher glare+blur+finger photo *is* caught).
- **Boiler fuel ambiguity (`v01`):** One boiler photo is read as gas although our label says oil (a yellow pipe leads to the burner).

## Setup

```bash
uv venv --python 3.13 .venv && uv pip install -p .venv/bin/python -r requirements.txt
cp .env.example .env            # add GEMINI_API_KEY and GRADIUM_API_KEY
.venv/bin/python -m scripts.smoke
cd web && npm install && npm run build && cd ..
.venv/bin/uvicorn api:app --port 8000   # open http://localhost:8000
# to let a phone on the same network open the homeowner upload link, add: --host 0.0.0.0
```

Voice notes need `ffmpeg` on the server. Without a Gemini key the app starts in offline stand-in mode.

### Data & images

- **Reonic's provided pack** (photos, example checklist, transcripts) is **not committed** to this repository in accordance with the hackathon rule to use provided data only for the event. Place photos in `reonic-challenge/images/` and the checklist/transcripts in `reonic-challenge/provided/`, then run `python -m scripts.build_reonic_visits`.
- **The five demo visits on the Board** (`Hartmann`, `Neumann`, `Weber`, `Richter`, `Krause`) are generated locally, not committed: run `.venv/bin/python -m scripts.generate_records` (needs `GEMINI_API_KEY`; creates photos, multi-speaker audio and the `demo-assets/` files, then runs the pipeline).
- **Self-contained synthetic images** in `visits/v07_schneider_synthetic/photos/` and `visits/v08_weber_wallbox_custom/photos/` were **100% AI-generated by us** using Gemini (`scripts/generate_examples.py`, Nano Banana 2.1). No public stock or real-home photos are used. Anyone cloning the repository can run `v07` and `v08` out of the box.

## Layout

```
copilot/         checklist model, Reonic adapter, pipeline steps, flag rules, house overview, voice, Tavily guidance, providers
data/            own checklist, Reonic overlay, bundled custom checklists (wallbox_battery.json), photo labels
docs/            pitch deck (PITCH_DECK.md, pitch-deck.html) and 2-minute demo script (DEMO_SCRIPT.md)
evals/           scorer and eval runner
visits/          test visits (v01–v06 on Reonic photos; v07–v08 self-contained synthetic visits)
scripts/         smoke test, demo visit generator, synthetic photo generator, transcript probe, voice check, Reonic visit builder
api.py           FastAPI app (SSE streaming, homeowner follow-up web form, serves built React app)
web/             React + Vite + Tailwind front end (Board, 3D House Overview, Checklist, Scoreboard)
tests/           57 offline unit and API tests
```

## Known limitations

- Eleven visits is still a small benchmark and all photos are AI-generated.
- Conditional blocks and items (`conditionalAction`) are evaluated in checklist order, so a condition pointing at a later item reads as "not filled".
- The 3D house diagram is a parametric schematic derived from the checklist, not a photogrammetric reconstruction of the customer's home.
- A 300-segment transcript takes ~30 s to read the first time; results are cached afterwards.
- No user login yet; do not deploy publicly with real customer data.

## Security

- API keys live only in `.env`, which is gitignored and never committed.
- Uploads: max 40 photos of 15 MB each, verified by PIL decoding, stored under neutral ids, decompression-bomb guarded at 60 MP.
- Voice notes: `ffmpeg` restricted to `-protocol_whitelist pipe` so crafted inputs cannot open local files or URLs.
- Text limits: notes 4,000 chars, transcripts 400,000 chars; custom checklist uploads capped at 2 MB.
- HTTP responses include `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, and `Permissions-Policy`.

## Tools used

**Partner technologies (4):**

| Partner | Where it runs |
|---|---|
| **Google DeepMind (Gemini)** | Core path: `gemini-3.5-flash` reads every photo and the transcript (`copilot/providers/gemini.py`); Nano Banana 2.1 and Gemini TTS generate the test and demo visits |
| **Gradium** | Speech-to-text for on-site voice notes (`copilot/voice.py`) |
| **Tavily** | Live, cited regulatory guidance for each flagged hazard (`copilot/research.py`, `POST /api/guidance`) |
| **Aikido** | Security scanning of this repository; all reported dependency alerts fixed |

**Frameworks and libraries:** FastAPI, Pydantic, Pillow, httpx, ffmpeg, React, Vite, Tailwind CSS, lucide-react, pytest.
