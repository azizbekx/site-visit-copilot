# Site Visit Copilot

Reonic track, Big Berlin Hack, 28–29 November 2026.

An installer's consultant visits a home, takes photos and talks to the homeowner. This copilot takes the unsorted photos and the conversation and fills out the site-visit checklist: every answer with its evidence, photos sorted into the right slots, and flags for what is missing, contradictory or easy to overlook.

## Status

| Part | State |
|---|---|
| Reonic's example checklist (76 items, 18 photo slots) | Loaded from Reonic's own format; results export keyed by Reonic's item and part ids |
| Reonic's provided transcripts (fictional, about 300 segments each) | Read by Gemini in about 30 s; every quote is checked against the transcript |
| Photos and conversation read by Gemini (`gemini-3.5-flash`) | Working |
| Voice notes with Gradium speech-to-text | Working: record or upload, check the text, add it to the visit. About 5 s to transcribe and 7 s to update the checklist, because only the new segment is read |
| Evidence per answer, conflict resolution, add photo, add note, scoreboard | Working |
| Board of visits, house diagram by area, homeowner photo request by link or QR code | Working: a visit's column and each area's state are worked out from its checklist. A requested photo is filed under the slot it was asked for, and is marked "please check" when the model does not recognise it there |
| Offline tests | 48 |
| Aikido security scanning | Connected to the GitHub repository. Before its first report we also ran `npm audit` and `pip-audit` (no known vulnerabilities) and searched the git history for secrets (none) |
| ClickHouse storage, Vonage SMS | Not started |

## Results

Nine complete test visits, 67 photos, 33 planted traps.

| Test set | Checks passed | Traps caught |
|---|---|---|
| Reonic checklist + Reonic transcripts 1 and 2 (prompts tuned on these) | 173 of 174 | 10 of 10 |
| Reonic checklist + Reonic transcript 3 (**held-out**, run once) | 61 of 64 | 2 of 2 |
| Our own short checklist, five visits (prompts tuned on these) | 217 of 219 | 16 of 16 |
| Our own short checklist, one visit (**held-out**) | 47 of 49 | 5 of 5 |

The held-out rows are the honest ones: their expected answers were written before the model saw them and nothing was tuned on them afterwards. Scores move by a check or two between uncached runs.

Expected answers for Reonic's transcripts were written by a second model (Claude) reading each transcript without seeing Gemini's output; every answer cites a segment and a verbatim quote. The code check in `scripts/build_reonic_visits.py` proves each quote exists, not that the answer is right, so we also read ten of the labels by hand against the surrounding conversation: all ten were correct.

One scoring rule was added after the first run on transcript 1: the checklist asks some questions twice (under PV registration and under heat pump registration), and an answer in either section counts.

## How it works

Only steps 2 and 3 call a model. Everything that decides is plain Python.

```
photos + transcript (+ voice notes) + checklist
        │
 1. ingest       photos get neutral ids (P01, P02 …); file names and EXIF never reach a model
        │
 2. photos       one independent call per photo: which slot, usable or not,
        │        which checklist questions it visibly answers, which hazards it shows
 3. transcript   read without the photos, one focused call per checklist block plus one for hazards:
        │        statements with a verbatim quote and segment number
        │
 4. validate     drop unknown fields and options; look every quote up in the transcript,
        │        repair a wrong segment number, penalise a quote that is not there
 5. reconcile    per field: sources agree → filled; they disagree → conflict;
        │        weak single source → please check; nothing → missing (never invented)
 6. flags        fixed rules over hazards and field statuses → list for the planner
```

- **Two independent sources.** Photos and conversation are read separately, so a disagreement is real information. A homeowner saying "the cabinet is fine" next to a photo of screw-in fuses becomes a conflict a person resolves with one click.
- **Models perceive, Python decides.** The hazard catalogue in `copilot/flags.py` feeds both the prompt and the rules, so they cannot drift apart.
- **People change their minds.** Statements are kept in spoken order and the last clear one wins: "as soon as possible" early in the visit, "not before next year" after the price talk.
- **Corrections are locked.** A field a person sets is never overwritten by a re-run or a new photo.
- **Adding a photo or a note is incremental.** Only the new photo or the new segment is read; the rest is reused.
- **Any checklist.** `copilot/reonic.py` converts Reonic's format into the internal model: every upload slot becomes its own field, and models are shown short readable names instead of UUIDs. `data/reonic_overlay.json` adds what a checklist does not say about itself: recognition hints, which questions a photo can answer, and which answers raise a planner flag.

