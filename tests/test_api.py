"""The demo flow through the HTTP API, with the offline stand-in."""
import shutil
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import api
from copilot import visits as store

pytestmark = pytest.mark.skipif(not store.PROVIDED_IMAGES.exists(), reason="Reonic's photos are not in the repo")


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(store, "UPLOAD_DIR", tmp_path / "uploads")
    monkeypatch.setattr(store, "RUNS_DIR", tmp_path / "runs")
    monkeypatch.setenv("COPILOT_PROVIDER", "fake")
    return TestClient(api.app)


def codes(payload):
    return {f["code"] for f in payload["result"]["flags"]}


def test_missing_photo_is_flagged_then_fixed_by_adding_it(client):
    src = client.post("/api/visits/v03_clean_visit/run").json()
    box = next(i for i, p in enumerate(src["result"]["photos"]) if "photo_house_connection_box" in p["slots"])
    box_id = src["result"]["photos"][box]["photo_id"]
    original = Path(store.get_visit("v03_clean_visit").photos[box].path)

    copy = client.post("/api/visits/v03_clean_visit/copy", json={"without_photos": [box_id]}).json()
    vid = copy["visit"]["id"]
    assert copy["result"]["items"]["photo_house_connection_box"]["status"] == "missing"
    assert "missing_photo:photo_house_connection_box" in codes(copy)

    with original.open("rb") as fh:
        after = client.post(f"/api/visits/{vid}/photos", files={"files": (original.name, fh, "image/jpeg")}).json()
    assert after["result"]["items"]["photo_house_connection_box"]["status"] == "filled"
    assert "missing_photo:photo_house_connection_box" not in codes(after)
    assert after["visit"]["photos"][-1]["added_later"] is True
    assert "1 read, 8 reused" in after["result"]["trace"][0]["detail"]


def test_correcting_a_conflict_clears_its_flag(client):
    first = client.post("/api/visits/v02_hot_water_conflict/run").json()
    assert first["result"]["items"]["hot_water_supply"]["status"] == "conflict"
    fixed = client.patch("/api/visits/v02_hot_water_conflict/items/hot_water_supply", json={"value": ["Instantaneous water heater"]}).json()
    item = fixed["result"]["items"]["hot_water_supply"]
    assert item["status"] == "corrected" and item["locked"] and item["evidence"][0]["type"] == "human"
    assert "conflict:hot_water_supply" not in codes(fixed)
    bad = client.patch("/api/visits/v02_hot_water_conflict/items/hot_water_supply", json={"value": ["Solar"]})
    assert bad.status_code == 400


def test_new_visit_from_upload_and_note(client):
    photo = next(store.PROVIDED_IMAGES.glob("*_j2ds*"))
    with photo.open("rb") as fh:
        made = client.post("/api/visits", data={"title": "Walk-in", "transcript": "Homeowner: We own the house."},
                           files={"files": (photo.name, fh, "image/jpeg")}).json()
    vid = made["visit"]["id"]
    assert made["visit"]["photos"][0]["id"] == "P01" and "asbestos_suspect" in codes(made)
    assert client.get(f"/api/visits/{vid}/photos/P01?w=200").headers["content-type"] == "image/jpeg"
    noted = client.post(f"/api/visits/{vid}/notes", json={"text": "Customer wants it done as soon as possible."}).json()
    assert len(noted["visit"]["transcript"]) == 2
    assert client.delete(f"/api/visits/{vid}").json() == {"deleted": vid}


def test_rejects_non_images_and_unknown_visits(client):
    r = client.post("/api/visits", data={"title": "x"}, files={"files": ("notes.jpg", b"not an image", "image/jpeg")})
    assert r.status_code == 400
    assert client.get("/api/visits/..%2F..%2Fetc").status_code == 404
    assert client.post("/api/visits/v01_asbestos_old_cabinet/photos", files={"files": ("a.jpg", b"x", "image/jpeg")}).status_code == 400


