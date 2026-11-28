"""Read one provided transcript with Gemini against Reonic's checklist.  python -m scripts.probe_transcript 1"""
import json
import sys
import time

from dotenv import load_dotenv

load_dotenv(".env")

from copilot import checklist as cl  # noqa: E402
from copilot.models import Visit  # noqa: E402
from copilot.providers.gemini import GeminiProvider, transcript_prompt  # noqa: E402
from copilot.validate import clean_transcript_reading  # noqa: E402
from copilot.visits import parse_transcript  # noqa: E402

n = sys.argv[1] if len(sys.argv) > 1 else "1"
c = cl.load("reonic")
segs = parse_transcript(json.load(open(f"reonic-challenge/provided/transcript-{n}.json")))
v = Visit(id="probe", title="probe", transcript=segs, checklist="reonic")
print(len(segs), "segments; prompt chars per block:", [len(transcript_prompt(c, v, b.id)) for b in c.blocks])
p = GeminiProvider()
t = time.time()
raw = p.read_transcript(v, c)
print("error:", raw.error, "| seconds:", round(time.time() - t, 1), "| statements:", len(raw.statements), "| findings:", len(raw.findings))
clean = clean_transcript_reading(c, raw, segs)
print("kept:", len(clean.statements), "| unverified quotes:", sum(1 for s in clean.statements if not s.evidence.verified))
for s in clean.statements:
    print(f"  {s.item_id:<42} {str(s.values)[:70]:<72} c={s.confidence} seg={s.evidence.segment} v={s.evidence.verified}")
print("findings:", [(f.code, f.evidence.segment) for f in clean.findings])
