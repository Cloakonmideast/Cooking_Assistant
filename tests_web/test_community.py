from contextlib import closing
from io import BytesIO

from fastapi.testclient import TestClient
from PIL import Image

from cooking_web import db as database
from cooking_agent.recipe import Recipe
from _helpers import add_cook, recipe
from test_kitchen_app import H, app_client, db, signup, socket


def seed(client, title="Garden Dal", notes="private family note"):
    r = recipe(title, 2, ["1 cup toor dal", "2 tablespoons peanut oil"],
               ["Simmer the toor dal for 15 minutes.", "Add the peanut oil."], ["Rinse the toor dal."])
    r.steps[0].timer_minutes = 15
    return client.post("/api/recipes", json={"recipe": r.model_dump(), "notes": notes}).raise_for_status().json()


def publish(client, rid, **overrides):
    preview = client.get(f"/api/community/recipes/{rid}/preview").raise_for_status().json()
    return client.post(f"/api/community/recipes/{rid}/publish", data={"version": preview["version"],
                       "public_author": preview["author"], "tags": "quick meals, Vegetarian", **overrides})


def second_browser(client):
    browser = TestClient(client.app, headers=H)
    browser.portal = client.portal
    return closing(browser)


def test_public_preview_search_and_unpublish_preserve_private_data(db):
    with app_client(db) as author, second_browser(author) as other:
        signup(author, "author@example.test")
        stored = seed(author)
        rid = stored["id"]
        assert other.get(f"/api/community/recipes/{rid}/preview").status_code == 401
        signup(other, "other@example.test")
        assert other.get(f"/api/community/recipes/{rid}/preview").status_code == 404
        assert other.post(f"/api/community/recipes/{rid}/publish", data={"version": 1, "public_author": "other"}).status_code == 404
        preview = author.get(f"/api/community/recipes/{rid}/preview").json()
        assert {"notes", "source_ref", "email", "profile", "source_recipe_id"}.isdisjoint(preview)
        assert author.post(f"/api/community/recipes/{rid}/publish", data={"version": 2, "public_author": "author"}).status_code == 409
        assert author.post(f"/api/community/recipes/{rid}/publish", data={"version": 1, "public_author": "Spoof"}).status_code == 409
        post = publish(author, rid).raise_for_status().json()
        assert publish(author, rid).json() == post
        pid = post["id"]
        url = f"/api/community/posts/{pid}"
        with second_browser(author) as anonymous:
            detail = anonymous.get(url).raise_for_status().json()
            for key in ("title", "servings", "ingredient_lines", "prep", "steps", "author", "attribution"):
                assert detail[key] == preview[key]
            assert detail["author"] == "author"
            assert "private family note" not in str(detail)
            assert anonymous.post(f"{url}/cook", json={}).status_code == 401
            assert [p["id"] for p in anonymous.get("/api/community/posts?q=peanut&tag=vegetarian").json()["posts"]] == [pid]
            assert anonymous.get("/api/community/posts?q=private").json()["posts"] == []
        assert other.delete(url).status_code == 404
        assert author.delete(url).status_code == 204
        assert other.get(url).status_code == 404
        assert author.get("/api/community/posts?q=toor").json()["posts"] == []
        assert author.get(f"/api/recipes/{rid}").json()["notes"] == "private family note"


def test_community_cook_and_private_copy_pin_the_published_revision(db):
    with app_client(db) as author, second_browser(author) as guest:
        signup(author, "author@example.test")
        signup(guest, "guest@example.test")
        guest.put("/api/profile", json={"allergies": ["peanuts"]}).raise_for_status()
        stored = seed(author)
        rid = stored["id"]
        pid = publish(author, rid).json()["id"]
        url = f"/api/community/posts/{pid}"
        copy = guest.post(f"{url}/copy", json={}).raise_for_status().json()
        assert guest.post(f"{url}/copy", json={}).json() == copy | {"created": False}
        assert author.get(f"/api/recipes/{copy['recipe_id']}").status_code == 404
        assert guest.get(f"/api/recipes/{copy['recipe_id']}").json()["source_ref"]["post_id"] == pid
        cook = guest.post(f"{url}/cook", json={}).raise_for_status().json()
        assert cook["source"]["kind"] == "community" and cook["source"]["revision"] == 1
        assert any("peanut" in warning.lower() for warning in cook["warnings"])
        with socket(guest, cook_id=cook["id"]) as ws:
            assert ws.action("start_cooking")["ok"]
            assert ws.action("swap_ingredient", {"index": 1, "replacement": "olive oil"})["ok"]
            assert ws.action("timer_start", {"name": "dal", "seconds": 90})["ok"]
        cooked = f"/api/cooks/{cook['id']}"
        variant = guest.post(cooked + "/save", json={"title": "My garden dal"}).raise_for_status().json()
        ref = guest.get(f"/api/recipes/{variant['recipe_id']}").json()["source_ref"]
        assert ref["post_id"] == pid and ref["author"] == "author"
        data = stored["recipe"] | {"title": "Updated Dal"}
        author.put(f"/api/recipes/{rid}", json={"recipe": data}).raise_for_status()
        assert guest.get(url).json()["title"] == "Garden Dal"
        assert publish(author, rid).json() == {"id": pid, "revision": 2}
        assert guest.get(url).json()["title"] == "Updated Dal"
        author.delete(url).raise_for_status()
        assert guest.post(f"{url}/copy", json={}).status_code == 404
        restored = guest.post(cooked + "/discard-changes").raise_for_status().json()
        assert restored["title"] == "Garden Dal" and restored["step_index"] == 0
        assert restored["ingredients"][1]["name"] == "peanut oil"
        assert guest.get("/api/timers").json()["timers"][0]["name"] == "dal"