def test_run_again_rereads_sources_but_keeps_human_corrections(client):
    client.post("/api/visits/v01_asbestos_old_cabinet/run")
    client.patch("/api/visits/v01_asbestos_old_cabinet/items/meter_cabinet_replacement", json={"value": "Yes"})
    again = client.post("/api/visits/v01_asbestos_old_cabinet/run?fresh=true").json()
    item = again["result"]["items"]["meter_cabinet_replacement"]
    assert item["locked"] and item["value"] == "Yes" and item["machine_status"] == "conflict"
    assert "6 read, 0 reused" in again["result"]["trace"][0]["detail"]


def test_checks_stay_green_after_a_person_resolves_a_planted_conflict(client):
    first = client.post("/api/visits/v02_hot_water_conflict/run").json()
    assert first["score"]["passed"] == first["score"]["total"]
    fixed = client.patch("/api/visits/v02_hot_water_conflict/items/hot_water_supply", json={"value": ["Instantaneous water heater"]}).json()
    misses = [r for r in fixed["score"]["rows"] if not r["ok"]]
    assert not misses, misses


def test_a_new_note_reads_only_the_new_segment(client):
    copy = client.post("/api/visits/v03_clean_visit/copy", json={}).json()
    vid = copy["visit"]["id"]
    before = len(copy["result"]["transcript"]["statements"])
    noted = client.post(f"/api/visits/{vid}/notes", json={"text": "Customer wants it done as soon as possible."}).json()
    step = next(s for s in noted["result"]["trace"] if s["name"] == "transcript")
    assert "1 new segment(s) read" in step["detail"] and "18 segments reused" in step["detail"]
    assert len(noted["result"]["transcript"]["statements"]) == before  # nothing lost, nothing duplicated
    assert "9 reused" in noted["result"]["trace"][0]["detail"]


def test_limits_and_security_headers(client):
    r = client.get("/api/status")
    assert r.headers["X-Content-Type-Options"] == "nosniff" and r.headers["X-Frame-Options"] == "DENY"

    assert client.post("/api/visits", data={"title": "x", "transcript": "a" * (api.MAX_TRANSCRIPT + 1)}).status_code == 413
    assert client.post("/api/visits", files={"files": ("notes.txt", b"hello", "text/plain")}).status_code == 400

    vid = client.post("/api/visits", data={"title": "limits", "transcript": "Customer: hello"}).json()["visit"]["id"]
    assert client.post(f"/api/visits/{vid}/notes", json={"text": "x" * (api.MAX_NOTE + 1)}).status_code == 413


def test_sse_stream_and_homeowner_photo_request_flow(client):
    # 1. SSE stream returns start, photo, transcript, reconcile, and complete events
    with client.stream("POST", "/api/visits/v01_asbestos_old_cabinet/run/stream") as resp:
        assert resp.status_code == 200
        events = [line.removeprefix("data: ") for line in resp.iter_lines() if line.startswith("data: ")]
    import json as _json
    types = [_json.loads(e)["type"] for e in events]
    assert "start" in types and "photo" in types and "transcript" in types and types[-1] == "complete"

    # 2. Homeowner photo request creates a mobile upload page and fulfills the missing slot
    req = client.post("/api/visits/v01_asbestos_old_cabinet/request-photo",
                      json={"item_id": "photo_house_connection_box", "slot_label": "House connection box"}).json()
    tok = req["token"]
    assert req["status"] == "pending" and "House connection box" in req["message"]
    # the same request also comes as an email draft: subject, the missing item and the form link
    assert "House connection box" in req["email_subject"]
    assert "House connection box" in req["email_body"] and req["lan_url"] in req["email_body"]
    # the homeowner's address is on the visit, and the working copy made for the request keeps it
    from copilot import overview
    source = client.get("/api/visits/v01_asbestos_old_cabinet").json()["overview"]
    assert source["customer_email"] == f"familie.{source['customer'].lower()}@example.com"
    assert client.get(f"/api/visits/{req['visit_id']}").json()["overview"]["customer_email"] == source["customer_email"]
    assert "customer_email" not in req  # the homeowner's link must not hand out the address
    assert overview.customer_email("Müller: 1982 detached home") == "familie.mueller@example.com"
    assert overview.customer_email("New site visit") is None and overview.customer_email("12 Main St: roof") is None
    page = client.get(f"/request/{tok}")
    assert page.status_code == 200 and "House connection box" in page.text

    box_photo = next(store.PROVIDED_IMAGES.glob("*_djus*"))
    with box_photo.open("rb") as fh:
        up = client.post(f"/api/request/{tok}/upload", files={"file": (box_photo.name, fh, "image/jpeg")}).json()
    assert up["status"] == "uploaded"
    polled = client.get(f"/api/request/{tok}").json()
    assert polled["status"] == "uploaded" and polled["photo_id"]


