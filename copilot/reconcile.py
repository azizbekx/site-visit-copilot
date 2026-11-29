"""Step 4: cross-check the two sources and decide every checklist item. No model calls.

Photos and transcript are read independently (steps 2 and 3), so a disagreement between them
is real information, not a model arguing with itself.
"""
from __future__ import annotations

import re

from .checklist import Checklist, Item
from .models import Candidate, Evidence, ItemAnswer, Observation, PhotoReading, TranscriptReading

MIN_CONFIDENCE = 0.6  # below this a single-source answer goes to a human
MIN_VOTE = 0.5  # a checkbox option needs this much support to count


def _combine(confidences: list[float]) -> float:
    """Independent agreeing sources: 1 - product of doubts."""
    doubt = 1.0
    for c in confidences:
        doubt *= 1.0 - max(0.0, min(c, 0.99))
    return round(1.0 - doubt, 3)


def _tally(observations: list[Observation]) -> dict[str, float]:
    by_value: dict[str, list[float]] = {}
    for o in observations:
        for v in o.values:
            by_value.setdefault(v, []).append(o.confidence)
    return {v: _combine(cs) for v, cs in by_value.items()}


def _evidence_for(observations: list[Observation], values: list[str]) -> list[Evidence]:
    return [o.evidence for o in observations if set(o.values) & set(values)]


def _numbers(text: str) -> set[str]:
    return set(re.findall(r"\d+", text))


def _describe(source: str, values: list[str]) -> str:
    return f"{source} says {', '.join(values)}"


# Items whose answer depends on which part of the house a photo shows. Two photos that disagree
# may simply show two sides (a wide path at the back, a narrow passage at the side). When the
# conversation clearly says which answer holds, it tells us which side is meant, so the other
# photo is a different place, not a rival. With nothing said, the photos still go to a person.
PLACE_ITEMS = {"scaffolding_possible"}


def _radio(item: Item, photo: list[Observation], spoken: list[Observation]) -> ItemAnswer:
    if item.id in PLACE_ITEMS:
        shown = {v for o in photo if o.confidence >= MIN_CONFIDENCE for v in o.values}
        clear = [o for o in spoken if o.confidence >= MIN_CONFIDENCE]
        meant = clear[-1].values[0] if clear else None
        if len(shown) > 1 and meant in shown:
            same = [o for o in photo if meant in o.values]
            other = [o for o in photo if meant not in o.values]
            ans = _radio_decide(item, same, spoken)
            ids = lambda obs: ", ".join(dict.fromkeys(o.evidence.photo_id or "a photo" for o in obs))  # noqa: E731
            place = (f"{ids(other)} shows a different part of the house ({', '.join(other[0].values)} there); "
                     f"the conversation and {ids(same)} point to the part where it is {meant}.")
            ans.note = f"{ans.note} {place}" if ans.note else place
            ans.elsewhere = list(dict.fromkeys(o.evidence.photo_id for o in other if o.evidence.photo_id))
            return ans
    return _radio_decide(item, photo, spoken)


