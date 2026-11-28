"""Check each partner key once, before building on it.   .venv/bin/python -m scripts.smoke

Prints which keys are set (never their values), the Gemini models the key can use,
and reads one test photo with Gemini so a broken setup shows up now and not on Sunday.
"""
from __future__ import annotations

import os

from dotenv import load_dotenv

KEYS = {
    "Gemini": ["GEMINI_API_KEY"],
    "Gradium": ["GRADIUM_API_KEY"],
    "ClickHouse": ["CLICKHOUSE_HOST", "CLICKHOUSE_PASSWORD"],
    "Vonage": ["VONAGE_API_KEY", "VONAGE_API_SECRET"],
}


def main() -> None:
    load_dotenv()
    for name, keys in KEYS.items():
        missing = [k for k in keys if not os.getenv(k)]
        print(f"{name:<11} {'ok' if not missing else 'missing ' + ', '.join(missing)}")

    if not os.getenv("GEMINI_API_KEY"):
        print("\nNo Gemini key: the app runs with the offline stand-in only.")
        return

    from copilot import checklist as cl
    from copilot.providers.gemini import GeminiProvider
    from copilot.validate import clean_photo_reading
    from copilot.visits import list_visits

    provider = GeminiProvider()
    names = sorted(m.name.removeprefix("models/") for m in provider.client.models.list())
    print(f"\n{len(names)} models available, e.g. " + ", ".join(n for n in names if "flash" in n or "pro" in n)[:400])
    print(f"using: {provider.model}  (override with GEMINI_MODEL in .env)")

    visit = next((v for v in list_visits() if v.photos), None)
    if visit is None:
        print("No test photos on this machine; put Reonic's images in reonic-challenge/images.")
        return
    reading = clean_photo_reading(cl.load(), provider.read_photo(visit.photos[0], cl.load(), visit))
    if reading.error:
        print(f"\nGemini photo read FAILED: {reading.error}")
        return
    print(f"\nGemini read {visit.photos[0].id} of {visit.id}:")
    print(f"  {reading.description}")
    print(f"  slots: {reading.slots}  usable: {reading.quality.usable}")
    for o in reading.observations:
        print(f"  {o.item_id}: {o.values} ({o.confidence})")
    print(f"  findings: {[f.code for f in reading.findings]}")


if __name__ == "__main__":
    main()