def test_custom_reonic_checklist_upload(client, tmp_path, monkeypatch):
    from copilot import checklist as cl
    monkeypatch.setattr(cl, "CUSTOM_DIR", tmp_path / "checklists")
    cl.load.cache_clear()
    sample = {
        "name": "Custom Solar Express",
        "type": "h360Offer",
        "blocks": [{
            "name": "Roof", "textColor": "#ffffff", "backgroundColor": "#1E4FD8",
            "segments": [{
                "name": "Quick Roof Check", "textColor": "#0F172A", "backgroundColor": "#EFF4FF",
                "items": [{
                    "id": "item-roof-1", "type": "Radio", "title": "Roof tile type", "description": "",
                    "required": True, "isDropdown": False,
                    "parts": [{"id": "opt-1", "text": "Pantile"}, {"id": "opt-2", "text": "Flat tile"}],
                }],
            }],
        }],
    }
    import json as _json
    res = client.post("/api/checklists", files={"file": ("custom.json", _json.dumps(sample).encode(), "application/json")})
    assert res.status_code == 200
    meta = res.json()
    assert meta["custom"] is True and meta["items"] == 1
    assert any(c["name"] == meta["name"] for c in client.get("/api/checklists").json())
    cl.load.cache_clear()


def test_board_summary_done_and_saved_photo_requests(client):
    from copilot import state
    clean = client.post("/api/visits/v03_clean_visit/run").json()
    assert clean["overview"]["stage"] == "ready" and clean["item_zones"]["roof_tile_type"] == "roof"
    assert {z["id"] for z in clean["overview"]["zones"]} == {"roof", "facade", "electrical", "heating", "outdoor", "documents"}

    blocked = client.post("/api/visits/v01_asbestos_old_cabinet/run").json()["overview"]
    assert blocked["stage"] == "decide" and blocked["customer"] == "Brandt"
    roof = next(z for z in blocked["zones"] if z["id"] == "roof")
    assert any(h["code"] == "asbestos_suspect" for h in roof["hazards"])
    assert client.post("/api/visits/v01_asbestos_old_cabinet/done").status_code == 409  # open items: cannot be closed

    assert client.post("/api/visits/v03_clean_visit/done").json()["stage"] == "done"
    cards = {v["id"]: v for v in client.get("/api/visits").json()}
    assert cards["v03_clean_visit"]["stage"] == "done" and cards["v01_asbestos_old_cabinet"]["stage"] == "decide"
    assert state.done_ids() == {"v03_clean_visit"}  # written to disk, so it survives a restart
    client.delete("/api/visits/v03_clean_visit/done")
    assert {v["id"]: v for v in client.get("/api/visits").json()}["v03_clean_visit"]["stage"] == "ready"

    # a working copy with a missing photo: asking the homeowner moves it to 'waiting', the photo moves it on
    box = next(i for i, p in enumerate(clean["result"]["photos"]) if "photo_house_connection_box" in p["slots"])
    original = Path(store.get_visit("v03_clean_visit").photos[box].path)
    copy = client.post("/api/visits/v03_clean_visit/copy", json={"without_photos": [clean["result"]["photos"][box]["photo_id"]]}).json()
    vid = copy["visit"]["id"]
    assert copy["overview"]["stage"] == "gaps"
    tok = client.post(f"/api/visits/{vid}/request-photo", json={"item_id": "photo_house_connection_box", "slot_label": "House connection box"}).json()["token"]
    card = {v["id"]: v for v in client.get("/api/visits").json()}[vid]
    assert card["stage"] == "waiting" and card["source_id"] == "v03_clean_visit" and card["open_requests"] == 1
    assert state.get_request(tok)["status"] == "pending"
    with original.open("rb") as fh:
        client.post(f"/api/request/{tok}/upload", files={"file": (original.name, fh, "image/jpeg")})
    after = client.get(f"/api/visits/{vid}").json()
    assert after["visit"]["photos"][-1]["id"] in after["result"]["items"]["photo_house_connection_box"]["value"]
    assert after["overview"]["stage"] == "ready" and state.get_request(tok)["status"] == "uploaded"


