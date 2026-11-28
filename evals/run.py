"""Run the pipeline over every test visit and score it.

    python -m evals.run                    # provider from .env (gemini if a key is set, else fake)
    python -m evals.run --provider fake    # offline stand-in: checks the Python steps, costs nothing
    python -m evals.run --visit v02_hot_water_conflict -v
"""
from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone

from dotenv import load_dotenv

from copilot import checklist as cl
from copilot.pipeline import run_visit
from copilot.providers.base import get_provider
from copilot.visits import RUNS_DIR, list_visits, load_result, save_result
from evals.score import score_visit, summarise

EVAL_DIR = RUNS_DIR / "evals"


def run_evals(provider_name: str | None = None, only: str | None = None, save: bool = True) -> dict:
    provider = get_provider(provider_name)
    scores = []
    for visit in list_visits():
        if visit.kind != "test" or not visit.expected or (only and visit.id != only):
            continue
        if visit.checklist not in cl.available() or not visit.photos:
            continue  # the checklist or the photos are not on this machine
        result = run_visit(visit, cl.load(visit.checklist), provider)
        # an offline stand-in run must not replace a real model result shown in the app
        if save and (provider.name != "fake" or load_result(visit.id) is None):
            save_result(result)
        scores.append(score_visit(visit, result))
    summary = summarise(scores)
    summary.update(provider=provider.name, model=getattr(provider, "model", None),
                   created_at=datetime.now(timezone.utc).isoformat(timespec="seconds"))
    if save and not only:
        EVAL_DIR.mkdir(parents=True, exist_ok=True)
        (EVAL_DIR / f"latest_{provider.name}.json").write_text(json.dumps(summary, indent=2))
    return summary


def load_latest() -> dict[str, dict]:
    out = {}
    if EVAL_DIR.exists():
        for path in sorted(EVAL_DIR.glob("latest_*.json")):
            out[path.stem.removeprefix("latest_")] = json.loads(path.read_text())
    return out


def main() -> None:
    load_dotenv()
    ap = argparse.ArgumentParser()
    ap.add_argument("--provider", choices=["gemini", "fake"])
    ap.add_argument("--visit")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args()
    summary = run_evals(args.provider, args.visit)
    print(f"\nprovider: {summary['provider']}" + (f" ({summary['model']})" if summary.get("model") else ""))
    for s in summary["visits"]:
        mark = "PASS" if s["passed"] == s["total"] else "FAIL"
        print(f"  {mark}  {s['passed']:>3}/{s['total']:<3}  {s['visit_id']}  ({s['photos_present']} photos)")
        for r in s["rows"]:
            if not r["ok"] or args.verbose:
                print(f"        {'ok ' if r['ok'] else 'MISS'} {r['kind']:<11} {r['label']:<55} expected {r['expected']!r}, got {r['got']!r}")
    print("\nby check type:")
    for kind, k in summary["by_kind"].items():
        print(f"  {kind:<12} {k['passed']}/{k['total']}")
    print(f"\ntotal: {summary['passed']}/{summary['total']}")


if __name__ == "__main__":
    main()