def test_community_feedback_report_and_moderation(db):
    with app_client(db) as author, second_browser(author) as reader:
        aid = signup(author, "author@example.test")
        signup(reader, "reader@example.test")
        author.app.state.cooking.settings.community_moderator_user_id = aid
        pid = publish(author, seed(author)["id"]).json()["id"]
        url = f"/api/community/posts/{pid}"
        like = {"made": True, "liked": True}
        assert reader.put(url + "/reaction", json={"made": False, "liked": True}).status_code == 422
        reader.put(url + "/reaction", json=like).raise_for_status()
        reader.put(url + "/reaction", json=like).raise_for_status()
        assert author.get(url).json()["like_count"] == 1
        assert reader.get(url).json()["made"] is True
        reader.put(url + "/reaction", json={"made": False, "liked": False}).raise_for_status()
        assert author.get(url).json()["made_count"] == 0
        message = "<script>text, not markup</script>"
        first = reader.post(url + "/comments", json={"body": message}).raise_for_status().json()
        comment_path = f"{url}/comments/{first['id']}"
        assert first["body"] == message and first["can_edit"]
        assert author.put(comment_path, json={"body": "edited by wrong person"}).status_code == 404
        assert author.delete(comment_path).status_code == 404
        reader.put(comment_path, json={"body": "Updated review"}).raise_for_status()
        assert author.get(url).json()["comments"][0]["body"] == "Updated review"
        assert reader.post(comment_path + "/report", json={"reason": "spam"}).status_code == 422
        author.post(comment_path + "/report", json={"reason": "spam"}).raise_for_status()
        author.post(comment_path + "/report", json={"reason": "other"}).raise_for_status()
        assert reader.get("/api/community/moderation").status_code == 403
        queued = author.get("/api/community/moderation").json()["reports"]
        assert len(queued) == 1
        author.post(f"/api/community/moderation/{queued[0]['id']}", json={"action": "hide"}).raise_for_status()
        assert reader.get(url).json()["comments"] == []
        assert author.get("/api/community/moderation").json()["reports"] == []
        second = reader.post(url + "/comments", json={"body": "Deleted review"}).json()
        reader.delete(f"{url}/comments/{second['id']}").raise_for_status()
        assert reader.get(url).json()["comment_count"] == 0


def test_public_photo_is_validated_and_hidden_when_unpublished(db):
    with app_client(db) as client:
        signup(client, "author@example.test")
        rid = seed(client)["id"]
        url = f"/api/community/recipes/{rid}/publish"
        fields = {"version": 1, "public_author": "author"}
        assert client.post(url, data=fields, files={"photo_file": ("dish.svg", b"<svg/>", "image/svg+xml")}).status_code == 422
        data = BytesIO()
        Image.new("RGB", (32, 16), "yellow").save(data, format="PNG")
        posted = client.post(url, data=fields, files={"photo_file": ("dish.png", data.getvalue(), "image/png")})
        pid = posted.raise_for_status().json()["id"]
        public = f"/api/community/posts/{pid}"
        photo = client.get(public + "/photo").raise_for_status()
        assert photo.headers["content-type"] == "image/jpeg" and photo.content.startswith(b"\xff\xd8")
        client.delete(public).raise_for_status()
        assert client.get(public + "/photo").status_code == 404
        assert client.get(f"/api/community/recipes/{rid}/photo").status_code == 200


def test_community_answers_are_opt_in_and_cite_only_current_public_recipes(db):
    with app_client(db) as client:
        signup(client, "author@example.test")
        rid = seed(client)["id"]
        seed(client, "Secret Curry", "pantry secrets")
        pid = publish(client, rid).json()["id"]
        path = "/api/ask"
        private = client.post(path, json={"question": "How long does the dal simmer?"}).raise_for_status().json()
        assert private["citations"][0]["recipe_id"] is not None and private["citations"][0]["post_id"] is None
        community = client.post(path, json={"question": "How long does the dal simmer?", "community": True}).raise_for_status().json()
        assert community["citations"][0]["post_id"] == pid and community["citations"][0]["number"] == 1
        with socket(client) as ws:
            ws.say("search community recipes for how long the dal simmers")
            spoken = ws.until(lambda msg: msg["type"] == "segment")
            assert "15 minutes" in spoken["segment"]["text"]
        assert not client.post(path, json={"question": "pantry secrets", "community": True}).json()["grounded"]
        client.delete(f"/api/community/posts/{pid}").raise_for_status()
        assert not client.post(path, json={"question": "dal simmer", "community": True}).json()["grounded"]


def test_upgrade_preserves_existing_recipes_and_cooks(tmp_path, monkeypatch):
    migrations = database.migration_files()
    monkeypatch.setattr(database, "migration_files", lambda: migrations[:2])
    path = tmp_path / "phase1.db"
    with closing(database.Database(path)) as existing:
        existing.migrate()
        with app_client(existing) as client:
            uid = signup(client, "author@example.test")
            stored = seed(client)
            rid = stored["id"]
            cook_id = add_cook(existing, uid, Recipe.model_validate(stored["recipe"]), recipe_id=rid)
    monkeypatch.setattr(database, "migration_files", lambda: migrations)
    with closing(database.Database(path)) as upgraded:
        assert upgraded.migrate() == ["0003_community.sql"]
        assert upgraded.migrate() == []
        with app_client(upgraded) as client:
            assert client.post("/api/auth/signin", json={"email": "author@example.test", "password": "correct horse"}).status_code == 200
            assert client.get(f"/api/cooks/{cook_id}").json()["source"]["recipe_id"] == rid
            assert publish(client, rid).raise_for_status().json()["revision"] == 1
