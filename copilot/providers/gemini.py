"""Gemini does the two perception steps: read one photo, read the transcript.

Each photo is its own call, and the transcript is read without the photos, so the two sources
stay independent until reconcile.py compares them.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import time
from functools import lru_cache

from PIL import Image

from ..checklist import ROOT, Checklist
from ..flags import FINDINGS
from ..models import Evidence, Finding, Observation, Photo, PhotoReading, Quality, TranscriptReading, Visit

PROMPT_VERSION = "v4"
CACHE_DIR = ROOT / "runs" / "cache"
MAX_SIDE = 1536
# tried in order when GEMINI_MODEL is not set; `python -m scripts.smoke` lists what a key can use
MODEL_PREFERENCE = ("gemini-3.5-flash", "gemini-3-flash", "gemini-2.5-flash")

PHOTO_SYSTEM = (
    "You look at ONE photo taken by an installer's consultant during a site visit to a home in Germany, "
    "ahead of a solar (PV), battery or heat pump installation. Report only what is visible in this photo. "
    "Never guess and never use outside knowledge about the house. If something is not clearly visible, leave it out."
)

TRANSCRIPT_SYSTEM = (
    "You read the transcript of a conversation between an installer's consultant and a homeowner during a site visit. "
    "Extract only what was actually said. Every statement must cite one segment and quote it word for word. "
    "You do not see the photos; do not speculate about them."
)

PHOTO_SCHEMA = {
    "type": "object",
    "properties": {
        "description": {"type": "string"},
        "slots": {"type": "array", "items": {"type": "string"}},
        "quality": {
            "type": "object",
            "properties": {"usable": {"type": "boolean"}, "issues": {"type": "array", "items": {"type": "string"}}},
            "required": ["usable", "issues"],
        },
        "observations": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "item_id": {"type": "string"},
                    "values": {"type": "array", "items": {"type": "string"}},
                    "confidence": {"type": "number"},
                    "visible_evidence": {"type": "string"},
                },
                "required": ["item_id", "values", "confidence", "visible_evidence"],
            },
        },
        "findings": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"code": {"type": "string"}, "confidence": {"type": "number"}, "detail": {"type": "string"}},
                "required": ["code", "confidence", "detail"],
            },
        },
    },
    "required": ["description", "slots", "quality", "observations", "findings"],
}

TRANSCRIPT_SCHEMA = {
    "type": "object",
    "properties": {
        "statements": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "item_id": {"type": "string"},
                    "values": {"type": "array", "items": {"type": "string"}},
                    "segment": {"type": "integer"},
                    "quote": {"type": "string"},
                    "confidence": {"type": "number"},
                },
                "required": ["item_id", "values", "segment", "quote", "confidence"],
            },
        },
        "findings": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "code": {"type": "string"},
                    "segment": {"type": "integer"},
                    "quote": {"type": "string"},
                    "confidence": {"type": "number"},
                    "detail": {"type": "string"},
                },
                "required": ["code", "segment", "quote", "confidence", "detail"],
            },
        },
    },
    "required": ["statements", "findings"],
}


def _questions(checklist: Checklist) -> str:
    lines = []
    for it in checklist.of_type("Radio", "Checkbox", "Freetext"):
        if it.computed:
            continue
        kind = {"Radio": "pick one", "Checkbox": "pick all that apply", "Freetext": "short text"}[it.type]
        opts = f" Options: {' | '.join(it.options)}." if it.options else ""
        hint = f" Hint: {it.hint}" if it.hint else ""
        lines.append(f"- {it.id} ({kind}): {it.label}.{opts}{hint}")
    return "\n".join(lines)


def _hazards() -> str:
    return "\n".join(f"- {code}: {spec['look_for']}" for code, spec in FINDINGS.items())


def photo_prompt(checklist: Checklist) -> str:
    slots = "\n".join(f"- {it.id}: {it.label}.{' ' + it.hint if it.hint else ''}" for it in checklist.of_type("Image"))
    return f"""Describe the photo in one sentence, then fill in the fields.

PHOTO SLOTS. Choose the ONE slot the photo was most likely taken for, judged by its main subject. Add a second slot only if the photo
serves both equally well. Use an empty list if it fits none. Do not add a slot just because something appears in the background.
{slots}

QUALITY. usable=false only if the main subject cannot be judged: blurred, a finger or object over the lens,
glare or reflection hiding the subject, or too dark. For a close-up of a single meter display, a washed-out display that cannot
be read makes the photo unusable. List each issue in a few words. A boot or tool at the edge is not a reason.

QUESTIONS. Answer a question only when THIS photo shows clear visual evidence for it, and only about the photo's main subject.
Ignore objects that merely appear in the background or at the edge. Most photos answer none, one or two.
Use option texts exactly as written. confidence is 0 to 1. visible_evidence says what in the photo supports the answer.
For short-text questions give only what can be read in the photo (for example a printed fuse rating).
{_questions(checklist)}

HAZARDS. Report a code only if the photo clearly shows it.
{_hazards()}"""


def transcript_prompt(checklist: Checklist, visit: Visit) -> str:
    text = "\n".join(f"[{s.idx}] {s.speaker}: {s.text}" for s in visit.transcript)
    return f"""For every question the conversation answers, add a statement.

