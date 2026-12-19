"""The web cooking session's touch edits and prep, without the server."""

from cooking_web.kitchen.session import WebCookingSession

from _helpers import recipe

RICE = recipe("Rice", 2, ["1 cup basmati rice", "2 cups water", "1 tablespoon ghee"],
              ["Rinse the rice.", "Boil the water.", "Add the rice and ghee."])


def loaded(servings: int = 2) -> WebCookingSession:
    s = WebCookingSession()
    s.load_recipe(RICE)
    s.scale_servings(servings)
    return s


def test_touch_amounts_are_as_the_recipe_is_written_and_read_scaled():
    s = loaded(4)
    out = s.edit_ingredient(0, quantity=1.5)
    assert s.recipe.ingredients[0].quantity == 1.5
    assert out["line"].startswith("3 cups")  # read aloud for 4
    s.swap_ingredient(2, "butter", quantity=2)
    assert s.recipe.ingredients[2].quantity == 2 and s.ingredient_lines()[2].startswith("4 tablespoons butter")


def test_editing_keeps_the_source_recipe_untouched():
    s = loaded()
    s.swap_ingredient(2, "butter")
    s.remove_ingredient_at(1)
    assert [i.name for i in RICE.ingredients] == ["basmati rice", "water", "ghee"]


def test_state_round_trip():
    s = loaded(3)
    s.check_ingredient(1, True)
    s.swap_ingredient(2, "butter")
    s.start_cooking()
    s.next_step()
    back = WebCookingSession.from_state(s.to_state())
    assert back.to_state() == s.to_state() and back.step_index == 1 and back.target_servings == 3
