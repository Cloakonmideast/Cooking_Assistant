"""What can I cook with what I have: rank the user's recipes by how much of
them is already in the kitchen, and suggest profile-safe swaps for the rest.

Matching is by ingredient words (stemmed, ignoring adjectives like "fresh" or
"red"), so "tomatoes" is the same as "tomato" and "rice" covers "basmati rice".
Staples are assumed on hand and don't count for or against a recipe.
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from cooking_agent.preferences import _HABIT_IGNORE, habit_key
from cooking_agent.recipe import Ingredient, ingredient_words

from .appstate import AppState, get_state
from .auth import current_user
from .db import Database
from .profiles import agent_profile
from .recipes import StoredRecipe, list_recipes
from .safety import conflicts, warnings

router = APIRouter(prefix="/api/pantry", tags=["pantry"])

MIN_MATCHES = 3  # when fewer recipes share anything with the pantry, show the closest anyway
MAX_MATCHES = 30

# Assumed on hand: nobody lists these when asked what they have. Deliberately
# small. "pepper" means black/white pepper only (not bell, red or chilli
# pepper); the others are staples whatever word precedes them ("olive oil",
# "brown sugar", "sea salt", "boiling water").
STAPLE_HEADS = {"salt", "water", "oil", "sugar", "ice"}
_PEPPER_WORDS = {"pepper", "black", "white", "ground", "cracked", "crushed", "freshly"}

# Words dropped before comparing, on top of the habit adjectives: "coriander
# leaves" is "coriander", "mustard seeds" is "mustard", "lemon juice" is "lemon".
_NOISE = {"leaf", "seed", "juice", "zest"}

# Common substitutions, in order of preference. A key matches an ingredient by the
# word rule like the pantry's, except a key can't be more specific than the
# ingredient (the longest matching key wins, so "coconut cream" isn't swapped
# like "cream", and "heavy cream" is). Everyday swaps a cook would make without a new
# shop; not a promise the dish tastes the same.
SUBSTITUTES: dict[str, list[str]] = {
    "ghee": ["butter", "oil"],
    "butter": ["ghee", "oil"],
    "cream": ["milk", "coconut cream"],
    "coconut cream": ["coconut milk", "cream"],
    "coconut milk": ["cream", "milk"],
    "milk": ["oat milk", "cream", "water"],
    "paneer": ["tofu", "halloumi"],
    "yogurt": ["buttermilk", "sour cream"],
    "curd": ["buttermilk", "yogurt"],
    "buttermilk": ["yogurt", "milk"],
    "lemon": ["lime", "vinegar"],  # also covers "lemon juice" (juice and zest are ignored in matching)
    "lime": ["lemon", "vinegar"],
    "onion": ["shallot", "spring onion"],
    "shallot": ["onion"],
    "garlic": ["garlic powder"],
    "ginger": ["ginger powder"],
    "fresh coriander": ["parsley"],
    "coriander": ["parsley"],
    "parsley": ["coriander"],
    "tomato": ["tomato puree", "canned tomato"],
    "tomato puree": ["tomato", "tomato paste"],
    "cashew": ["almond", "melon seed"],
    "almond": ["cashew", "sunflower seed"],
    "chilli": ["chilli flake", "cayenne"],
    "chilli powder": ["cayenne", "paprika"],
    "honey": ["maple syrup", "sugar"],
    "brown sugar": ["sugar", "jaggery"],
    "jaggery": ["brown sugar", "sugar"],
    "plain flour": ["whole wheat flour"],
    "flour": ["whole wheat flour", "plain flour"],
    "stock": ["water"],
    "vegetable stock": ["water"],
    "chicken stock": ["vegetable stock", "water"],
    "basil": ["oregano", "parsley"],
    "spring onion": ["onion", "shallot"],
    "mayonnaise": ["yogurt"],
    "vinegar": ["lemon", "lime"],
    "soy sauce": ["salt"],
}


# ------------------------------------------------------------------ word matching
def words_of(text: str) -> list[str]:
    """Stemmed ingredient words, without adjectives ("fresh", "red") and filler."""
    ws = [w for w in ingredient_words(text) if w not in _HABIT_IGNORE and w not in _NOISE]
    return ws or ingredient_words(text)


def covers(a: list[str], b: list[str]) -> bool:
    """One name's words are all in the other's ("rice" / "basmati rice"), and the
    longer name's main word (its last) is among them: "chicken" is not "chicken
    stock", but "basmati rice" is "rice"."""
    if not a or not b:
        return False
    sa, sb = set(a), set(b)
    if sa <= sb:
        small, big = sa, b
    elif sb <= sa:
        small, big = sb, a
    else:
        return False
    return big[-1] in small