def _radio_decide(item: Item, photo: list[Observation], spoken: list[Observation]) -> ItemAnswer:
    ans = ItemAnswer(item_id=item.id, type=item.type)
    p_tally, s_tally = _tally(photo), _tally(spoken)
    p_best = max(p_tally, key=p_tally.get) if p_tally else None
    # people correct themselves mid-conversation: the last confident statement wins
    confident = [o for o in spoken if o.confidence >= MIN_VOTE]
    s_best = (confident[-1].values[0] if confident else max(s_tally, key=s_tally.get)) if s_tally else None

    if p_best:
        ans.candidates.append(Candidate(source="photo", values=[p_best], confidence=p_tally[p_best]))
    if s_best:
        ans.candidates.append(Candidate(source="transcript", values=[s_best], confidence=s_tally[s_best]))

    # two photos that each clearly show a different answer
    rivals = [v for v, c in p_tally.items() if v != p_best and c >= MIN_CONFIDENCE]
    if p_best and p_tally[p_best] >= MIN_CONFIDENCE and rivals:
        ans.status, ans.value = "conflict", p_best
        ans.confidence = p_tally[p_best]
        ans.evidence = _evidence_for(photo, [p_best, *rivals]) + _evidence_for(spoken, [s_best] if s_best else [])
        ans.note = f"Photos disagree: {p_best} vs {', '.join(rivals)}. They may show different parts of the building."
        return ans

    if p_best and s_best:
        ans.evidence = _evidence_for(photo, [p_best]) + _evidence_for(spoken, [s_best])
        if p_best == s_best:
            ans.status, ans.value = "filled", p_best
            ans.confidence = _combine([p_tally[p_best], s_tally[s_best]])
        elif min(p_tally[p_best], s_tally[s_best]) <= MIN_VOTE and max(p_tally[p_best], s_tally[s_best]) >= MIN_CONFIDENCE:
            # a weak hint from one source is not a contradiction of a clear answer from the other
            strong, weak = (("photo", p_best), ("conversation", s_best)) if p_tally[p_best] > s_tally[s_best] else (("conversation", s_best), ("photo", p_best))
            ans.status, ans.value = "filled", strong[1]
            ans.confidence = max(p_tally[p_best], s_tally[s_best])
            ans.note = f"The {weak[0]} weakly suggests {weak[1]}; the {strong[0]} is clear."
        else:
            # propose what the photo shows, but a human decides
            ans.status, ans.value = "conflict", p_best
            ans.confidence = p_tally[p_best]
            ans.note = f"The {_describe('photo', [p_best])}, but the {_describe('conversation', [s_best])}."
        return ans

    best, tally, obs = (p_best, p_tally, photo) if p_best else (s_best, s_tally, spoken)
    if best is None:
        return ans  # missing
    ans.value, ans.confidence, ans.evidence = best, tally[best], _evidence_for(obs, [best])
    ans.status = "filled" if tally[best] >= MIN_CONFIDENCE else "needs_human"
    if ans.status == "needs_human":
        ans.note = "Only weak evidence for this answer."
    return ans


def _checkbox(item: Item, photo: list[Observation], spoken: list[Observation]) -> ItemAnswer:
    ans = ItemAnswer(item_id=item.id, type=item.type, value=[])
    p_tally, s_tally = _tally(photo), _tally(spoken)
    p_set = [v for v in item.options if p_tally.get(v, 0) >= MIN_VOTE]
    s_set = [v for v in item.options if s_tally.get(v, 0) >= MIN_VOTE]
    if p_set:
        ans.candidates.append(Candidate(source="photo", values=p_set, confidence=min(p_tally[v] for v in p_set)))
    if s_set:
        ans.candidates.append(Candidate(source="transcript", values=s_set, confidence=min(s_tally[v] for v in s_set)))
    if not p_set and not s_set:
        weak = [v for v in item.options if v in p_tally or v in s_tally]
        if weak:
            ans.status, ans.value = "needs_human", weak
            ans.evidence = _evidence_for(photo + spoken, weak)
            ans.note = "Only weak evidence for this answer."
        return ans

    ans.evidence = _evidence_for(photo, p_set) + _evidence_for(spoken, s_set)
    if p_set and s_set and not set(p_set) & set(s_set):
        ans.status, ans.value = "conflict", p_set
        ans.confidence = min(p_tally[v] for v in p_set)
        ans.note = f"The {_describe('photo', p_set)}, but the {_describe('conversation', s_set)}."
        return ans
    union = [v for v in item.options if v in p_set or v in s_set]
    if len(union) > 1:
        union = [v for v in union if v != "None"]  # "None" cannot stand next to a real option
    ans.status, ans.value = "filled", union
    ans.confidence = round(min(_combine([p_tally.get(v, 0), s_tally.get(v, 0)]) for v in union), 3)
    return ans


def _collect(spoken: list[Observation]) -> Observation | None:
    """A free-text field collects everything said about it, in spoken order, without repeats.
    A voice note added after the visit therefore extends the answer instead of being dropped."""
    clear = [o for o in spoken if o.confidence >= MIN_VOTE] or spoken
    if not clear:
        return None
    texts: list[str] = []
    for o in clear:
        text = o.values[0].strip()
        if not any(text.lower() in t.lower() or t.lower() in text.lower() for t in texts):
            texts.append(text)
    best = max(clear, key=lambda o: o.confidence)
    return best.model_copy(update={"values": ["; ".join(texts)]}) if len(texts) > 1 else best


