"""Shopping list: merging, servings refresh, edits and checks that survive it."""

import pytest
from fastapi import HTTPException

import _samples
from _helpers import add_cook, add_user, make_client, make_db, make_state, recipe, save
from cooking_web import shopping
from cooking_web.db import jloads
from cooking_web.shopping import add_from_source, add_manual, list_sources, load_source, refresh_source


@pytest.fixture
def db():
    return make_db()


@pytest.fixture
def uid(db):
    return add_user(db, "cook@example.com")


RICE = recipe("Rice Bowl", 2, ["1 cup basmati rice", "2 tbsp ghee", "1 1/2 tsp cumin seeds", "salt to taste",
                               "1 onion, sliced"], ["Cook the rice."])


def texts(items):
    return {i["name"]: i["text"] for i in items}


def row(db, item_id):
    return db.one("SELECT * FROM shopping_items WHERE id = ?", (item_id,))


def test_manual_items_are_parsed_and_ordered(db, uid):
    a = add_manual(db, uid, "2 cups basmati rice")
    b = add_manual(db, uid, "  milk ")
    assert (a["quantity"], a["unit"], a["name"], a["source"]) == (2.0, "cups", "basmati rice", "manual")
    assert (b["text"], b["quantity"], b["name"]) == ("milk", None, "milk")
    r = row(db, a["id"])
    assert r["match_key"] == "basmati rice" and r["position"] < row(db, b["id"])["position"]


def test_from_recipe_scales_and_stores_base_amounts(db, uid):
    rid = save(db, uid, RICE)
    items = add_from_source(db, uid, load_source(db, uid, f"recipe:{rid}"), servings=6)
    t = texts(items)
    assert t["basmati rice"] == "3 cups basmati rice"
    assert t["ghee"] == "6 tbsp ghee" and t["cumin seeds"] == "4 and 1/2 tsp cumin seeds"
    r = db.one("SELECT * FROM shopping_items WHERE name = 'basmati rice'")
    assert (r["base_quantity"], r["quantity"], r["servings"], r["base_servings"]) == (1.0, 3.0, 6, 2)
    assert r["source_key"] == f"recipe:{rid}" and r["source_title"] == "Rice Bowl" and r["match_key"] == "basmati rice"
    # a recipe's own servings keep the published line as written
    default = add_from_source(db, uid, load_source(db, uid, f"recipe:{rid}"))
    assert {i["servings"] for i in default} == {6}  # re-adding keeps the servings already chosen
    assert list_sources(db, uid) == [{"key": f"recipe:{rid}", "title": "Rice Bowl", "servings": 6}]


def test_adding_the_same_source_again_does_not_duplicate(db, uid):
    rid = save(db, uid, RICE)
    src = load_source(db, uid, f"recipe:{rid}")
    first = add_from_source(db, uid, src)
    second = add_from_source(db, uid, src)
    assert sorted(i["id"] for i in first) == sorted(i["id"] for i in second)
    assert db.one("SELECT COUNT(*) FROM shopping_items")[0] == len(RICE.ingredients)


def test_chosen_lines_only(db, uid):
    rid = save(db, uid, RICE)
    items = add_from_source(db, uid, load_source(db, uid, f"recipe:{rid}"), lines=[0, 4])
    assert {i["name"] for i in items} == {"basmati rice", "onion"}
    with pytest.raises(HTTPException) as e:
        add_from_source(db, uid, load_source(db, uid, f"recipe:{rid}"), lines=[99])
    assert e.value.status_code == 422


def test_duplicate_ingredient_lines_in_a_recipe_merge(db, uid):
    r = recipe("Salty", 2, ["1 tsp salt", "1 tsp salt", "2 tbsp oil", "1 cup oil"], ["Cook."])
    rid = save(db, uid, r)
    items = add_from_source(db, uid, load_source(db, uid, f"recipe:{rid}"))
    t = texts(items)
    assert len(items) == 2 and t["salt"] == "2 tsp salt" and t["oil"] == "2 tbsp oil"  # different units: first stands


def test_refresh_servings_keeps_checks_and_edits_and_drops_vanished(db, uid):
    rid = save(db, uid, RICE)
    key = f"recipe:{rid}"
    items = {i["name"]: i for i in add_from_source(db, uid, load_source(db, uid, key))}
    db.run("UPDATE shopping_items SET checked = 1 WHERE id = ?", (items["basmati rice"]["id"],))
    edited = shopping.patch_item(items["ghee"]["id"], shopping.ItemPatch(text="500 g good ghee"), uid,
                                 make_state(db))
    assert edited["user_edited"] and edited["quantity"] == 500 and edited["unit"] == "g"
    # the recipe loses cumin and onion (one unchecked and untouched; give onion a check)
    changed = recipe("Rice Bowl", 2, ["1 cup basmati rice", "2 tbsp ghee", "salt to taste", "1 onion, sliced"],
                     ["Cook the rice."])
    from cooking_web.recipes import update_recipe
    update_recipe(db, uid, rid, changed)
    db.run("UPDATE shopping_items SET checked = 1 WHERE id = ?", (items["onion"]["id"],))
    out = refresh_source(db, uid, key, 8)
    t = texts(out)
    assert t["basmati rice"] == "4 cups basmati rice"  # recomputed, still checked
    assert row(db, items["basmati rice"]["id"])["checked"] == 1
    assert t["good ghee"] == "500 g good ghee"  # user's edit kept
    assert row(db, items["ghee"]["id"])["servings"] == 8
    assert "cumin seeds" not in t and row(db, items["cumin seeds"]["id"]) is None  # vanished, unchecked, unedited
    assert "onion" in t  # present in the recipe: refreshed
    assert {i["servings"] for i in out} == {8}


