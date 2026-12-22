import os
from contextlib import closing
from io import BytesIO
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from PIL import Image

from cooking_web.app import create_app
from cooking_web.db import Database
from cooking_web.migrate_postgres import copy_sqlite
from cooking_web.postgres import PostgresDatabase
from cooking_web.settings import WebSettings
from test_community import seed
from test_kitchen_app import H, app_client, signup, socket


@pytest.fixture
def postgres_url():
    url = os.environ.get("CHEF_TEST_POSTGRES_URL")
    if not url:
        pytest.skip("Set CHEF_TEST_POSTGRES_URL to a disposable local Postgres server with CREATEDB access")
    import psycopg
    from psycopg import sql
    from psycopg.conninfo import conninfo_to_dict, make_conninfo

    params = conninfo_to_dict(url)
    assert params.get("host") in {"127.0.0.1", "localhost", "::1"}
    name = f"chef_test_{uuid4().hex}"
    with psycopg.connect(url, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        try:
            yield make_conninfo(url, dbname=name)
        finally:
            admin.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(name)))


def test_copy_sqlite_then_use_postgres(tmp_path, postgres_url):
    source_path = tmp_path / "web.db"
    with closing(Database(source_path)) as source:
        source.migrate()
        with app_client(source) as client:
            uid = signup(client, "chef@example.test")
            token = client.cookies.get("ca_session")
            client.put("/api/profile", json={"pantry": ["rice", "chickpeas"]}).raise_for_status()
            recipe_id = seed(client)["id"]
            photo = BytesIO()
            Image.new("RGB", (32, 16), "yellow").save(photo, format="PNG")
            post = client.post(f"/api/community/recipes/{recipe_id}/publish",
                               data={"version": 1, "public_author": "chef", "tags": "vegetarian"},
                               files={"photo_file": ("dish.png", photo.getvalue(), "image/png")}).raise_for_status().json()
            path = f"/api/community/posts/{post['id']}"
            client.post(path + "/comments", json={"body": "Lovely dal"}).raise_for_status()
            photo_bytes = client.get(path + "/photo").raise_for_status().content
            cook = client.post("/api/cooks", json={"recipe_id": recipe_id}).raise_for_status().json()
            with socket(client, cook_id=cook["id"]) as ws:
                assert ws.action("timer_start", {"name": "dal", "seconds": 90})["ok"]
            client.post("/api/shopping/from-recipe", json={"recipe_id": recipe_id}).raise_for_status()
            deleted_id = seed(client, "Deleted recipe")["id"]
            client.delete(f"/api/recipes/{deleted_id}").raise_for_status()

    with closing(PostgresDatabase(postgres_url)) as dst:
        assert len(dst.migrate()) == 3
        assert dst.migrate() == []
        dst.run("SET extra_float_digits TO 0")  # Supabase pooler session default
        counts = copy_sqlite(source_path, dst)
        assert counts["users"] == counts["recipes"] == counts["timers"] == counts["community_comments"] == 1
        with pytest.raises(ValueError, match="already in use"):
            copy_sqlite(source_path, dst)

    with TestClient(create_app(WebSettings(database_url=postgres_url)), headers=H) as client:
        client.cookies.set("ca_session", token)
        assert client.get("/api/auth/me").raise_for_status().json()["id"] == uid
        assert client.get("/api/profile").json()["pantry"] == ["rice", "chickpeas"]
        results = client.get("/api/search", params={"q": "simmering toor"}).raise_for_status().json()["results"]
        assert any(row["recipe_id"] == recipe_id and row["kind"] == "step" for row in results)
        assert all("<b>" not in row["snippet"] for row in results)
        assert client.get(path + "/photo").raise_for_status().content == photo_bytes
        assert client.get(path).json()["comments"][0]["body"] == "Lovely dal"
        client.put(path + "/reaction", json={"made": True, "liked": True}).raise_for_status()
        assert client.get(path).json()["like_count"] == 1
        listing = client.get("/api/community/posts?q=peanut&tag=vegetarian").raise_for_status().json()
        assert listing["posts"][0]["id"] == post["id"]
        answer = client.post("/api/ask", json={"question": "How long to simmer Garden Dal?", "community": True})
        assert answer.raise_for_status().json()["citations"][0]["post_id"] == post["id"]
        assert client.get("/api/timers").json()["timers"][0]["cook_id"] == cook["id"]
        assert client.get("/api/shopping").raise_for_status().json()["items"]
        assert seed(client, "Fresh recipe")["id"] > deleted_id
        signup(client, "other@example.test")
        assert client.get(f"/api/recipes/{recipe_id}").status_code == 404
        assert client.get("/api/search", params={"q": "Garden Dal"}).json()["results"] == []
