"""Compare a pipeline result with the expected answers of a test visit.

Every check is one row: what we expected, what we got, pass or fail. The scoreboard in the UI
is just these rows grouped by field and by visit.
"""
from __future__ import annotations

from copilot.models import Visit, VisitResult
from copilot.providers.fake import for_checklist, label_key, labels

DONE = ("filled", "corrected")


def _same(a, b) -> bool:
    if isinstance(a, list) or isinstance(b, list):
        return sorted(a or []) == sorted(b or [])
    return a == b


def _row(kind: str, ref: str, expected, got, ok: bool, label: str = "") -> dict:
    return {"kind": kind, "ref": ref, "label": label or ref, "expected": expected, "got": got, "ok": bool(ok)}


def _check_item(result: VisitResult, item_id: str, exp: dict) -> dict:
    if "or_twin" in exp:  # the same question is asked in two sections; an answer in either one counts
        rows = [_check_item(result, i, {k: v for k, v in exp.items() if k != "or_twin"}) for i in (item_id, exp["or_twin"])]
        best = next((r for r in rows if r["ok"]), rows[0])
        return {**best, "ref": item_id}
    ans = result.items.get(item_id)
    got_value, got_status = (ans.value, ans.status) if ans else (None, "absent")
    if ans and ans.locked and ans.machine_status:  # a person changed it: score what the copilot had said
        got_value, got_status = ans.machine_value, ans.machine_status
    ok = True
    if "status" in exp:
        ok = ok and got_status == exp["status"]
    elif "value" in exp:
        ok = ok and got_status in DONE
    if "value" in exp:
        ok = ok and _same(got_value, exp["value"])
    if "value_in" in exp:  # more than one option is a fair reading of what was said
        ok = ok and got_status in DONE and got_value in exp["value_in"]
    if "contains" in exp:  # free text: the facts that must be in it
        text = str(got_value or "").lower().replace(" ", "")
        ok = ok and got_status in DONE and all(str(c).lower().replace(" ", "") in text for c in exp["contains"])
    expected = exp.get("value", exp.get("value_in", exp.get("contains", exp.get("status"))))
    if "contains" in exp:
        expected = "text with " + ", ".join(map(str, exp["contains"]))
    got = got_value if ({"value", "value_in", "contains"} & set(exp)) and got_status in DONE else (got_status if "status" in exp else f"{got_value} ({got_status})")
    return _row("item", item_id, expected, got, ok)


def _check_trap(result: VisitResult, trap: dict) -> dict:
    codes = _flag_codes(result)
    if "flag" in trap:
        return _row("trap", trap["flag"], "flagged", "flagged" if trap["flag"] in codes else "not flagged", trap["flag"] in codes, trap["label"])
    if trap.get("no_high_flags"):
        high = [f.code for f in result.flags if f.level == "high"]
        return _row("trap", "no_high_flags", "no high flags", ", ".join(high) or "no high flags", not high, trap["label"])
    exp = {k: trap[k] for k in ("status", "value") if k in trap}
    row = _check_item(result, trap["item"], exp)
    return {**row, "kind": "trap", "label": trap["label"]}


def _check_slots(visit: Visit, result: VisitResult) -> list[dict]:
    rows = []
    by_id = {r.photo_id: r for r in result.photos}
    for photo in visit.photos:
        key = label_key(photo.original_name)
        lab = labels().get(key) if key else None
        if not lab or lab.get("ambiguous"):
            continue
        got = by_id[photo.id].slots if photo.id in by_id else []
        view = for_checklist(lab, visit.checklist)
        want, alt = set(view.get("slots", [])), set(view.get("alt_slots", []))
        ok = set(got) <= want | alt and (not want or bool(set(got) & want))
        rows.append(_row("slot", photo.id, sorted(want) or "no slot", sorted(got) or "no slot", ok, f"{photo.id} ({key})"))
        usable_want = not lab.get("unusable", False)
        usable_got = by_id[photo.id].quality.usable if photo.id in by_id else True
        if not usable_want or not usable_got:
            rows.append(_row("quality", photo.id, "usable" if usable_want else "unusable",
                             "usable" if usable_got else "unusable", usable_want == usable_got, f"{photo.id} ({key})"))
    return rows


def _check_evidence(result: VisitResult) -> list[dict]:
    """Every answer needs evidence, and every transcript quote must be found verbatim."""
    rows = []
    for ans in result.items.values():
        if ans.status not in ("filled", "conflict") or ans.type == "Image":
            continue
        grounded = bool(ans.evidence) and all(e.verified for e in ans.evidence if e.type == "transcript")
        rows.append(_row("evidence", ans.item_id, "grounded", "grounded" if grounded else "not grounded", grounded))
    return rows


GAP_FLAG = {"conflict": "conflict", "needs_human": "needs_human"}


def _flag_codes(result: VisitResult) -> set[str]:
    """Flags as the copilot raised them, including gap flags a person has since resolved."""
    codes = {f.code for f in result.flags}
    for ans in result.items.values():
        if ans.locked and ans.machine_status in GAP_FLAG:
            codes.add(f"{GAP_FLAG[ans.machine_status]}:{ans.item_id}")
        elif ans.locked and ans.machine_status == "missing":
            codes.add(f"{'missing_photo' if ans.type == 'Image' else 'missing_info'}:{ans.item_id}")
    return codes


def score_visit(visit: Visit, result: VisitResult) -> dict:
    exp = visit.expected or {}
    rows = [_check_item(result, item_id, e) for item_id, e in exp.get("items", {}).items()]
    codes = _flag_codes(result)
    rows += [_row("flag", c, "flagged", "flagged" if c in codes else "not flagged", c in codes) for c in exp.get("flags", [])]
    rows += [_row("false_alarm", c, "not flagged", "flagged" if c in codes else "not flagged", c not in codes) for c in exp.get("no_flags", [])]
    rows += [_check_trap(result, t) for t in visit.traps]
    rows += _check_slots(visit, result)
    rows += _check_evidence(result)
    passed = sum(r["ok"] for r in rows)
    return {
        "visit_id": visit.id, "title": visit.title, "provider": result.provider,
        "passed": passed, "total": len(rows), "rows": rows,
        "photos_present": len(visit.photos),
    }


def summarise(scores: list[dict]) -> dict:
    by_kind: dict[str, dict] = {}
    by_field: dict[str, dict] = {}
    for s in scores:
        for r in s["rows"]:
            k = by_kind.setdefault(r["kind"], {"passed": 0, "total": 0})
            k["passed"] += r["ok"]
            k["total"] += 1
            if r["kind"] == "item":
                f = by_field.setdefault(r["ref"], {"passed": 0, "total": 0, "misses": []})
                f["passed"] += r["ok"]
                f["total"] += 1
                if not r["ok"]:
                    f["misses"].append({"visit_id": s["visit_id"], "expected": r["expected"], "got": r["got"]})
    return {
        "passed": sum(s["passed"] for s in scores),
        "total": sum(s["total"] for s in scores),
        "by_kind": by_kind,
        "by_field": by_field,
        "visits": scores,
    }