def test_vanished_but_checked_or_edited_items_stay(db, uid):
    rid = save(db, uid, RICE)
    key = f"recipe:{rid}"
    items = {i["name"]: i for i in add_from_source(db, uid, load_source(db, uid, key))}
    db.run("UPDATE shopping_items SET checked = 1 WHERE id = ?", (items["cumin seeds"]["id"],))
    shopping.patch_item(items["onion"]["id"], shopping.ItemPatch(text="2 red onions"), uid, make_state(db))
    from cooking_web.recipes import update_recipe
    update_recipe(db, uid, rid, recipe("Rice Bowl", 2, ["1 cup basmati rice"], ["Cook."]))
    out = refresh_source(db, uid, key, 4)
    names = {i["name"] for i in out}
    assert names == {"basmati rice", "cumin seeds", "red onions"}
    # new ingredients in the source are not added by a refresh
    update_recipe(db, uid, rid, recipe("Rice Bowl", 2, ["1 cup basmati rice", "1 lime"], ["Cook."]))
    assert "lime" not in {i["name"] for i in refresh_source(db, uid, key, 4)}


def test_editing_a_recipe_item_keeps_it_tied_to_the_source(db, uid):
    rid = save(db, uid, RICE)
    key = f"recipe:{rid}"
    ghee = next(i for i in add_from_source(db, uid, load_source(db, uid, key)) if i["name"] == "ghee")
    shopping.patch_item(ghee["id"], shopping.ItemPatch(text="1 tub ghee"), uid, make_state(db))
    r = row(db, ghee["id"])
    assert r["match_key"] == "ghee" and r["user_edited"] == 1 and r["source_key"] == key
    refresh_source(db, uid, key, 10)
    assert row(db, ghee["id"])["text"] == "1 tub ghee"


def test_cook_source_uses_the_working_copy_and_its_servings(db, uid):
    working = recipe("Rice Bowl", 2, ["1 cup basmati rice", "2 tbsp butter"], ["Cook."])  # ghee swapped for butter
    cook = add_cook(db, uid, working, target_servings=4)
    items = add_from_source(db, uid, load_source(db, uid, f"cook:{cook}"))
    assert texts(items) == {"basmati rice": "2 cups basmati rice", "butter": "4 tbsp butter"}
    assert {i["servings"] for i in items} == {4} and items[0]["source_key"] == f"cook:{cook}"
    out = refresh_source(db, uid, f"cook:{cook}", 2)
    assert texts(out)["butter"] == "2 tbsp butter"


def test_ownership(db, uid):
    other = add_user(db, "other@example.com")
    rid = save(db, uid, RICE)
    cook = add_cook(db, uid, RICE)
    for key in (f"recipe:{rid}", f"cook:{cook}"):
        with pytest.raises(HTTPException) as e:
            load_source(db, other, key)
        assert e.value.status_code == 404
    mine = add_from_source(db, uid, load_source(db, uid, f"recipe:{rid}"))
    client, who = make_client(make_state(db), shopping.router)
    who["uid"] = other
    assert client.get("/api/shopping").json() == {"items": [], "sources": []}
    assert client.patch(f"/api/shopping/items/{mine[0]['id']}", json={"checked": True}).status_code == 404
    assert client.delete(f"/api/shopping/items/{mine[0]['id']}").status_code == 404
    assert client.post("/api/shopping/sources/servings", json={"key": f"recipe:{rid}", "servings": 4}).status_code == 404
    assert client.post("/api/shopping/from-recipe", json={"recipe_id": rid}).status_code == 404
    client.post("/api/shopping/clear-checked")
    assert db.one("SELECT COUNT(*) FROM shopping_items WHERE owner_id = ?", (uid,))[0] == len(RICE.ingredients)


def test_http_flow(db, uid):
    rid = save(db, uid, RICE)
    client, who = make_client(make_state(db), shopping.router)
    who["uid"] = uid
    assert client.post("/api/shopping/items", json={"text": "bread"}).status_code == 201
    r = client.post("/api/shopping/from-recipe", json={"recipe_id": rid, "servings": 4}).json()
    assert len(r["items"]) == 5
    assert client.post("/api/shopping/from-recipe", json={}).status_code == 422
    assert client.post("/api/shopping/from-recipe", json={"recipe_id": rid, "cook_id": 1}).status_code == 422
    first = r["items"][0]
    p = client.patch(f"/api/shopping/items/{first['id']}", json={"checked": True}).json()
    assert p["checked"] and not p["user_edited"]
    assert client.patch(f"/api/shopping/items/{first['id']}", json={"text": "  "}).status_code == 422
    lst = client.get("/api/shopping").json()
    assert lst["sources"] == [{"key": f"recipe:{rid}", "title": "Rice Bowl", "servings": 4}]
    assert [i["name"] for i in lst["items"]][0] == "bread"  # insertion order
    assert set(lst["items"][0]) == {"id", "text", "name", "quantity", "unit", "checked", "source", "source_key",
                                    "source_title", "servings", "user_edited"}
    assert client.post("/api/shopping/sources/servings", json={"key": f"recipe:{rid}", "servings": 0}).status_code == 422
    assert client.post("/api/shopping/sources/servings", json={"key": "bogus", "servings": 2}).status_code == 422
    out = client.post("/api/shopping/sources/servings", json={"key": f"recipe:{rid}", "servings": 2}).json()["items"]
    assert any(i["text"] == "1 cup basmati rice" and i["checked"] for i in out)
    assert client.post("/api/shopping/clear-checked").status_code == 204
    assert all(not i["checked"] for i in client.get("/api/shopping").json()["items"])
    item = client.get("/api/shopping").json()["items"][0]
    assert client.delete(f"/api/shopping/items/{item['id']}").status_code == 204
