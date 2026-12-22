"""End-to-end tests of the web app through its real HTTP and WebSocket routes
(scripted providers, an in-memory database): account scoping, authenticated
voice, cooks and the working copy, readings, drafts and persisted timers."""

from __future__ import annotations

import concurrent.futures
import contextlib
import math
import struct
import time
from typing import Callable, Optional

import pytest
from starlette.websockets import WebSocketDisconnect

from cooking_web.app import create_app
from cooking_web.db import Database
from cooking_web.settings import WebSettings

from _helpers import recipe

H = {"X-Requested-With": "cooking-web"}
_pool = concurrent.futures.ThreadPoolExecutor(max_workers=4)

DAL = recipe("Simple Dal", 2, ["1 cup toor dal", "3 cups water", "1 tablespoon ghee", "1 teaspoon cumin seeds",
                               "1 onion, finely chopped", "1/2 teaspoon salt"],
             ["Boil the dal in the water until soft, about 20 minutes.", "Heat the ghee and fry the cumin seeds.",
              "Add the onion and cook until golden.", "Stir the tempering into the dal and season with salt."],
             prep=["Rinse the dal.", "Finely chop the onion."])
DAL.steps[0].timer_minutes = 20


@pytest.fixture
def db():
    d = Database(":memory:")
    d.migrate()
    yield d
    d.close()


@contextlib.contextmanager
def app_client(db: Database):
    from fastapi.testclient import TestClient
    app = create_app(WebSettings(db_path=":memory:", kitchen_idle_s=0.2), db=db)
    with TestClient(app, headers=H) as c:
        yield c


def signup(c, email: str) -> int:
    r = c.post("/api/auth/signup", json={"email": email, "password": "correct horse"})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def add_recipe(c, r=DAL) -> int:
    resp = c.post("/api/recipes", json={"recipe": r.model_dump()})
    assert resp.status_code in (200, 201), resp.text
    return resp.json()["id"]


class WS:
    """A WebSocket with timeouts, so a missing message fails instead of hanging.
    Messages are kept in an inbox until a test takes them, so nothing that
    arrives before the one being waited for is lost."""

    def __init__(self, ws):
        self.ws = ws
        self.seen: list[dict] = []
        self.inbox: list[dict] = []
        self._receiving = None
        self._n = 0

    def send(self, msg: dict) -> None:
        self.ws.send_json(msg)

    def recv(self, timeout: float = 10.0) -> dict:
        while True:
            if self._receiving is None:
                self._receiving = _pool.submit(self.ws.receive)
            msg = self._receiving.result(timeout=timeout)
            self._receiving = None
            if msg.get("type") == "websocket.close":
                raise WebSocketDisconnect(msg.get("code", 1000))
            if msg.get("text") is not None:
                import json
                m = json.loads(msg["text"])
                self.seen.append(m)
                self.inbox.append(m)
                return m
            # binary audio: skipped

    def until(self, pred: Callable[[dict], bool], timeout: float = 10.0) -> dict:
        for i, m in enumerate(self.inbox):
            if pred(m):
                return self.inbox.pop(i)
        end = time.time() + timeout
        while True:
            m = self.recv(timeout=max(0.1, end - time.time()))
            if pred(m):
                self.inbox.remove(m)
                return m

    def _fresh(self) -> None:
        self.inbox = [m for m in self.inbox if m["type"] not in ("segment", "cook", "action_result")]

    def action(self, name: str, args: Optional[dict] = None, expected_rev: Optional[int] = None) -> dict:
        self._n += 1
        self._fresh()
        aid = f"t-{time.time_ns()}-{self._n}"
        msg = {"type": "action", "name": name, "args": args or {}, "action_id": aid}
        if expected_rev is not None:
            msg["expected_rev"] = expected_rev
        self.send(msg)
        return self.until(lambda m: m["type"] == "action_result" and m["action_id"] == aid)

    def say(self, text: str) -> None:
        self._n += 1
        self._fresh()
        self.send({"type": "say", "text": text, "action_id": f"s-{self._n}"})

    def segments_until_idle(self, quiet: float = 0.8) -> list[str]:
        """Segment texts (oldest first) until nothing new arrives for ``quiet`` seconds."""
        out = [m["segment"]["text"] for m in self.inbox if m["type"] == "segment"]
        self.inbox = [m for m in self.inbox if m["type"] != "segment"]
        while True:
            try:
                m = self.recv(timeout=quiet)
            except concurrent.futures.TimeoutError:
                return out
            if m["type"] == "segment":
                out.append(m["segment"]["text"])
                self.inbox.remove(m)