def test_homeowner_photo_the_model_does_not_recognise_waits_for_one_click(client):
    import io
    from PIL import Image
    clean = client.post("/api/visits/v03_clean_visit/run").json()
    box = next(p["photo_id"] for p in clean["result"]["photos"] if "photo_house_connection_box" in p["slots"])
    vid = client.post("/api/visits/v03_clean_visit/copy", json={"without_photos": [box]}).json()["visit"]["id"]
    tok = client.post(f"/api/visits/{vid}/request-photo", json={"item_id": "photo_house_connection_box", "slot_label": "House connection box"}).json()["token"]

    buf = io.BytesIO()
    Image.new("RGB", (64, 48), (120, 130, 140)).save(buf, "JPEG")  # any picture: the stand-in has no label for it
    assert client.post(f"/api/request/{tok}/upload", files={"file": ("IMG_0001.jpg", buf.getvalue(), "image/jpeg")}).status_code == 200
    after = client.get(f"/api/visits/{vid}").json()
    slot = after["result"]["items"]["photo_house_connection_box"]
    sent = after["visit"]["photos"][-1]["id"]
    assert slot["status"] == "needs_human" and slot["value"] == [sent]  # filed where it was asked for, not trusted blindly
    assert after["overview"]["stage"] == "decide"

    accepted = client.patch(f"/api/visits/{vid}/items/photo_house_connection_box", json={"value": [sent]}).json()
    assert accepted["result"]["items"]["photo_house_connection_box"]["status"] == "corrected"
    assert accepted["overview"]["stage"] == "ready"


def test_unified_multi_item_homeowner_form(client):
    """One homeowner link collects both a missing photo and a missing question in a single mobile form."""
    clean = client.post("/api/visits/v03_clean_visit/run").json()
    box = next(i for i, p in enumerate(clean["result"]["photos"]) if "photo_house_connection_box" in p["slots"])
    original = Path(store.get_visit("v03_clean_visit").photos[box].path)
    copy = client.post("/api/visits/v03_clean_visit/copy", json={"without_photos": [clean["result"]["photos"][box]["photo_id"]]}).json()
    vid = copy["visit"]["id"]

    req = client.post(
        f"/api/visits/{vid}/request-photo",
        json={
            "items": [
                {"item_id": "photo_house_connection_box", "label": "House connection box", "kind": "photo", "zone_label": "Meter cabinet"},
                {"item_id": "project_timeline", "label": "Desired start", "kind": "info", "item_type": "Radio", "options": ["ASAP", "3-6 months"], "zone_label": "Customer & paperwork"},
            ],
            "custom_note": "Please take the photo straight-on.",
        },
    ).json()
    tok = req["token"]
    assert req["status"] == "pending" and len(req["items"]) == 2
    assert "House connection box" in req["message"] and "Desired start" in req["message"]

    page = client.get(f"/request/{tok}")
    assert page.status_code == 200 and "House connection box" in page.text and "Desired start" in page.text

    # 1. Homeowner answers the missing question first -> still pending overall until photo arrives
    ans = client.post(f"/api/request/{tok}/answer", json={"item_id": "project_timeline", "value": "ASAP"})
    assert ans.status_code == 200
    mid = client.get(f"/api/request/{tok}").json()
    assert mid["status"] == "pending"
    assert mid["items"][1]["status"] == "answered"

    # 2. Homeowner uploads the missing photo in the same form -> entire request completes
    with original.open("rb") as fh:
        up = client.post(
            f"/api/request/{tok}/upload",
            data={"item_id": "photo_house_connection_box"},
            files={"file": (original.name, fh, "image/jpeg")},
        )
    assert up.status_code == 200
    done = client.get(f"/api/request/{tok}").json()
    assert done["status"] == "uploaded"
    assert all(it["status"] in ("uploaded", "answered") for it in done["items"])

    # Visit now has the homeowner's follow-up reply in the transcript AND both fields resolved
    after = client.get(f"/api/visits/{vid}").json()
    assert any("follow-up form" in s["speaker"].lower() for s in after["visit"]["transcript"])
    assert after["result"]["items"]["project_timeline"]["value"] == "ASAP"
    assert after["result"]["items"]["photo_house_connection_box"]["status"] == "filled"