## Test visits

| Visit | Checklist | What it tests |
|---|---|---|
| Becker | Reonic | Transcript 1. Homeowner guesses the tile type wrong and is corrected; timing changes mid-conversation; old meter cabinet; boiler nameplate never photographed |
| Fischer | Reonic | Transcript 2, four speakers. Couple disagree about existing PV; a guessed distance is corrected by a measurement; a voice from a video must not be taken for the customer |
| Hoffmann (held-out) | Reonic | Transcript 3. Outdoor unit 3.60 m from the neighbour; solar thermal on the roof |
| Brandt, Keller, Aydin, Vogel, Lang | own | Asbestos roof, misremembered hot water and fuse, unusable photos, listed building, a clean control visit with no false alarms |
| Novak (held-out) | own | Existing PV, tree shading, old meter board |

```bash
.venv/bin/python -m pytest -q                 # offline tests, no network
.venv/bin/python -m evals.run                 # all test visits through Gemini
.venv/bin/python -m evals.run --provider fake # offline stand-in: tests the Python steps only
```

The offline stand-in answers from hand-written labels instead of a model. It says nothing about model accuracy and the scoreboard labels its runs as such.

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

- Held-out transcript 3: "Other customer wishes" was left empty although the customer stated some.
- Held-out transcript 3: tile type and meter cabinet replacement came back as conflicts. The photos we paired with that transcript show a different roof and an older cabinet than the conversation describes, so the copilot reported a real disagreement in a test case we assembled from unrelated photos.
- A meter close-up with flash glare over the display is judged usable.
- An outside wall photo with the planned opening is also filed under "heat pump location".
- The same boiler photo is read as gas although our label says oil (a yellow pipe leads to the burner). Our own label may be the wrong one.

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

### Reonic's data

The photos, example checklist and transcripts Reonic provided are not in this repository: their rules say to use the data only for this hackathon, and we have not yet asked whether publishing it is allowed. Put the photos in `reonic-challenge/images/` and the checklist and transcripts in `reonic-challenge/provided/`, then run `python -m scripts.build_reonic_visits` (it also needs the transcript labels in `reonic-challenge/labels/`). Without them, the app runs on our own checklist and the visits in `visits/`, which still need the photos.

## Layout

```
copilot/         checklist model, Reonic adapter, pipeline steps, flag rules, voice, providers
evals/           scorer and eval runner
visits/          test visits on our own checklist
data/            our checklist, the Reonic overlay, photo labels
scripts/         smoke test, transcript probe, voice check, Reonic visit builder
api.py           FastAPI app (also serves the built web app)
web/             React + Vite + Tailwind front end
tests/           offline tests
```

## Known limitations

- Nine visits is a small test set and the photos are AI-generated.
- Conditional blocks and items (`conditionalAction`) are evaluated in checklist order, so a condition that points at a later item reads as "not filled". The example checklist has none.
- The house diagram is a schematic of a typical house, not the customer's home. Items are placed on it by keyword rules in `copilot/overview.py`; what fits nowhere is listed under "Customer & paperwork".
- A 300-segment transcript takes about 30 seconds to read the first time; results are cached afterwards.
- No login yet; do not deploy it publicly with real customer data. Anyone who can reach the server can start Gemini runs on its key.

## Security

- API keys live only in `.env`, which is never committed.
- Uploads: at most 40 photos of 15 MB each, image types only, checked by decoding, stored under neutral ids (never the uploaded file name). Images that would expand past 60 million pixels are refused.
- Voice notes: ffmpeg may read only the uploaded bytes (`-protocol_whitelist pipe`), so a crafted playlist cannot open local files or URLs.
- Text sent to the model is size-limited: notes 4,000 characters, transcripts 400,000.
- Responses carry `nosniff`, `X-Frame-Options: DENY` and a strict referrer policy.

## Tools used

Google Gemini (photo and transcript reading), Gradium (speech-to-text), Aikido (security scanning), FastAPI, Pydantic, Pillow, httpx, ffmpeg, React, Vite, Tailwind CSS, lucide-react, pytest. Built with Claude Code.
