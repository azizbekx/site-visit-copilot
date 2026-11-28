"""Small things a person decided or started that must survive a restart:
which visits were closed, and which photo requests were sent to a homeowner.

Kept in one JSON file next to the uploads. The path is looked up on every call so tests can redirect it.
"""
from __future__ import annotations

import json
import threading
from datetime import datetime, timezone

from . import visits as store

_lock = threading.Lock()


def _path():
    return store.UPLOAD_DIR / "state.json"


def _load() -> dict:
    try:
        data = json.loads(_path().read_text())
    except (FileNotFoundError, ValueError):
        data = {}
    data.setdefault("done", {})
    data.setdefault("requests", {})
    return data


def _save(data: dict) -> None:
    path = _path()
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=2))
    tmp.replace(path)


def done_ids() -> set[str]:
    return set(_load()["done"])


def set_done(visit_id: str, done: bool) -> None:
    with _lock:
        data = _load()
        if done:
            data["done"][visit_id] = datetime.now(timezone.utc).isoformat(timespec="seconds")
        else:
            data["done"].pop(visit_id, None)
        _save(data)


def get_request(token: str) -> dict | None:
    return _load()["requests"].get(token)


def save_request(req: dict) -> dict:
    with _lock:
        data = _load()
        data["requests"][req["token"]] = req
        _save(data)
    return req


def open_requests() -> dict[str, int]:
    """visit id -> how many photo requests are still unanswered."""
    out: dict[str, int] = {}
    for req in _load()["requests"].values():
        if req.get("status") == "pending":
            out[req["visit_id"]] = out.get(req["visit_id"], 0) + 1
    return out


def forget_visit(visit_id: str) -> None:
    with _lock:
        data = _load()
        data["done"].pop(visit_id, None)
        data["requests"] = {t: r for t, r in data["requests"].items() if r.get("visit_id") != visit_id}
        _save(data)
