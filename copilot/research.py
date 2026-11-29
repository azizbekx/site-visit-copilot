"""Real-time regulatory & installer guidance via Tavily Search API.

When the pipeline detects a site hazard (e.g. suspected asbestos roof, outdated meter cabinet,
close neighbour for a heat pump, listed building, §14a EnWG wallbox load), the planner can fetch
current German/EU compliance guidance and cited primary sources on demand.
"""
from __future__ import annotations

import hashlib
import json
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlparse

import httpx

from .checklist import ROOT
from .flags import FINDINGS

TAVILY_URL = "https://api.tavily.com/search"
CACHE_DIR = ROOT / "runs" / "cache" / "tavily"
CACHE_TTL_SECONDS = 24 * 3600
MAX_QUERY = 300
MAX_CONTEXT = 300

# Curated real-time lookup queries per hazard code in copilot/flags.py
HAZARD_QUERIES: dict[str, dict[str, str]] = {
    "asbestos_suspect": {
        "topic": "TRGS 519 · Asbestos",
        "query": "Germany TRGS 519 asbestos corrugated fibre cement roof solar PV installation rules prohibition",
    },
    "old_meter_cabinet": {
        "topic": "VDE-AR-N 4100 · Meter cabinet",
        "query": "Germany VDE-AR-N 4100 Zählerschrank replacement requirements solar PV heat pump retrofit",
    },
    "main_fuse_not_visible": {
        "topic": "§14a EnWG · Main fuse",
        "query": "Germany Hausanschlusskasten main fuse SLS switch sizing heat pump wallbox 14a EnWG",
    },
    "no_hot_water_tank": {
        "topic": "GEG / BEG · Hot water",
        "query": "Germany heat pump hot water storage tank sizing combi boiler replacement GEG subsidy",
    },
    "existing_pv": {
        "topic": "EEG · Existing PV",
        "query": "Germany EEG existing PV system expansion inverter metering feed-in tariff rules",
    },
    "existing_solar_thermal": {
        "topic": "BEG · Solar thermal",
        "query": "Germany replace solar thermal collectors with PV heat pump BEG funding rules",
    },
    "existing_wallbox": {
        "topic": "§14a EnWG · Wallbox load",
        "query": "Germany 14a EnWG steuerbare Verbrauchseinrichtung wallbox heat pump grid operator rules",
    },
    "roof_damage": {
        "topic": "DIN · Roof mounting",
        "query": "Germany solar PV roof mounting damaged tiles structural inspection requirements",
    },
    "shading": {
        "topic": "PV yield · Shading",
        "query": "Germany solar PV roof shading optimizers string inverter shadow management guidelines",
    },
    "hp_close_to_neighbours": {
        "topic": "TA Lärm · Noise limits",
        "query": "Germany TA Lärm heat pump outdoor unit minimum distance neighbour noise limit dB residential",
    },
    "difficult_access": {
        "topic": "TRBS 2121 · Scaffolding",
        "query": "Germany TRBS 2121 scaffolding fall protection requirements solar PV roof installation",
    },
    "listed_building": {
        "topic": "Denkmalschutz · §2 EEG",
        "query": "Germany Denkmalschutz listed building solar PV permit exemptions paragraph 2 EEG",
    },
}


class ResearchError(RuntimeError):
    pass


def available() -> bool:
    return bool((os.getenv("TAVILY_API_KEY") or "").strip())


def _safe_url(url: str) -> tuple[str, str] | None:
    """Allow only http(s) URLs so external search results can never inject unsafe links."""
    try:
        parsed = urlparse((url or "").strip())
    except ValueError:
        return None
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        return None
    domain = parsed.netloc.lower().removeprefix("www.")
    return parsed.geturl(), domain


def build_query(code: str | None = None, query: str | None = None, context: str | None = None) -> tuple[str, str]:
    """Return (topic_label, search_query) for a hazard code or free-form planner question."""
    clean_query = (query or "").strip()
    if len(clean_query) > MAX_QUERY:
        raise ValueError(f"query is longer than {MAX_QUERY} characters")
    clean_ctx = (context or "").strip()
    if len(clean_ctx) > MAX_CONTEXT:
        raise ValueError(f"context is longer than {MAX_CONTEXT} characters")

    if clean_query:
        topic = HAZARD_QUERIES.get(code or "", {}).get("topic", "Live regulation search")
        return topic, clean_query

    if code and code in HAZARD_QUERIES:
        spec = HAZARD_QUERIES[code]
        q = spec["query"]
        if clean_ctx:
            q = f"{q} {clean_ctx}"[:MAX_QUERY]
        return spec["topic"], q

    if code and code in FINDINGS:
        base = f"Germany solar PV heat pump regulations {FINDINGS[code]['text']}"
        if clean_ctx:
            base = f"{base} {clean_ctx}"
        return "Regulatory check", base[:MAX_QUERY]

    raise ValueError("provide a hazard code or a search query")


def _cache_path(query: str) -> Path:
    digest = hashlib.sha256(query.lower().encode("utf-8")).hexdigest()[:24]
    return CACHE_DIR / f"{digest}.json"


def lookup(
    code: str | None = None,
    query: str | None = None,
    context: str | None = None,
    fresh: bool = False,
) -> dict:
    """Fetch real-time regulatory guidance and source citations from Tavily."""
    topic, search_query = build_query(code=code, query=query, context=context)

    cache_file = _cache_path(search_query)
    if not fresh and cache_file.exists():
        age = time.time() - cache_file.stat().st_mtime
        if age < CACHE_TTL_SECONDS:
            try:
                cached = json.loads(cache_file.read_text())
                return {**cached, "code": code, "topic": topic, "cached": True}
            except (json.JSONDecodeError, OSError):
                pass

    api_key = (os.getenv("TAVILY_API_KEY") or "").strip()
    if not api_key:
        raise ResearchError("TAVILY_API_KEY is not set. Add it to .env to enable live regulatory lookups.")

    payload = {
        "query": search_query,
        "search_depth": "basic",
        "topic": "general",
        "max_results": 4,
        "include_answer": True,
        "include_raw_content": False,
    }
    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    try:
        resp = httpx.post(TAVILY_URL, json=payload, headers=headers, timeout=20.0)
    except httpx.HTTPError as e:
        raise ResearchError(f"could not reach Tavily: {e}") from e

    if resp.status_code != 200:
        raise ResearchError(f"Tavily answered {resp.status_code}: {resp.text[:200]}")

    try:
        data = resp.json()
    except ValueError as e:
        raise ResearchError("Tavily returned invalid JSON") from e

    sources: list[dict] = []
    for item in data.get("results") or []:
        checked = _safe_url(item.get("url", ""))
        if not checked:
            continue
        safe_url, domain = checked
        snippet = " ".join(str(item.get("content") or "").split())
        if len(snippet) > 220:
            snippet = snippet[:217].rsplit(" ", 1)[0] + "…"
        sources.append({
            "title": str(item.get("title") or domain).strip(),
            "url": safe_url,
            "domain": domain,
            "snippet": snippet,
        })

    result = {
        "code": code,
        "topic": topic,
        "query": search_query,
        "answer": str(data.get("answer") or "").strip() or None,
        "sources": sources,
        "cached": False,
        "fetched_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "provider": "tavily",
    }
    try:
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        cache_file.write_text(json.dumps(result))
    except OSError:
        pass
    return result