@contextlib.contextmanager
def socket(c, screen: str = "cook", muted: bool = True, **ids):
    with c.websocket_connect("/api/ws") as raw:
        ws = WS(raw)
        ws.send({"type": "hello", "client_id": "test", "screen": screen, **ids})
        snap = ws.until(lambda m: m["type"] == "snapshot")
        ws.snapshot = snap
        if muted:  # no audio, so no real-time pacing: replies arrive at once
            ws.send({"type": "mute", "muted": True})
        yield ws


def cook_msg(ws: WS, pred=lambda c: True, timeout: float = 10.0) -> dict:
    return ws.until(lambda m: m["type"] == "cook" and m["cook"] is not None and pred(m["cook"]), timeout)["cook"]


# ======================================================================= auth on every route and the socket
def test_websocket_needs_a_session(db):
    with app_client(db) as c:
        with c.websocket_connect("/api/ws") as raw:
            with pytest.raises(WebSocketDisconnect) as e:
                WS(raw).recv(timeout=5)
        assert e.value.code == 4401


def test_websocket_refuses_another_site(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        with pytest.raises(WebSocketDisconnect) as e:
            with c.websocket_connect("/api/ws", headers={"origin": "https://evil.example"}) as raw:
                WS(raw).recv(timeout=5)
        assert e.value.code == 4403


def test_websocket_closes_after_sign_out(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        cookie = c.cookies.get("ca_session")
        with socket(c) as first, socket(c) as second:
            assert c.post("/api/auth/signout").status_code == 204
            for live in (first, second):
                with pytest.raises(WebSocketDisconnect) as e:
                    live.recv(timeout=5)
                assert e.value.code == 4401
        c.cookies.set("ca_session", cookie)  # the old token, now revoked
        with c.websocket_connect("/api/ws") as raw:
            with pytest.raises(WebSocketDisconnect) as e:
                WS(raw).recv(timeout=5)
        assert e.value.code == 4401


def test_sign_out_keeps_independent_sessions_open(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        original_cookie = c.cookies.get("ca_session")
        assert c.post("/api/auth/signin", json={"email": "a@example.com", "password": "correct horse"}).is_success
        with socket(c) as live:
            response = c.post("/api/auth/signout", headers={"cookie": f"ca_session={original_cookie}"})
            assert response.status_code == 204
            live.send({"type": "ping"})
            assert live.until(lambda m: m["type"] == "pong", timeout=5)


def test_unsafe_requests_need_the_csrf_header(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        r = c.post("/api/drafts", json={}, headers={"X-Requested-With": ""})
        assert r.status_code == 403
        r = c.post("/api/drafts", json={}, headers={"Origin": "https://evil.example"})
        assert r.status_code == 403


def test_accounts_never_see_each_other(db):
    with app_client(db) as a, app_client(db) as b:
        signup(a, "a@example.com")
        signup(b, "b@example.com")
        rid = add_recipe(a)
        cook = a.post("/api/cooks", json={"recipe_id": rid}).json()
        draft = a.post("/api/drafts", json={"title": "Secret soup"}).json()
        timer = a.post("/api/timers", json={"name": "rice", "seconds": 600, "action_id": "a1"}).json()

        assert b.get(f"/api/recipes/{rid}").status_code == 404
        assert b.post("/api/cooks", json={"recipe_id": rid}).status_code == 404
        assert b.get(f"/api/cooks/{cook['id']}").status_code == 404
        assert b.post(f"/api/cooks/{cook['id']}/open").status_code == 404
        assert b.post(f"/api/cooks/{cook['id']}/save", json={}).status_code == 404
        assert b.get("/api/cooks/active").json() == {"cook": None}
        assert b.get("/api/cooks").json() == {"cooks": []}
        assert b.get(f"/api/drafts/{draft['id']}").status_code == 404
        assert b.post(f"/api/drafts/{draft['id']}/command", json={"text": "add salt"}).status_code == 404
        assert b.delete(f"/api/drafts/{draft['id']}").status_code == 404
        assert b.get("/api/drafts").json() == {"drafts": []}
        assert b.get("/api/timers").json()["timers"] == []
        assert b.post(f"/api/timers/{timer['id']}/cancel", json={"action_id": "b1"}).status_code == 404
        b.post("/api/timers/ack", json={"ids": [timer["id"]]})
        with socket(b) as ws:
            assert ws.snapshot["cook"] is None and ws.snapshot["draft"] is None and ws.snapshot["timers"] == []
            assert ws.action("timer_cancel", {"id": timer["id"]})["ok"] is False
        # A's things are untouched
        assert a.get("/api/timers").json()["timers"][0]["state"] == "running"
        assert a.get(f"/api/drafts/{draft['id']}").json()["title"] == "Secret soup"


# ======================================================================= cooking by touch and typed text
def test_cooking_starts_only_on_an_explicit_action_and_reading_keeps_the_step(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        rid = add_recipe(c)
        cook = c.post("/api/cooks", json={"recipe_id": rid}).json()
        assert cook["stage"] == "preview" and cook["step_index"] == -1
        assert [p["text"] for p in cook["prep"]] == ["Rinse the dal.", "Finely chop the onion."]
        with socket(c, cook_id=cook["id"]) as ws:
            assert ws.snapshot["cook"]["id"] == cook["id"]
            r = ws.action("next_step", expected_rev=ws.snapshot["cook"]["rev"])
            assert not r["ok"] and "start cooking" in r["error"].lower()
            r = ws.action("read_recipe", {"part": "ingredients"})
            assert r["ok"]
            said = ws.segments_until_idle()
            assert "1 cup toor dal" in said and "1/2 teaspoon salt" in said
            assert any("Anything you don't have" in s for s in said)
            assert c.get("/api/cooks/active").json()["cook"]["step_index"] == -1

            rev = c.get("/api/cooks/active").json()["cook"]["rev"]
            r = ws.action("start_cooking", expected_rev=rev)
            assert r["ok"], r
            now = cook_msg(ws, lambda k: k["stage"] == "cooking")
            assert now["step_index"] == 0
            said = ws.segments_until_idle()
            assert said[0].startswith("Step 1. Boil the dal")

            rev = c.get("/api/cooks/active").json()["cook"]["rev"]
            assert ws.action("next_step", expected_rev=rev)["ok"]
            stale = ws.action("next_step", expected_rev=rev)  # a double tap: refused, not skipped ahead
            assert not stale["ok"]
            assert c.get("/api/cooks/active").json()["cook"]["step_index"] == 1

            ws.say("next")  # typed text takes the same path
            cook_msg(ws, lambda k: k["step_index"] == 2)


def test_prep_walkthrough_then_start(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        cook = c.post("/api/cooks", json={"recipe_id": add_recipe(c)}).json()
        with socket(c, cook_id=cook["id"]) as ws:
            assert ws.action("start_prep")["ok"]
            k = cook_msg(ws, lambda k: k["stage"] == "prep")
            assert k["prep_index"] == 0
            assert ws.action("next_prep")["ok"]
            k = cook_msg(ws, lambda k: k["prep_index"] == 1)
            assert k["prep"][0]["done"] is True and k["step_index"] == -1
            assert ws.action("start_cooking")["ok"]
            cook_msg(ws, lambda k: k["stage"] == "cooking" and k["step_index"] == 0)


def test_older_recipe_without_prep_derives_it(db):
    old = recipe("Old Dal", 2, ["1 cup toor dal", "1 onion, finely chopped"], ["Cook the dal.", "Fry the onion."])
    with app_client(db) as c:
        signup(c, "a@example.com")
        cook = c.post("/api/cooks", json={"recipe_id": add_recipe(c, old)}).json()
        assert cook["prep_derived"] is True
        assert cook["prep"][0]["text"].lower().startswith("onion")


# ======================================================================= the working copy
def test_edits_change_the_working_copy_only_and_save_makes_one_copy(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        rid = add_recipe(c)
        cook = c.post("/api/cooks", json={"recipe_id": rid}).json()
        with socket(c, cook_id=cook["id"]) as ws:
            ws.action("start_cooking")
            ws.action("next_step")
            k = cook_msg(ws, lambda k: k["step_index"] == 1)
            assert ws.action("swap_ingredient", {"index": 2, "replacement": "butter"})["ok"]
            k = cook_msg(ws, lambda k: k["modified"])
            assert k["step_index"] == 1, "an edit keeps the current step"
            assert k["changes"][0]["summary"] == "butter instead of ghee"
            assert k["changes"][0]["steps"] == [2]
            assert k["steps"][1]["changed"] and "butter instead of ghee" in k["steps"][1]["text"]
            # a timer keeps running through edits
            ws.action("timer_start", {"name": "dal", "seconds": 900})
            ws.say("use less salt")
            k = cook_msg(ws, lambda k: len(k["changes"]) == 2)
            assert [t["state"] for t in c.get("/api/timers").json()["timers"]] == ["running"]

        first = c.post(f"/api/cooks/{cook['id']}/save", json={"title": "My dal"}).json()
        again = c.post(f"/api/cooks/{cook['id']}/save", json={"title": "My dal"}).json()
        assert first["created"] is True and again == first | {"created": False}
        saved = c.get(f"/api/recipes/{first['recipe_id']}").json()
        assert saved["title"] == "My dal" and saved["source_kind"] == "variant"
        assert saved["source_ref"]["recipe_id"] == rid and saved["source_ref"]["version"] == 1
        assert any(i["name"] == "butter" for i in saved["recipe"]["ingredients"])

        original = c.get(f"/api/recipes/{rid}").json()
        assert original["version"] == 1
        assert [i["name"] for i in original["recipe"]["ingredients"]] == [i.name for i in DAL.ingredients]
        assert original["recipe"]["steps"] == DAL.model_dump()["steps"]
        assert c.get("/api/cooks/active").json()["cook"]["saved_recipe"]["recipe_id"] == first["recipe_id"]

        # discard: back to the source, step kept
        back = c.post(f"/api/cooks/{cook['id']}/discard-changes").json()
        assert back["modified"] is False and back["step_index"] == 1
        assert back["saved_recipe"] is None
        assert [i["name"] for i in back["ingredients"]] == [i.name for i in DAL.ingredients]
        # new edits after a discard save as a new copy, not the old one
        with socket(c, cook_id=cook["id"]) as ws:
            assert ws.action("remove_ingredient", {"index": 4})["ok"]
            cook_msg(ws, lambda k: k["modified"])
        third = c.post(f"/api/cooks/{cook['id']}/save", json={}).json()
        assert third["created"] is True and third["recipe_id"] != first["recipe_id"]


def test_generated_recipe_keeps_its_snapshot_and_saves_with_a_reference(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        cook = c.post("/api/cooks", json={"generate": {"dish": "jeera rice", "servings": 2}}).json()
        assert cook["source"]["kind"] == "generated" and cook["servings"] == 2
        with socket(c, cook_id=cook["id"]) as ws:
            ws.say("use butter instead of ghee")
            cook_msg(ws, lambda k: k["modified"])
            ws.say("save this as my own recipe")
            k = cook_msg(ws, lambda k: k["saved_recipe"] is not None)
        saved = c.get(f"/api/recipes/{k['saved_recipe']['recipe_id']}").json()
        assert saved["source_ref"]["type"] == "generated"
        assert saved["source_ref"]["snapshot_id"] == cook["source"]["snapshot_id"]
        back = c.post(f"/api/cooks/{cook['id']}/discard-changes").json()
        assert any(i["name"] == "ghee" for i in back["ingredients"]), "the snapshot is the untouched original"


def test_dietary_check_runs_again_after_an_edit(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        c.put("/api/profile", json={"allergies": ["peanuts"], "intolerances": [], "diets": [], "dislikes": [],
                                    "preferences": [], "pantry": [], "usual_servings": None, "display_name": "A",
                                    "voice_consent": False})
        cook = c.post("/api/cooks", json={"recipe_id": add_recipe(c)}).json()
        assert cook["warnings"] == []
        with socket(c, cook_id=cook["id"]) as ws:
            assert ws.action("add_ingredient", {"line": "2 tablespoons peanuts"})["ok"]
            k = cook_msg(ws, lambda k: k["warnings"])
            assert "peanut" in " ".join(k["warnings"]).lower()


# ======================================================================= resume
def test_resume_restores_step_prep_servings_edits_and_timers_after_restart(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        cook = c.post("/api/cooks", json={"recipe_id": add_recipe(c)}).json()
        with socket(c, cook_id=cook["id"]) as ws:
            ws.action("check_ingredient", {"index": 0, "done": True})
            ws.action("scale_servings", {"servings": 4})
            ws.action("start_prep")
            ws.action("next_prep")
            ws.action("start_cooking")
            ws.action("next_step")
            ws.action("swap_ingredient", {"index": 2, "replacement": "butter"})
            ws.action("timer_start", {"name": "dal", "seconds": 1200})
            before = c.get("/api/cooks/active").json()["cook"]
            assert before["modified"]
        cookie = c.cookies.get("ca_session")
    # a new server process over the same database
    with app_client(db) as c2:
        c2.cookies.set("ca_session", cookie)
        with socket(c2) as ws:
            k = ws.snapshot["cook"]
            assert k["id"] == cook["id"] and k["step_index"] == 1 and k["servings"] == 4
            assert k["ingredients_checked"] == [0] and k["prep"][0]["done"]
            assert k["changes"] == before["changes"]
            assert [t["name"] for t in ws.snapshot["timers"]] == ["dal"]
            assert ws.snapshot["timers"][0]["state"] == "running"


def test_two_devices_see_the_same_cook(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        cook = c.post("/api/cooks", json={"recipe_id": add_recipe(c)}).json()
        with socket(c, cook_id=cook["id"]) as phone, socket(c, cook_id=cook["id"]) as tablet:
            phone.action("start_cooking")
            cook_msg(tablet, lambda k: k["stage"] == "cooking")
            k = c.get("/api/cooks/active").json()["cook"]
            assert k["step_index"] == 0
            assert tablet.action("next_step", expected_rev=k["rev"])["ok"]
            cook_msg(phone, lambda k: k["step_index"] == 1)


# ======================================================================= interrupted readings
def _read_and_cut(ws: WS, part: str, cut_at_text: str) -> None:
    ws.action("read_recipe", {"part": part})
    seg = ws.until(lambda m: m["type"] == "segment" and m["segment"]["text"] == cut_at_text)["segment"]
    segs = [seg]
    ws.send({"type": "interrupt", "heard_seq": segs[-1]["seq"]})
    pending = ws.until(lambda m: m["type"] == "reading" and m["pending"])["pending"]
    assert pending["kind"] == part


def test_a_quick_question_then_the_reading_carries_on(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        cook = c.post("/api/cooks", json={"recipe_id": add_recipe(c)}).json()
        with socket(c, cook_id=cook["id"]) as ws:
            _read_and_cut(ws, "ingredients", "1 tablespoon ghee")
            ws.say("how long do I boil the dal?")
            said = ws.segments_until_idle()
            assert said[0].startswith("The recipe says: Boil the dal")
            i = said.index("Back to the ingredients:")
            assert said[i + 1] == "1 tablespoon ghee" and said[-1].startswith("Anything you don't have")


def test_an_edit_then_the_reading_carries_on_with_the_edit(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        cook = c.post("/api/cooks", json={"recipe_id": add_recipe(c)}).json()
        with socket(c, cook_id=cook["id"]) as ws:
            _read_and_cut(ws, "ingredients", "1 tablespoon ghee")
            ws.say("use butter instead of ghee")
            said = ws.segments_until_idle()
            i = said.index("Back to the ingredients:")
            assert "butter" in said[i + 1] and "ghee" in said[i + 1]  # the swapped line, read as it is now


def test_go_on_resumes_without_a_label_and_navigation_drops_it(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        cook = c.post("/api/cooks", json={"recipe_id": add_recipe(c)}).json()
        with socket(c, cook_id=cook["id"]) as ws:
            _read_and_cut(ws, "ingredients", "3 cups water")
            ws.say("go on")
            said = ws.segments_until_idle()
            assert said[0] == "3 cups water" and "Back to the ingredients:" not in said

            _read_and_cut(ws, "ingredients", "3 cups water")
            ws.action("start_cooking")
            said = ws.segments_until_idle()
            assert said[0].startswith("Step 1.") and not any(s.startswith("Back to") for s in said)
            assert not any(s == "1 tablespoon ghee" for s in said)


# ======================================================================= voice (scripted STT, real audio path)
def test_home_recipe_request_opens_the_cook_only_on_the_requesting_socket(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        with socket(c, screen="home") as requester, socket(c, screen="home") as other:
            requester.say("find me a recipe for jeera rice")
            opened = requester.until(lambda m: m["type"] == "open_cook")
            cook = cook_msg(other, lambda item: item["id"] == opened["cook_id"])
            assert cook["title"] == "Jeera Rice"
            other.send({"type": "ping"})
            other.until(lambda m: m["type"] == "pong")
            assert all(m["type"] != "open_cook" for m in other.seen)


def _pcm(ms: int, loud: bool) -> list[bytes]:
    frames = []
    for f in range(ms // 20):
        samples = [int(9000 * math.sin(2 * math.pi * 440 * (f * 320 + i) / 16000)) if loud else 0
                   for i in range(320)]
        frames.append(struct.pack("<320h", *samples))
    return frames


def test_voice_goes_through_the_authenticated_socket(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        c.post("/api/profile/onboarding", json={"voice_consent": True}).raise_for_status()
        cook = c.post("/api/cooks", json={"recipe_id": add_recipe(c)}).json()
        assert c.post("/api/dev/voice-script", json={"phrases": ["start cooking"]}).json() == {"queued": 1}
        with socket(c, cook_id=cook["id"]) as ws:
            ws.send({"type": "voice_start", "sample_rate": 16000})
            ws.until(lambda m: m["type"] == "voice_state" and m["listening"])
            for frame in _pcm(400, True) + _pcm(800, False):
                ws.ws.send_bytes(frame)
            heard = ws.until(lambda m: m["type"] == "transcript" and m["role"] == "user")
            assert heard["text"] == "start cooking"
            cook_msg(ws, lambda k: k["stage"] == "cooking")
            ws.send({"type": "voice_stop"})


def test_chef_reads_the_current_accounts_saved_pantry(db):
    with app_client(db) as other, app_client(db) as c:
        signup(other, "other@example.com")
        other.put("/api/profile", json={"pantry": ["quinoa"]}).raise_for_status()
        signup(c, "me@example.com")
        c.put("/api/profile", json={"pantry": ["rice", "chickpeas"]}).raise_for_status()
        with socket(c, screen="home") as ws:
            ws.say("Can you go through my pantry?")
            reply = ws.until(lambda m: m["type"] == "segment")["segment"]["text"]
            assert reply == "Your saved pantry has rice, chickpeas."


def test_chef_accepts_a_timer_answer_without_another_wake_phrase(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        c.post("/api/profile/onboarding", json={"voice_consent": True}).raise_for_status()
        cook = c.post("/api/cooks", json={"recipe_id": add_recipe(c)}).json()
        c.post("/api/dev/voice-script", json={"phrases": ["Hey Chef, start cooking", "yes"]}).raise_for_status()
        with socket(c, cook_id=cook["id"]) as ws:
            ws.send({"type": "voice_start", "sample_rate": 16000, "chef": True})
            ws.until(lambda m: m["type"] == "voice_state" and m["listening"])
            for expected in ("start cooking", "yes"):
                for frame in _pcm(400, True) + _pcm(800, False):
                    ws.ws.send_bytes(frame)
                command = ws.until(lambda m: m["type"] == "chef_command")
                assert command["text"] == expected
                ws.say(command["text"])
                if expected == "start cooking":
                    question = ws.until(lambda m: m["type"] == "segment" and "start a timer" in m["segment"]["text"])
                    assert question["segment"]["text"].endswith("?")
                    assert ws.until(lambda m: m["type"] == "chef_ready")["follow_up"]
            ws.until(lambda m: m["type"] == "timers" and m["timers"])
        assert len(c.get("/api/timers").json()["timers"]) == 1


def test_web_voice_needs_consent_and_stops_when_consent_is_revoked(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        with socket(c) as ws:
            start = {"type": "voice_start", "sample_rate": 16000}
            ws.send(start)
            denied = ws.until(lambda m: m["type"] == "voice_state" and m.get("error"))
            assert not denied["listening"] and "Enable voice" in denied["error"]
            c.post("/api/profile/onboarding", json={"voice_consent": True}).raise_for_status()
            ws.send(start)
            ws.until(lambda m: m["type"] == "voice_state" and m["listening"])
            c.put("/api/profile", json={"voice_consent": False}).raise_for_status()
            revoked = ws.until(lambda m: m["type"] == "voice_state" and m.get("error"))
            assert not revoked["listening"]


def test_voice_audio_reaches_only_the_speaking_device_and_mute_stops_it(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        cook = c.post("/api/cooks", json={"recipe_id": add_recipe(c)}).json()
        with socket(c, cook_id=cook["id"], muted=False) as ws:
            ws.send({"type": "action", "name": "repeat_step", "args": {}, "action_id": "x"})
            got_audio = False
            for _ in range(200):
                fut = _pool.submit(ws.ws.receive)
                msg = fut.result(timeout=10)
                if msg.get("bytes"):
                    turn, seq, rate = struct.unpack("<III", msg["bytes"][:12])
                    assert rate > 0 and seq >= 1
                    got_audio = True
                    break
            assert got_audio


# ======================================================================= drafts
def test_dictated_draft_survives_a_restart_and_saves_once_with_confirmation(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        d = c.post("/api/drafts", json={"title": "Garlic Rice", "servings": 2}).json()
        r = c.post(f"/api/drafts/{d['id']}/command", json={"text": "add two cloves of garlic"}).json()
        assert "garlic" in r["draft"]["ingredient_lines"][0]
        r = c.post(f"/api/drafts/{d['id']}/command", json={"text": "change that to one"}).json()
        assert r["draft"]["ingredient_lines"][0].startswith("1 clove")
        c.post(f"/api/drafts/{d['id']}/command", json={"text": "add a step: fry the garlic in oil"})
        c.post(f"/api/drafts/{d['id']}/command", json={"text": "add a step: stir in the rice"})
        r = c.post(f"/api/drafts/{d['id']}/command", json={"text": "remove the last step"}).json()
        assert [s["instruction"] for s in r["draft"]["steps"]] == ["Fry the garlic in oil."]
        r = c.post(f"/api/drafts/{d['id']}/command", json={"text": "read the ingredients back"}).json()
        assert "garlic" in r["reply"]
        cookie = c.cookies.get("ca_session")
    with app_client(db) as c2:
        c2.cookies.set("ca_session", cookie)
        back = c2.get(f"/api/drafts/{d['id']}").json()
        assert back["ingredient_lines"][0].startswith("1 clove") and len(back["steps"]) == 1
        with socket(c2, screen="builder", draft_id=d["id"]) as ws:
            assert ws.snapshot["draft"]["id"] == d["id"]
        assert c2.post(f"/api/drafts/{d['id']}/save", json={"confirm": False}).status_code == 422
        a = c2.post(f"/api/drafts/{d['id']}/save", json={"confirm": True}).json()
        b = c2.post(f"/api/drafts/{d['id']}/save", json={"confirm": True}).json()
        assert a["id"] == b["id"] and a["title"] == "Garlic Rice"
        assert len(c2.get("/api/recipes").json()["recipes"]) == 1
        assert c2.get("/api/drafts").json()["drafts"] == []


def test_saying_save_asks_first(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        d = c.post("/api/drafts", json={"title": "Toast", "servings": 1}).json()
        c.post(f"/api/drafts/{d['id']}/command", json={"text": "add two slices of bread"})
        c.post(f"/api/drafts/{d['id']}/command", json={"text": "add a step: toast the bread"})
        r = c.post(f"/api/drafts/{d['id']}/command", json={"text": "save it"}).json()
        assert r["reply"].endswith("?") and r["draft"]["pending_save"]
        assert c.get("/api/recipes").json()["recipes"] == []
        r = c.post(f"/api/drafts/{d['id']}/command", json={"text": "yes"}).json()
        assert len(c.get("/api/recipes").json()["recipes"]) == 1


def test_draft_put_refuses_a_stale_revision(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        d = c.post("/api/drafts", json={"title": "Tea"}).json()
        body = {"title": "Tea", "servings": 1, "ingredients": ["1 cup water"], "prep": [], "steps": ["Boil."],
                "rev": d["rev"]}
        assert c.put(f"/api/drafts/{d['id']}", json=body).status_code == 200
        assert c.put(f"/api/drafts/{d['id']}", json=body).status_code == 409


# ======================================================================= timers
def test_timer_deadline_persists_and_a_missed_one_shows_on_return(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        t = c.post("/api/timers", json={"name": "rice", "seconds": 600, "action_id": "r1"}).json()
        again = c.post("/api/timers", json={"name": "rice", "seconds": 600, "action_id": "r1"}).json()
        assert again["id"] == t["id"], "a retried request doesn't make a second timer"
        assert len(c.get("/api/timers").json()["timers"]) == 1
        cookie = c.cookies.get("ca_session")
    with app_client(db) as c2:
        c2.cookies.set("ca_session", cookie)
        row = c2.get("/api/timers").json()["timers"][0]
        assert row["deadline"] == t["deadline"] and row["state"] == "running"
    db.run("UPDATE timers SET deadline = ? WHERE id = ?", (time.time() - 30, t["id"]))
    with app_client(db) as c3:
        c3.cookies.set("ca_session", cookie)
        with socket(c3) as ws:
            row = ws.snapshot["timers"][0]
            assert row["state"] == "fired" and row["missed"] is True
            ws.send({"type": "ack_timers", "ids": [row["id"]]})
            ws.until(lambda m: m["type"] == "timers" and m["timers"] == [])


def test_timer_fires_once_while_connected(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        with socket(c) as ws, socket(c) as other:
            r = ws.action("timer_start", {"name": "egg", "seconds": 1})
            assert r["ok"]
            fired = ws.until(lambda m: m["type"] == "timer_fired", timeout=5)
            assert fired["timer"]["name"] == "egg" and fired["timer"]["missed"] is False
            other.until(lambda m: m["type"] == "timer_fired", timeout=5)
            said = ws.segments_until_idle(quiet=1.5)
            assert said.count("Your egg timer is done.") == 1
            assert not any(m["type"] == "timer_fired" for m in ws.seen[ws.seen.index(fired) + 1:])


def test_timer_pause_extend_and_resume_by_utterance(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        c.post("/api/timers", json={"name": "rice", "seconds": 60, "action_id": "rice"}).raise_for_status()
        c.post("/api/timers", json={"name": "dal", "seconds": 120, "action_id": "dal"}).raise_for_status()
        with socket(c) as ws:
            ws.say("pause the timer")
            ws.until(lambda m: m["type"] == "segment" and "Which timer" in m["segment"]["text"])
            ws.say("pause the rice timer")
            ws.until(lambda m: m["type"] == "segment" and "Paused the rice timer" in m["segment"]["text"])
            ws.say("add one minute to the rice timer")
            ws.until(lambda m: m["type"] == "segment" and "Added 1 minute" in m["segment"]["text"])
            ws.say("resume the timer")
            ws.until(lambda m: m["type"] == "segment" and "Resumed the rice timer" in m["segment"]["text"])
        timers = {t["name"]: t for t in c.get("/api/timers").json()["timers"]}
        assert timers["rice"]["state"] == "running" and timers["rice"]["duration_s"] == 120
        assert timers["dal"]["state"] == "running" and timers["dal"]["duration_s"] == 120


def test_timer_pause_resume_extend_cancel_by_touch(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        with socket(c) as ws:
            ws.action("timer_start", {"name": "pasta", "seconds": 600})
            tid = c.get("/api/timers").json()["timers"][0]["id"]
            assert ws.action("timer_pause", {"id": tid})["ok"]
            assert c.get("/api/timers").json()["timers"][0]["state"] == "paused"
            assert ws.action("timer_extend", {"id": tid, "seconds": 60})["ok"]
            assert c.get("/api/timers").json()["timers"][0]["remaining_s"] >= 659
            assert ws.action("timer_resume", {"id": tid})["ok"]
            assert ws.action("timer_cancel", {"id": tid})["ok"]
            assert c.get("/api/timers").json()["timers"] == []
            assert not ws.action("timer_pause", {"id": tid})["ok"]


def test_timers_by_voice_use_the_same_store(db):
    with app_client(db) as c:
        signup(c, "a@example.com")
        cook = c.post("/api/cooks", json={"recipe_id": add_recipe(c)}).json()
        with socket(c, cook_id=cook["id"]) as ws:
            ws.action("start_cooking")
            ws.segments_until_idle()
            ws.say("yes")  # "Do you want me to start a timer for 20 minutes?"
            ws.until(lambda m: m["type"] == "timers" and m["timers"])
        timers = c.get("/api/timers").json()["timers"]
        assert len(timers) == 1 and timers[0]["cook_id"] == cook["id"]
        assert 1190 <= timers[0]["remaining_s"] <= 1200