def test_tavily_regulatory_guidance_lookup_cache_and_sanitization(client, tmp_path, monkeypatch):
    from copilot import research

    monkeypatch.setattr(research, "CACHE_DIR", tmp_path / "tavily_cache")
    monkeypatch.delenv("TAVILY_API_KEY", raising=False)
    assert client.get("/api/status").json()["tavily"] is False
    assert client.post("/api/guidance", json={"code": "asbestos_suspect"}).status_code == 502
    assert client.post("/api/guidance", json={}).status_code == 400
    assert client.post("/api/guidance", json={"query": "x" * (research.MAX_QUERY + 1)}).status_code == 400

    monkeypatch.setenv("TAVILY_API_KEY", "tvly-test-key")
    assert client.get("/api/status").json()["tavily"] is True

    calls = []

    class FakeResp:
        status_code = 200
        text = "ok"

        def json(self):
            return {
                "answer": "Under TRGS 519, mounting PV on asbestos-cement roofs is prohibited.",
                "results": [
                    {
                        "title": "BAuA TRGS 519 Guidance",
                        "url": "https://www.baua.de/trgs-519",
                        "content": "Work on asbestos cement roofs requires certified abatement before solar installation.",
                    },
                    {
                        "title": "Unsafe link",
                        "url": "javascript:alert(1)",
                        "content": "should be dropped",
                    },
                ],
            }

    def fake_post(url, json, headers, timeout):
        calls.append((url, json, headers))
        return FakeResp()

    monkeypatch.setattr(research.httpx, "post", fake_post)

    first = client.post("/api/guidance", json={"code": "asbestos_suspect"})
    assert first.status_code == 200
    body = first.json()
    assert body["provider"] == "tavily" and body["cached"] is False
    assert "TRGS 519" in body["answer"] and body["topic"] == "TRGS 519 · Asbestos"
    assert len(body["sources"]) == 1 and body["sources"][0]["domain"] == "baua.de"
    assert len(calls) == 1 and calls[0][2]["Authorization"] == "Bearer tvly-test-key"

    # Second call uses cache without hitting Tavily again; fresh=True forces a live call
    second = client.post("/api/guidance", json={"code": "asbestos_suspect"}).json()
    assert second["cached"] is True and len(calls) == 1
    refreshed = client.post("/api/guidance", json={"code": "asbestos_suspect", "fresh": True}).json()
    assert refreshed["cached"] is False and len(calls) == 2


def test_create_visit_from_audio_recording_and_playback(client, monkeypatch):
    from copilot import voice

    monkeypatch.setattr(
        voice,
        "transcribe_conversation",
        lambda audio, filename="visit.wav": (
            "[00:00] Consultant: Do you own the house?\n[00:06] Homeowner: Yes, we own it since 2010.",
            "gemini",
        ),
    )

    # 1. Pre-transcribe endpoint returns speaker-diarized transcript
    tr = client.post("/api/transcribe-visit", files={"file": ("site.wav", b"RIFF....WAVEfmt ", "audio/wav")})
    assert tr.status_code == 200
    assert tr.json()["segments"] == 2 and tr.json()["provider"] == "gemini"

    # 2. Creating a visit with audio auto-transcribes and exposes playable audio_url
    made = client.post(
        "/api/visits",
        data={"title": "Baumann: audio-first visit", "checklist": "own"},
        files={"audio": ("site.wav", b"RIFF....WAVEfmt ", "audio/wav")},
    )
    assert made.status_code == 200
    body = made.json()
    vid = body["visit"]["id"]
    assert body["visit"]["audio_url"] == f"/api/visits/{vid}/audio"
    assert len(body["visit"]["transcript"]) == 2
    assert client.get(f"/api/visits/{vid}/audio").status_code == 200
    cards = {v["id"]: v for v in client.get("/api/visits").json()}
    assert cards[vid]["has_audio"] is True
    assert client.delete(f"/api/visits/{vid}").json() == {"deleted": vid}