def _freetext(item: Item, photo: list[Observation], spoken: list[Observation]) -> ItemAnswer:
    ans = ItemAnswer(item_id=item.id, type=item.type)
    p = max(photo, key=lambda o: o.confidence, default=None)
    s = _collect(spoken)
    if p:
        ans.candidates.append(Candidate(source="photo", values=p.values, confidence=p.confidence))
    if s:
        ans.candidates.append(Candidate(source="transcript", values=s.values, confidence=s.confidence))
    said = [o.evidence for o in spoken if o.confidence >= MIN_VOTE] or [o.evidence for o in spoken]
    if p and s:
        ans.evidence = [p.evidence, *said]
        pn, sn = _numbers(p.values[0]), _numbers(s.values[0])
        if pn and sn and not pn & sn:
            ans.status, ans.value, ans.confidence = "conflict", p.values[0], p.confidence
            ans.note = f"The photo shows '{p.values[0]}', but the conversation says '{s.values[0]}'."
        else:
            ans.status, ans.value = "filled", p.values[0]
            ans.confidence = _combine([p.confidence, s.confidence])
        return ans
    one = p or s
    if one is None:
        return ans
    ans.value, ans.confidence, ans.evidence = one.values[0], one.confidence, ([p.evidence] if p else said)
    ans.status = "filled" if one.confidence >= MIN_CONFIDENCE else "needs_human"
    return ans


def _image(item: Item, photos: list[PhotoReading]) -> ItemAnswer:
    ans = ItemAnswer(item_id=item.id, type=item.type, value=[])
    for reading in photos:
        if item.id in reading.slots:
            ans.value.append(reading.photo_id)
            ans.evidence.append(Evidence(type="photo", photo_id=reading.photo_id, note=reading.description))
    if ans.value:
        ans.status = "filled"
        unusable = [r.photo_id for r in photos if r.photo_id in ans.value and not r.quality.usable]
        unconfirmed = [r.photo_id for r in photos if r.photo_id in ans.value and item.id in r.unconfirmed_slots]
        if unusable and len(unusable) == len(ans.value):
            # an unusable photo is evidence for nothing, so the slot is still a gap the homeowner can fill
            ans.status = "missing"
            ans.note = "The only photo for this slot is not usable. Retake it or ask the homeowner for a new one."
        elif unconfirmed and len(unconfirmed) == len(ans.value):
            ans.status = "needs_human"
            ans.note = "The homeowner sent this photo for this slot, but the copilot could not confirm that it shows it. Look at the photo."
    else:
        ans.note = "No photo for this slot." if item.required else None
    return ans


def _computed(item: Item, photos: list[PhotoReading]) -> ItemAnswer:
    ans = ItemAnswer(item_id=item.id, type=item.type)
    if item.computed == "photo_quality" and photos:
        bad = [r for r in photos if not r.quality.usable]
        ans.status, ans.confidence = "filled", 1.0
        ans.value = "No" if bad else "Yes"
        ans.evidence = [Evidence(type="rule", photo_id=r.photo_id, note=", ".join(r.quality.issues), box_2d=r.quality.box_2d) for r in bad] or [
            Evidence(type="rule", note=f"All {len(photos)} photos passed the quality check.")]
        ans.note = f"{len(bad)} of {len(photos)} photos failed the quality check." if bad else None
    return ans


QUALITY_CLASSES = {  # checkbox wording -> words a quality issue would contain
    "reflection": ("glare", "reflect", "flash"),
    "brightness": ("dark", "bright", "exposed", "exposure"),
    "finger": ("finger", "object", "shadow", "obstruct", "lens", "cover"),
}


def _quality_checklist(item: Item, photos: list[PhotoReading]) -> ItemAnswer:
    """Tick each quality checkbox that holds for every photo. Checks we cannot verify stay open for a person."""
    ans = ItemAnswer(item_id=item.id, type=item.type, value=[])
    if not photos:
        return ans
    open_points = []
    for option in item.options:
        words = next((w for key, w in QUALITY_CLASSES.items() if key in option.lower()), None)
        if words is None:
            open_points.append(option)  # e.g. "photographed from different angles": a person decides
            continue
        bad = [r for r in photos if any(w in issue.lower() for issue in r.quality.issues for w in words)]
        if bad:
            ans.evidence += [Evidence(type="rule", photo_id=r.photo_id, note=", ".join(r.quality.issues), box_2d=r.quality.box_2d) for r in bad]
        else:
            ans.value.append(option)
    ans.status, ans.confidence = "filled", 1.0
    if not ans.evidence:
        ans.evidence = [Evidence(type="rule", note=f"All {len(photos)} photos passed these checks.")]
    if open_points:
        ans.note = "Not checked automatically: " + "; ".join(open_points) + "."
    return ans


