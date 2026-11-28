# Site Visit Copilot

Reonic track, Big Berlin Hack, 28–29 November 2026.

An installer's consultant visits a home, takes photos and talks to the homeowner. This copilot takes the unsorted photos and the conversation and fills out the site-visit checklist: every answer with its evidence, photos sorted into the right slots, and flags for what is missing, contradictory or easy to overlook.

## Status

| Part | State |
|---|---|
| Checklist model, validation, cross-checking, flag rules, corrections, scoring | Working, covered by 27 offline tests |
| Web app: evidence per answer, conflict resolution, add photo, add note, scoreboard | Working |
| Six test visits with planted traps and expected answers | 43 photos, 21 planted traps |
| Gemini reading photos and transcripts | Working with `gemini-3.5-flash`. Five visits the prompts were tuned on: **217 of 219** checks. One held-out visit, run once with no tuning: **48 of 49**, all 5 traps caught |
| Gradium voice notes, ClickHouse storage, Vonage SMS, Aikido scan | Not started |

There is also an offline stand-in that answers from hand-written photo labels instead of a model. It tests the Python steps without credits and says nothing about model accuracy; the scoreboard labels its runs as such.

## How it works

Only steps 2 and 3 call a model. Everything that decides is plain Python.

```
photos + transcript + checklist
        │
 1. ingest       photos get neutral ids (P01, P02 …); file names and EXIF never reach a model
        │
 2. photos       one independent call per photo: which slot, usable or not,
        │        which checklist questions it visibly answers, which hazards it shows
 3. transcript   read without the photos: statements with a verbatim quote and segment number
        │
 4. validate     drop unknown items and options; look every quote up in the transcript,
        │        repair a wrong segment number, penalise a quote that is not there
 5. reconcile    per item: both sources agree → filled; they disagree → conflict;
        │        weak single source → please check; nothing → missing (never invented)
 6. flags        fixed rules over hazards and item statuses → list for the planner
```

- **Two independent sources.** Photos and conversation are read separately, so a disagreement is real information. The homeowner saying "the cabinet is fine" next to a photo of screw-in fuses becomes a conflict a person resolves with one click.
- **Models perceive, Python decides.** The hazard catalogue in `copilot/flags.py` feeds both the prompt and the rules, so they cannot drift apart.
- **Corrections are locked.** A field a person sets is never overwritten by a re-run or a new photo.
- **Adding a photo is incremental.** Only the new photo is read; the rest is reused.
- **Any checklist.** The pipeline is driven by `data/checklist.json` (blocks → segments → items of type Radio, Checkbox, Freetext, Image, Signature). Flags tied to an answer are declared in the checklist itself (`flags_when`).

## Testing

`visits/` holds complete fictional site visits where the right answers were decided in advance and traps were planted:

| Visit | Traps |
|---|---|
| Brandt | asbestos-suspect roof; homeowner says the meter cabinet is fine, photo shows screw-in fuses; connection box photo never taken |
| Keller | homeowner remembers a hot water tank and a 63 A fuse, photos show a combi boiler and a 35 A label; two unusable photos |
| Aydin | control: everything agrees, so no false alarms allowed |
| Vogel | listed building mentioned in passing; connection box cover stuck; cracked tile |
| Lang | "nothing on the roof" vs. photos of solar thermal collectors; scaffolding conflict; two required photos missing |
| Novak (held-out) | existing PV; tree shading the roof; old meter board; connection box photo missing; outdoor unit 4 m from the neighbour's garage |

Each run is scored on checklist answers, traps caught, flags raised, false alarms avoided, photos in the right slot, bad photos detected, and whether every answer has evidence that checks out.

```bash
.venv/bin/python -m pytest -q                 # offline tests, no network
.venv/bin/python -m evals.run --provider fake # scoreboard with the stand-in
.venv/bin/python -m evals.run                 # scoreboard with Gemini (needs a key)
```

## Setup

```bash
uv venv --python 3.13 .venv && uv pip install -p .venv/bin/python -r requirements.txt
cp .env.example .env            # add GEMINI_API_KEY
.venv/bin/python -m scripts.smoke
cd web && npm install && npm run build && cd ..
.venv/bin/uvicorn api:app --port 8000   # open http://localhost:8000
```

Without a Gemini key the app starts in offline stand-in mode.

### Photos

The test visits use the site-visit photos Reonic provided for this hackathon. They are not in this repository: Reonic's rules say to use the provided data only for this hackathon, and we have not yet asked whether publishing them is allowed. Put them in `reonic-challenge/images/` and the test visits find them by the short code in each file name. `data/photo_labels.json` holds our own labels for those photos.

## Layout

```
copilot/         checklist model, pipeline steps, flag rules, providers (gemini, fake)
evals/           scorer and eval runner
visits/          test visits: transcript, traps, expected answers
data/            checklist and photo labels
api.py           FastAPI app (also serves the built web app)
web/             React + Vite + Tailwind front end
tests/           offline tests
```

## What the first Gemini runs taught us

The first run scored 204 of 222. We read every miss before changing anything, and never changed an expected answer to match the model.
The prompts, hints and one reconciler rule were then adjusted against the first five visits, so their score is a tuned-on score. The sixth visit is the honest one: it was built from photos used nowhere else, its expected answers were written first, and it was run once.

| Miss | Cause | Fix |
|---|---|---|
| Outdoor photos landed in three slots at once | The prompt said "every slot it fits" | Ask for the one slot the photo was taken for |
| Photo said "<5 m to neighbours", homeowner had measured 12 m | The model measured to the fence | Hint: distance to a building, photo estimates get low confidence; reconciler: a weak hint is not a contradiction of a clear answer |
| "Scaffolding possible: Yes" from any street view | Over-eager inference | Hint: only a photo taken to show the ground along a facade counts |
| "Nothing on the roof" did not conflict with the collectors photo | Our checklist field mixed roof and wallbox, so the model rightly would not tick "None" | Split into "Solar already on the roof" and "Is there already a wallbox?" |
| Analogue meter reported on a clean visit | A gas meter in the background of the boiler photo | Answer only about a photo's main subject; hint: electricity meter only |

One attempted fix made things worse and was reverted: splitting photo quality into five separate checks flagged three good photos as unusable.

### Where it still fails

- Held-out visit: the roof tile type came back as a conflict instead of "Beaver tail". The copilot noticed that the overview photo and the close-up show different roofs. They do: we assembled that visit from photos of two houses, so this miss is in our test case.

- A meter close-up with flash glare over the display is judged usable. The meter type is readable; the reading is not.
- A close view of the corrugated roof is filed under "close-up of the roof covering" instead of "roof surfaces". Both are defensible; our label says surfaces.

## Known limitations

- Six visits and 43 photos is a small test set, and the photos are AI-generated. Scores vary by a check or two between uncached runs.
- The checklist is our own, built from the building blocks and example items in Reonic's CONTEXT.md; conditional blocks are not implemented.
- Distance estimates from a photo are rough; they are scored only where the conversation confirms them.
- No login yet; do not deploy it publicly with real customer data.

## Tools used

FastAPI, Pydantic, Pillow, google-genai (Gemini), React, Vite, Tailwind CSS, lucide-react, pytest. Built with Claude Code.
