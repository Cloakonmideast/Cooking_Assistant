"""Recipe writes and cooking edits through the authenticated web API."""

import pytest

from cooking_agent.recipe import parse_ingredient_line
from cooking_web.recipes import get_version

from test_kitchen_app import DAL, _pcm, add_recipe, app_client, cook_msg, db, signup, socket


def test_recipe_routes_parse_text_and_keep_unchanged_structured_lines(db):
    with app_client(db) as client:
        uid = signup(client, "cook@example.com")
        lines = ["1½ cups basmati rice, rinsed", "a pinch of salt"]
        payload = {"title": "Rice bowl", "servings": 2, "ingredients": lines, "steps": [{"instruction": "Boil."}]}
        created = client.post("/api/recipes", json={"recipe": payload})
        assert created.status_code == 201, created.text
        assert created.json()["recipe"]["ingredients"] == [
            parse_ingredient_line(line).model_dump() for line in lines
        ]

        structured = DAL.model_dump()
        structured["ingredients"][0]["original"] = "Dal, see cook's note"
        structured["ingredients"][1]["original"] = "Dal, see cook's note"
        initial = client.post("/api/recipes", json={"recipe": structured}).json()
        rid = initial["id"]
        unchanged, changed = initial["ingredient_lines"][:2], "3½ tsp cumin, ground"
        result = client.put(f"/api/recipes/{rid}", json={"recipe": {
            **payload, "ingredients": [*unchanged, changed],
        }})

        assert result.status_code == 200, result.text
        assert result.json()["version"] == 2
        assert result.json()["recipe"]["ingredients"] == [
            *structured["ingredients"][:2], parse_ingredient_line(changed).model_dump(),
        ]
        assert get_version(db, uid, rid, 1).model_dump() == structured

        invalid = client.put(f"/api/recipes/{rid}", json={"recipe": {**payload, "ingredients": [" "]}})
        assert invalid.status_code == 422
        assert client.get(f"/api/recipes/{rid}").json()["version"] == 2


@pytest.mark.parametrize(("utterance", "amount", "unit", "scaled"), [
    ("use butter instead of ghee", 1, "tablespoon", "2 tablespoons butter"),
    ("use 3 tsp butter instead of ghee", 3, "tsp", "6 tsp butter"),
])
def test_spoken_swaps_use_original_or_explicit_quantities(db, utterance, amount, unit, scaled):
    with app_client(db) as client:
        signup(client, "cook@example.com")
        client.post("/api/profile/onboarding", json={"voice_consent": True}).raise_for_status()
        rid = add_recipe(client)
        cook = client.post("/api/cooks", json={"recipe_id": rid}).json()
        assert client.post("/api/dev/voice-script", json={"phrases": [utterance]}).status_code == 200
        with socket(client, cook_id=cook["id"]) as ws:
            assert ws.action("scale_servings", {"servings": 4})["ok"]
            ws.send({"type": "voice_start", "sample_rate": 16000})
            ws.until(lambda msg: msg["type"] == "voice_state" and msg["listening"])
            for frame in _pcm(400, True) + _pcm(800, False):
                ws.ws.send_bytes(frame)
            edited = cook_msg(ws, lambda result: result["modified"])
            assert edited["ingredients"][2]["quantity"] == amount
            assert edited["ingredients"][2]["unit"] == unit
            assert edited["ingredient_lines"][2] == f"{scaled}, instead of ghee"
            assert edited["changes"][-1]["steps"] == [2]
        assert client.get(f"/api/recipes/{rid}").json()["ingredient_lines"][2] == "1 tablespoon ghee"


@pytest.mark.parametrize("finish_via", ["touch", "typed", "rest"])
def test_last_step_finishes_consistently_and_keeps_timers(db, finish_via):
    with app_client(db) as client:
        signup(client, "cook@example.com")
        single_step = DAL.model_copy(update={"steps": DAL.steps[:1]})
        rid = add_recipe(client, single_step)
        cook_id = client.post("/api/cooks", json={"recipe_id": rid}).json()["id"]
        url = f"/api/cooks/{cook_id}"
        assert client.post(f"{url}/finish").status_code == 409
        with socket(client, cook_id=cook_id) as ws:
            assert ws.action("start_cooking")["ok"]
            ws.until(lambda msg: msg["type"] == "turn_state" and msg["state"] == "listening")
            assert ws.action("timer_start", {"name": "dal", "seconds": 60})["ok"]
            if finish_via == "touch":
                assert ws.action("next_step", expected_rev=client.get(url).json()["rev"])["ok"]
            elif finish_via == "typed":
                ws.say("next")
            else:
                assert client.post(f"{url}/finish").status_code == 200
            done = cook_msg(ws, lambda result: result["stage"] == "done")
            assert done["status"] == "finished"
            assert done["step_index"] == 0
            if finish_via != "rest":
                ws.until(lambda msg: msg["type"] == "turn_state" and msg["state"] == "listening")
        assert client.get("/api/cooks/active").json()["cook"] is None
        assert client.get("/api/cooks").json()["cooks"] == []
        assert client.get("/api/timers").json()["timers"][0]["state"] == "running"
        final = client.get(url).json()
        assert client.post(f"{url}/finish").json() == final

    with app_client(db) as restarted:
        assert restarted.post("/api/auth/signin", json={"email": "cook@example.com", "password": "correct horse"}).is_success
        assert restarted.get(url).json()["stage"] == "done"
        assert restarted.post(f"{url}/save", json={}).is_success
        assert restarted.get(url).json()["status"] == "finished"