def _is_visible(cond: dict | None, checklist: Checklist, out: dict[str, ItemAnswer]) -> bool:
    """Evaluate Reonic's conditionalAction (show/hide based on whether a referenced part is filled)."""
    if not cond:
        return True
    action = cond.get("action")
    spec = cond.get("condition") or {}
    if action not in ("show", "hide") or spec.get("type") != "partFilled":
        return True
    target_item_id = spec.get("itemId")
    target_part_id = spec.get("partId")
    want_filled = bool(spec.get("filled", True))

    # find the referenced item(s) by Reonic source_id or internal id
    is_filled = False
    for it in checklist.items():
        if it.source_id != target_item_id and it.id != target_item_id:
            continue
        ans = out.get(it.id)
        if not ans or ans.status == "skipped":
            continue
        if it.type == "Image" and it.source_part_id == target_part_id:
            is_filled = bool(ans.value)
            break
        if it.type == "Radio":
            chosen = ans.value if isinstance(ans.value, str) else None
            is_filled = bool(chosen and it.option_ids.get(chosen) == target_part_id)
            break
        if it.type == "Checkbox":
            chosen = ans.value if isinstance(ans.value, list) else []
            is_filled = any(it.option_ids.get(v) == target_part_id for v in chosen)
            break
    holds = is_filled == want_filled
    return holds if action == "show" else not holds


def reconcile(
    checklist: Checklist,
    photos: list[PhotoReading],
    transcript: TranscriptReading,
    previous: dict[str, ItemAnswer] | None = None,
) -> dict[str, ItemAnswer]:
    previous = previous or {}
    photo_obs: dict[str, list[Observation]] = {}
    for reading in photos:
        if not reading.quality.usable:
            continue  # an unusable photo is not evidence for anything
        for o in reading.observations:
            photo_obs.setdefault(o.item_id, []).append(o)
    spoken_obs: dict[str, list[Observation]] = {}
    for o in transcript.statements:
        spoken_obs.setdefault(o.item_id, []).append(o)

    out: dict[str, ItemAnswer] = {}
    for block in checklist.blocks:
        block_visible = _is_visible(block.condition, checklist, out)
        for seg in block.segments:
            seg_visible = block_visible and _is_visible(seg.condition, checklist, out)
            for item in seg.items:
                if item.type in ("Title", "Description"):
                    continue
                if not (seg_visible and _is_visible(item.condition, checklist, out)):
                    out[item.id] = ItemAnswer(item_id=item.id, type=item.type, status="skipped",
                                              note="Hidden by checklist condition.")
                    continue
                old = previous.get(item.id)
                if old and old.locked:
                    out[item.id] = old  # a human decided; never overwrite
                    continue
                p, s = photo_obs.get(item.id, []), spoken_obs.get(item.id, [])
                if item.type == "Signature":
                    ans = ItemAnswer(item_id=item.id, type=item.type, status="skipped", note="A human signs.")
                elif item.computed == "photo_quality_checklist":
                    ans = _quality_checklist(item, photos)
                elif item.computed:
                    ans = _computed(item, photos)
                elif item.type == "Image":
                    ans = _image(item, photos)
                elif item.type == "Radio":
                    ans = _radio(item, p, s)
                elif item.type == "Checkbox":
                    ans = _checkbox(item, p, s)
                else:
                    ans = _freetext(item, p, s)
                out[item.id] = ans
    _offer_twins(checklist, out)
    return out


def _offer_twins(checklist: Checklist, out: dict[str, ItemAnswer]) -> None:
    """A checklist may ask the same question in two sections (PV registration, heat pump registration).
    When only one was answered, offer that answer for the other. It stays 'please check': a person confirms."""
    groups: dict[tuple, list[Item]] = {}
    for item in checklist.items():
        if item.type in ("Radio", "Freetext") and not item.computed:
            groups.setdefault((item.type, item.label, tuple(item.options)), []).append(item)
    for twins in groups.values():
        if len(twins) < 2:
            continue
        answered = [t for t in twins if out[t.id].status in ("filled", "corrected")]
        for t in twins:
            if answered and out[t.id].status == "missing" and not out[t.id].locked:
                src = out[answered[0].id]
                out[t.id] = ItemAnswer(
                    item_id=t.id, type=t.type, value=src.value, status="needs_human", confidence=src.confidence,
                    evidence=list(src.evidence),
                    note=f"Same question as under '{checklist.segment_title(answered[0].id)}'. Answer copied from there; please confirm it applies here too.")
