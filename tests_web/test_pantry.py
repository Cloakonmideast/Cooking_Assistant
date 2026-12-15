"""Pantry suggestions: matching, staples, ranking, and profile-safe swaps."""

import pytest

import _samples
from _helpers import add_user, make_client, make_db, make_state, recipe, save, set_profile
from cooking_web import pantry
from cooking_web.pantry import covers, is_staple, suggest, words_of


@pytest.fixture
def db():
    return make_db()


@pytest.fixture
def uid(db):
    return add_user(db, "cook@example.com")


def by_title(matches):
    return {m["title"]: m for m in matches}


def test_word_matching_rules():
    assert covers(words_of("rice"), words_of("basmati rice"))
    assert covers(words_of("basmati rice"), words_of("rice"))
    assert covers(words_of("tomatoes"), words_of("tomato"))
    assert covers(words_of("red onions"), words_of("onion"))
    assert covers(words_of("lemons"), words_of("lemon juice"))
    assert covers(words_of("coriander"), words_of("fresh coriander leaves"))
    # a modifier that changes what it is
    assert not covers(words_of("chicken"), words_of("chicken stock"))
    assert not covers(words_of("garlic"), words_of("garlic powder"))
    assert not covers([], words_of("rice"))


def test_staples():
    for name in ["salt", "sea salt", "water", "olive oil", "vegetable oil", "sugar", "brown sugar", "ice",
                 "black pepper", "pepper", "ground white pepper"]:
        assert is_staple(name), name
    for name in ["bell pepper", "red pepper", "butter", "paneer", "coconut milk", "ice cream", "chilli pepper"]:
        assert not is_staple(name), name


def test_scores_have_missing_and_order(db, uid):
    for r in _samples.ALL:
        save(db, uid, r)
    ms = suggest(db, uid, ["basmati rice", "ghee", "cumin seeds", "bay leaf", "eggs", "tomatoes"])
    t = by_title(ms)
    jeera = t["Jeera Rice"]
    assert jeera["score"] == 1.0 and jeera["missing"] == []  # water and salt are staples
    assert set(jeera["have"]) == {"basmati rice", "ghee", "cumin seeds", "bay leaf"}
    assert ms[0]["title"] == "Jeera Rice"
    scores = [m["score"] for m in ms]
    assert scores == sorted(scores, reverse=True)
    # missing are ingredient lines (with amounts), never staples
    assert any("cloves garlic" in line for line in t["Dal Tadka"]["missing"])
    assert not any("salt" in line.lower() for line in t["Dal Tadka"]["missing"])
    assert 0 < t["Dal Tadka"]["score"] < 1


def test_ties_break_on_fewer_missing_then_title(db, uid):
    save(db, uid, recipe("Zebra", 2, ["1 egg", "1 tomato", "1 onion"], ["Cook."]))   # 1/3
    save(db, uid, recipe("Apple", 2, ["1 egg", "1 tomato", "1 onion"], ["Cook."]))   # 1/3
    save(db, uid, recipe("Small", 2, ["1 egg", "1 tomato", "1 onion", "1 leek", "1 pear", "1 fig"], ["Cook."]))  # 1/6
    save(db, uid, recipe("Other", 2, ["1 egg", "1 plum"], ["Cook."]))                # 1/2
    ms = suggest(db, uid, ["egg"])
    assert [m["title"] for m in ms] == ["Other", "Apple", "Zebra", "Small"]


def test_recipe_of_only_staples_scores_one(db, uid):
    save(db, uid, recipe("Brine", 2, ["1 tsp salt", "2 cups water"], ["Mix."]))
    assert suggest(db, uid, ["egg"])[0]["score"] == 1.0


def test_zero_score_recipes_dropped_unless_few_matches(db, uid):
    for i in range(5):
        save(db, uid, recipe(f"Dish {i}", 2, [f"1 thing{i}x", "1 egg" if i < 4 else "1 kiwi"], ["Cook."]))
    ms = suggest(db, uid, ["egg"])
    assert len(ms) == 4 and all(m["score"] > 0 for m in ms)
    ms = suggest(db, uid, ["kiwi"])  # one match only: the closest others are shown too, up to three
    assert len(ms) == 3 and ms[0]["score"] > 0
    assert len(suggest(db, uid, ["nothingmatches"])) == 3


def test_swaps_prefer_what_they_have(db, uid):
    save(db, uid, recipe("Curry", 2, ["2 tbsp ghee", "1 cup cream", "200 g paneer"], ["Cook."]))
    m = suggest(db, uid, ["butter", "milk"])[0]
    swaps = {s["missing"]: s for s in m["swaps"]}
    assert swaps["2 tbsp ghee"]["use"] == "butter" and "you have butter" in swaps["2 tbsp ghee"]["note"]
    assert swaps["1 cup cream"]["use"] == "milk"
    assert swaps["200 g paneer"]["use"] == "tofu"  # nothing on hand: the first common substitute


def test_swaps_respect_allergy_dislikes_and_conditions(db, uid):
    set_profile(db, uid, allergies=json_list("nuts"), dislikes=json_list("almonds"), intolerances=json_list("lactose intolerance"))
    save(db, uid, recipe("Korma", 2, ["1/2 cup cashews", "2 tbsp butter", "1/2 cup cream", "1 onion"], ["Cook."]))
    m = suggest(db, uid, ["almonds", "ghee", "milk"])[0]
    uses = {s["missing"]: s["use"] for s in m["swaps"]}
    assert uses["1/2 cup cashews"] == "melon seed"  # almond is a nut and disliked, though they have it
    assert uses["2 tbsp butter"] == "ghee"  # the dietary check doesn't treat ghee as lactose
    assert uses["1/2 cup cream"] == "coconut cream"  # milk is dairy
    assert m["warnings"] and any("cashews" in w for w in m["warnings"])  # the recipe itself conflicts


def test_dislikes_filter_swaps(db, uid):
    set_profile(db, uid, dislikes=json_list("tofu"))
    save(db, uid, recipe("Saag", 2, ["200 g paneer"], ["Cook."]))
    m = suggest(db, uid, ["spinach"])[0]
    assert m["swaps"][0]["use"] == "halloumi"


def test_swap_not_an_ingredient_already_in_the_recipe(db, uid):
    save(db, uid, recipe("Rich", 2, ["2 tbsp ghee", "2 tbsp butter"], ["Cook."]))
    m = suggest(db, uid, ["egg"])[0]
    # ghee -> butter is pointless, butter is already in the recipe; the next option is used
    assert {s["missing"]: s["use"] for s in m["swaps"]}["2 tbsp ghee"] == "oil"


def test_only_the_users_own_recipes(db, uid):
    other = add_user(db, "other@example.com")
    save(db, other, recipe("Theirs", 2, ["1 egg"], ["Cook."]))
    save(db, uid, recipe("Mine", 2, ["1 egg"], ["Cook."]))
    assert [m["title"] for m in suggest(db, uid, ["egg"])] == ["Mine"]


def test_route(db, uid):
    save(db, uid, recipe("Mine", 2, ["1 egg", "1 tomato"], ["Cook."]))
    client, who = make_client(make_state(db), pantry.router)
    who["uid"] = uid
    body = client.post("/api/pantry/suggest", json={"have": ["Eggs", " ", "tomatoes"]}).json()
    m = body["matches"][0]
    assert m["score"] == 1.0 and set(m) == {"recipe_id", "title", "score", "have", "missing", "swaps", "warnings"}


def json_list(*items):
    return list(items)
