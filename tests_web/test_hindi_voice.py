import pytest

from cooking_agent.config import Settings, make_stt
from cooking_web.kitchen.hindi import CHEF_WAKE, canonical_command
from test_kitchen_app import _pcm, add_recipe, app_client, db, signup, socket


@pytest.mark.parametrize(("text", "command"), [
    ("पाँच मिनट का टाइमर लगाओ।", "set a timer for 5 minutes"),
    ("२ मिनट का timer लगा दो", "set a timer for 2 minutes"),
    ("paanch minute ka timer laga do", "set a timer for 5 minutes"),
    ("टाइमर सेट करो तीस सेकंड के लिए", "set a timer for 30 seconds"),
    ("अगला स्टेप बताओ", "next step"),
    ("अगला step बताओ.", "next step"),
    ("dobara batao", "repeat the step"),
    ("ingredients बताओ", "read ingredients"),
    ("मेरी pantry में क्या है?", "read my pantry"),
    ("pantry खोलो", "open pantry"),
    ("timer बंद करो", "cancel timer"),
    ("टाइमर फिर शुरू करो", "resume timer"),
    ("हाँ।", "yes"),
    ("हाँ, timer लगा दो।", "start the timer"),
    ("hi", "hi"),
    ("अभी नहीं", "not yet"),
    ("दाल में कितना नमक डालूँ?", "दाल में कितना नमक डालूँ?"),
    ("पाँच मिनट का टाइमर मत लगाओ", "पाँच मिनट का टाइमर मत लगाओ"),
    ("set a timer for 5 minutes", "set a timer for 5 minutes"),
])
def test_bilingual_aliases(text, command):
    assert canonical_command(text) == command


@pytest.mark.parametrize("text", ["Hey Chef, अगला स्टेप", "हे शेफ। अगला स्टेप", "हे शेफ़, अगला स्टेप"])
def test_wake_phrase(text):
    wake = CHEF_WAKE.match(text)
    assert wake and text[wake.end():] == "अगला स्टेप"
    assert not CHEF_WAKE.match("हे शेफर्ड")


def test_deepgram_multilingual_default_and_english_override(monkeypatch):
    monkeypatch.setenv("DEEPGRAM_API_KEY", "test-key")
    monkeypatch.delenv("DEEPGRAM_STT_LANGUAGE", raising=False)
    params = make_stt(Settings.from_env()).params
    assert params["language"] == "multi" and params["language_hint"] == ("en", "hi")
    monkeypatch.setenv("DEEPGRAM_STT_LANGUAGE", "en")
    params = make_stt(Settings.from_env()).params
    assert params["language"] == "en" and "language_hint" not in params


def test_hindi_answer_starts_timer_without_another_wake_phrase(db):
    with app_client(db) as client:
        signup(client, "cook@example.com")
        client.post("/api/profile/onboarding", json={"voice_consent": True}).raise_for_status()
        cook = client.post("/api/cooks", json={"recipe_id": add_recipe(client)}).raise_for_status().json()
        client.post("/api/dev/voice-script", json={"phrases": ["हे शेफ़, खाना बनाना शुरू करो", "हाँ", "Hey Chef, अगला स्टेप"]}).raise_for_status()
        with socket(client, cook_id=cook["id"]) as ws:
            ws.send({"type": "voice_start", "sample_rate": 16000, "chef": True})
            ws.until(lambda event: event["type"] == "voice_state" and event["listening"])
            for command in ("start cooking", "yes", "next step"):
                for frame in _pcm(400, True) + _pcm(800, False):
                    ws.ws.send_bytes(frame)
                decoded = ws.until(lambda event: event["type"] == "chef_command")
                assert decoded["command"] == command
                ws.say(decoded["text"])
                if command == "start cooking":
                    assert ws.until(lambda event: event["type"] == "chef_ready")["follow_up"]
                if command == "yes":
                    ws.until(lambda event: event["type"] == "timers" and event["timers"])
            ws.until(lambda event: event["type"] == "cook" and event["cook"]["step_index"] == 1)
        assert len(client.get("/api/timers").json()["timers"]) == 1


def test_mixed_negation_does_not_advance_the_recipe(db):
    with app_client(db) as client:
        signup(client, "cook@example.test")
        cook = client.post("/api/cooks", json={"recipe_id": add_recipe(client)}).raise_for_status().json()
        with socket(client, cook_id=cook["id"]) as ws:
            assert ws.action("start_cooking")["ok"]
            ws.say("next step मत बताओ")
            ws.until(lambda event: event["type"] == "segment")
            assert client.get(f"/api/cooks/{cook['id']}").json()["step_index"] == 0