def is_staple(name: str) -> bool:
    ws = words_of(name)
    if not ws:
        return False
    if ws[-1] in STAPLE_HEADS:
        return True
    raw = set(ingredient_words(name))  # before dropping colours: "red pepper" is a vegetable
    return "pepper" in raw and raw <= _PEPPER_WORDS


def pantry_match(have: list[list[str]], ingredient: Ingredient) -> bool:
    ws = words_of(ingredient.name)
    return any(covers(h, ws) for h in have)


# ------------------------------------------------------------------ swaps
def _substitutes_for(name: str) -> list[str]:
    ws = words_of(name)
    best: Optional[str] = None
    for key in SUBSTITUTES:
        kw = words_of(key)
        if set(kw) <= set(ws) and kw[-1] == ws[-1] and (best is None or len(kw) > len(words_of(best))):
            best = key
    return SUBSTITUTES[best] if best else []


def suggest_swap(profile: dict, dislikes: list[str], have: list[list[str]], missing: Ingredient,
                 line: str, recipe_words: list[list[str]]) -> Optional[dict]:
    """The first safe substitute the user has, else the first safe one. Safe =
    passes the dietary check for their profile, isn't something they dislike,
    and isn't already another ingredient of this recipe."""
    safe_have, safe_any = None, None
    for option in _substitutes_for(missing.name):
        ow = words_of(option)
        if conflicts(profile, [option]):
            continue
        if any(covers(ow, words_of(d)) for d in dislikes):
            continue
        if any(set(ow) == set(rw) for rw in recipe_words):
            continue
        if any(set(ow) <= set(h) and h[-1] == ow[-1] for h in have):  # strict: "milk" isn't "coconut milk"
            safe_have = safe_have or option
        safe_any = safe_any or option
    if safe_have:
        return {"missing": line, "use": safe_have, "note": f"you have {safe_have}"}
    if safe_any:
        return {"missing": line, "use": safe_any, "note": f"a common swap for {missing.name}; you'd need to get it"}
    return None


# ------------------------------------------------------------------ ranking
def suggest(db: Database, owner_id: int, have_items: list[str]) -> list[dict]:
    profile = agent_profile(db, owner_id)
    dislikes = profile.get("dislike", [])
    have = [w for w in (words_of(h) for h in have_items) if w]
    scored = []
    for stored in list_recipes(db, owner_id):
        scored.append(_score(stored, profile, dislikes, have))
    scored.sort(key=lambda m: (-m["score"], len(m["missing"]), m["title"].lower()))
    keep = [m for m in scored if m["score"] > 0]
    if len(keep) < MIN_MATCHES:  # little overlap: still show the closest few
        keep += [m for m in scored if m["score"] == 0][: MIN_MATCHES - len(keep)]
    return keep[:MAX_MATCHES]


def _score(stored: StoredRecipe, profile: dict, dislikes: list[str], have: list[list[str]]) -> dict:
    recipe = stored.recipe
    needed = [i for i in recipe.ingredients if not is_staple(i.name)]
    matched = [pantry_match(have, i) for i in needed]
    on_hand = [i for i, m in zip(needed, matched) if m]
    lacking = [i for i, m in zip(needed, matched) if not m]
    score = len(on_hand) / len(needed) if needed else 1.0
    recipe_words = [words_of(i.name) for i in recipe.ingredients]
    swaps = []
    for ing in lacking:
        s = suggest_swap(profile, dislikes, have, ing, ing.describe(), recipe_words)
        if s:
            swaps.append(s)
    return {"recipe_id": stored.id, "title": recipe.title, "score": round(score, 3),
            "have": [i.name for i in on_hand], "missing": [i.describe() for i in lacking], "swaps": swaps,
            "warnings": warnings(profile, [i.name for i in recipe.ingredients])}


# ------------------------------------------------------------------ routes
class SuggestIn(BaseModel):
    have: list[str] = Field(default_factory=list, max_length=200)


@router.post("/suggest")
def suggest_route(body: SuggestIn, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    have = [h.strip()[:80] for h in body.have if h.strip()]
    return {"matches": suggest(st.db, uid, have)}