RULES
- quote: copy the deciding words exactly from ONE segment; segment is that segment's number.
- Use option texts exactly as written. For short-text questions write a brief summary in values[0].
- If the homeowner hedges ("I think", "maybe"), lower the confidence. If they correct themselves, add both statements in order.
- If someone says there is nothing of a kind, use the option None when the question has one.
- Do not answer a question nobody spoke about.

QUESTIONS
{_questions(checklist)}

HAZARDS. Report a code only if someone says it out loud.
{_hazards()}

TRANSCRIPT
{text}"""


def _prepare(path: str) -> bytes:
    """Downscale and re-encode. This also drops EXIF and the file name: the model gets pixels only."""
    im = Image.open(path).convert("RGB")
    im.thumbnail((MAX_SIDE, MAX_SIDE))
    buf = io.BytesIO()
    im.save(buf, "JPEG", quality=85)
    return buf.getvalue()


class GeminiProvider:
    name = "gemini"

    def __init__(self) -> None:
        from google import genai

        key = os.getenv("GEMINI_API_KEY")
        if not key:
            raise RuntimeError("GEMINI_API_KEY is not set. Add it to .env, or run with COPILOT_PROVIDER=fake.")
        self.client = genai.Client(api_key=key)
        self.model = os.getenv("GEMINI_MODEL") or self._pick_model()

    @lru_cache
    def _pick_model(self) -> str:
        names = [m.name.removeprefix("models/") for m in self.client.models.list()]
        for want in MODEL_PREFERENCE:
            exact = [n for n in names if n == want]
            if exact:
                return exact[0]
        for want in MODEL_PREFERENCE:
            close = sorted(n for n in names if n.startswith(want) and not any(x in n for x in ("image", "tts", "live", "lite")))
            if close:
                return close[0]
        raise RuntimeError("No known Gemini model available for this key. Set GEMINI_MODEL in .env "
                           "(run `python -m scripts.smoke` to list models).")

    def _json(self, contents: list, system: str, schema: dict, cache_key: str) -> dict:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        cache = CACHE_DIR / f"{cache_key}.json"
        if cache.exists():
            return json.loads(cache.read_text())
        from google.genai import types

        config = types.GenerateContentConfig(
            system_instruction=system, temperature=0,
            response_mime_type="application/json", response_json_schema=schema,
        )
        last: Exception | None = None
        for wait in (0, 2, 6):  # rate limits are the likely first failure with parallel photo calls
            time.sleep(wait)
            try:
                resp = self.client.models.generate_content(model=self.model, contents=contents, config=config)
                data = json.loads(resp.text)
                cache.write_text(json.dumps(data))
                return data
            except Exception as e:  # after the last try the caller records the error
                last = e
        raise RuntimeError(f"Gemini call failed: {last}")

    def _key(self, *parts: str) -> str:
        return hashlib.sha256("|".join((PROMPT_VERSION, self.model, *parts)).encode()).hexdigest()[:24]

    def read_photo(self, photo: Photo, checklist: Checklist, visit: Visit) -> PhotoReading:
        from google.genai import types

        try:
            data = _prepare(photo.path)
            prompt = photo_prompt(checklist)
            spec = hashlib.sha256((PHOTO_SYSTEM + prompt + json.dumps(PHOTO_SCHEMA)).encode()).hexdigest()
            key = self._key("photo", hashlib.sha256(data).hexdigest(), spec)
            raw = self._json([types.Part.from_bytes(data=data, mime_type="image/jpeg"), prompt],
                             PHOTO_SYSTEM, PHOTO_SCHEMA, key)
        except Exception as e:
            return PhotoReading(photo_id=photo.id, error=str(e))
        return PhotoReading(
            photo_id=photo.id,
            description=raw.get("description", ""),
            slots=raw.get("slots", []),
            quality=Quality(**raw.get("quality", {})),
            observations=[
                Observation(item_id=o["item_id"], values=o.get("values", []), confidence=o.get("confidence", 0.5),
                            evidence=Evidence(type="photo", photo_id=photo.id, note=o.get("visible_evidence")))
                for o in raw.get("observations", [])
            ],
            findings=[Finding(code=f["code"], confidence=f.get("confidence", 0.5), detail=f.get("detail", ""))
                      for f in raw.get("findings", [])],
        )

    def read_transcript(self, visit: Visit, checklist: Checklist) -> TranscriptReading:
        if not visit.transcript:
            return TranscriptReading()
        try:
            prompt = transcript_prompt(checklist, visit)
            key = self._key("transcript", hashlib.sha256((TRANSCRIPT_SYSTEM + prompt + json.dumps(TRANSCRIPT_SCHEMA)).encode()).hexdigest())
            raw = self._json([prompt], TRANSCRIPT_SYSTEM, TRANSCRIPT_SCHEMA, key)
        except Exception as e:
            return TranscriptReading(error=str(e))
        return TranscriptReading(
            statements=[
                Observation(item_id=s["item_id"], values=s.get("values", []), confidence=s.get("confidence", 0.5),
                            evidence=Evidence(type="transcript", segment=s.get("segment"), quote=s.get("quote")))
                for s in raw.get("statements", [])
            ],
            findings=[
                Finding(code=f["code"], confidence=f.get("confidence", 0.5), detail=f.get("detail", ""),
                        evidence=Evidence(type="transcript", segment=f.get("segment"), quote=f.get("quote")))
                for f in raw.get("findings", [])
            ],
        )
