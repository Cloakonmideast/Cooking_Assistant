"""Guided profile setup over the authenticated web kitchen socket."""

from __future__ import annotations

from contextlib import closing

from fastapi.testclient import TestClient

from _helpers import make_db
from test_kitchen_app import H, _pcm, app_client, signup, socket


def setup_state(ws):
    return ws.until(lambda msg: msg["type"] == "setup")["setup"]


def start(ws, *, voice=False):
    assert setup_state(ws) is None
    assert ws.action("profile_setup_start", {"voice_consent": voice})["ok"]
    draft = setup_state(ws)
    assert draft["field"] == "display_name"
    return draft


def type_answer(ws, text):
    ws.say(text)
    return setup_state(ws)


def test_typed_setup_is_a_confirmed_draft_and_affects_recipe_generation():
    with closing(make_db()) as db, app_client(db) as client:
        signup(client, "cook@example.com")
        with socket(client, screen="setup") as ws:
            start(ws)
            assert type_answer(ws, "Call me Anika")["field"] == "allergies"
            assert type_answer(ws, "I'm allergic to Peanuts")["pending_profile"]["allergies"] == ["Peanuts"]
            corrected = type_answer(ws, "not Peanuts, Tree Nuts")
            assert corrected["field"] == "intolerances"
            assert corrected["pending_profile"]["allergies"] == ["Tree Nuts"]
            type_answer(ws, "Lactose intolerance")
            assert type_answer(ws, "pescatarian")["pending_profile"]["diets"] == ["pescatarian"]
            type_answer(ws, "mushrooms")
            assert not type_answer(ws, "remove mushrooms")["pending_profile"]["dislikes"]
            assert type_answer(ws, "skip")["field"] == "pantry"
            assert "pantry" in type_answer(ws, "repeat")["reply"]
            assert type_answer(ws, "go back")["field"] == "preferences"
            assert "Tree Nuts" in type_answer(ws, "what did I say?")["reply"]
            type_answer(ws, "I like south Indian food and quick meals")
            type_answer(ws, "rice and cumin")
            assert type_answer(ws, "fifty-one")["field"] == "usual_servings"
            ready = type_answer(ws, "four people")
            assert ready["field"] is None and ready["question"].endswith("Shall I save this?")
            assert type_answer(ws, "no")["done"] is False
            saved = client.get("/api/profile").json()
            assert not saved["allergies"] and not saved["onboarded"]
            assert type_answer(ws, "yes")["done"]

        saved = client.get("/api/profile").json()
        assert saved["allergies"] == ["Tree Nuts"] and saved["intolerances"] == ["Lactose intolerance"]
        assert saved["onboarded"] and saved["usual_servings"] == 4 and saved["display_name"] == "Anika"
        assert saved["preferences"] == ["south indian food", "quick meals"]
        assert client.get("/api/auth/me").json()["onboarded"]
        response = client.post("/api/cooks", json={"generate": {"dish": "kheer"}})
        assert response.status_code in (200, 201), response.text
        cook = response.json()
        for name in ("cashews", "milk"):
            assert not any(name in item["name"].lower() for item in cook["ingredients"])
            assert not any(name in step["text"].lower() for step in cook["steps"])
        assert not cook["warnings"]


def test_scripted_voice_can_complete_and_confirm_every_field():
    phrases = ["Nisha", "Sesame", "none", "vegetarian", "skip", "curries", "onions", "two", "yes"]
    with closing(make_db()) as db, app_client(db) as client:
        signup(client, "voice@example.com")
        assert client.post("/api/dev/voice-script", json={"phrases": phrases}).json() == {"queued": len(phrases)}
        with socket(client, screen="setup") as ws:
            start(ws, voice=True)
            ws.until(lambda msg: msg["type"] == "segment" and "name" in msg["segment"]["text"])
            ws.send({"type": "voice_start", "sample_rate": 16000})
            ws.until(lambda msg: msg["type"] == "voice_state" and msg["listening"])
            for field in ("allergies", "intolerances", "diets", "dislikes", "preferences", "pantry", "usual_servings", None, None):
                for frame in _pcm(400, True) + _pcm(800, False):
                    ws.ws.send_bytes(frame)
                state = setup_state(ws)
                assert state["field"] == field
                if not state["done"]:
                    assert not client.get("/api/profile").json()["onboarded"]
            assert state["done"]
            ws.send({"type": "voice_stop"})
        saved = client.get("/api/profile").json()
        assert saved["allergies"] == ["Sesame"] and saved["voice_consent"]
        assert saved["usual_servings"] == 2 and saved["onboarded"]


def test_reconnect_restores_setup_and_other_accounts_cannot_see_it():
    with closing(make_db()) as db, app_client(db) as client:
        signup(client, "owner@example.com")
        with socket(client, screen="setup") as ws:
            start(ws)
            type_answer(ws, "Sana")
            type_answer(ws, "Kiwi")
        with closing(TestClient(client.app, headers=H)) as guest:
            signup(guest, "guest@example.com")
            with socket(guest, screen="setup") as ws:
                assert setup_state(ws) is None
                ws.say("yes")
                ws.until(lambda msg: msg["type"] == "error")
            assert not guest.get("/api/profile").json()["onboarded"]
        with socket(client, screen="setup") as ws:
            own = setup_state(ws)
            assert own["field"] == "intolerances"
            assert own["pending_profile"]["allergies"] == ["Kiwi"]
            assert ws.action("profile_setup_cancel")["ok"]
            assert setup_state(ws) is None
        assert client.get("/api/profile").json()["allergies"] == []


def test_pending_voice_consent_does_not_grant_voice_when_disabled():
    with closing(make_db()) as db, app_client(db) as client:
        signup(client, "consent@example.com")
        with socket(client, screen="setup") as ws:
            start(ws)
            ws.send({"type": "voice_start", "sample_rate": 16000})
            blocked = ws.until(lambda msg: msg["type"] == "voice_state" and msg.get("error"))
            assert not blocked["listening"]
            assert "Enable voice" in blocked["error"]
