"""The shopping list.

Items come from a recipe (or the working copy of a cook, with its changes) or
are typed in by hand. Recipe items remember the recipe's own amount
(``base_quantity``, at the recipe's servings) and the amount for the servings
the cook chose (``quantity``), so changing servings later is a recomputation
from the source, not a guess from the text.

Within one source (``recipe:12`` or ``cook:5``) an ingredient is recognised by
``match_key``, its normalised name. Adding the same source again, or changing
its servings, refreshes the items already there instead of duplicating them,
and never touches what the user did by hand: checked boxes stay, and a line
they edited keeps its text.
"""

from __future__ import annotations

import re
import time
from dataclasses import dataclass
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from cooking_agent.preferences import habit_key
from cooking_agent.recipe import Ingredient, Recipe, parse_ingredient_line

from .appstate import AppState, get_state
from .auth import current_user
from .db import Database
from .rag import load_cook
from .recipes import require_recipe

router = APIRouter(prefix="/api/shopping", tags=["shopping"])

_SOURCE_KEY = re.compile(r"^(recipe|cook):(\d+)$")
MAX_TEXT = 200


def match_key(name: str) -> str:
    """Normalised ingredient name: 'Red onions' and 'onion' are the same item."""
    return habit_key(name) or " ".join(name.lower().split())


# ------------------------------------------------------------------ source recipes
@dataclass
class Source:
    key: str
    title: str
    recipe: Recipe
    servings: Optional[int]  # the cook's target servings (cook sources), else None


def load_source(db: Database, owner_id: int, key: str) -> Source:
    """The recipe behind a source key, owner-checked (404 for anything not theirs)."""
    m = _SOURCE_KEY.match(key or "")
    if not m:
        raise HTTPException(422, "That isn't a valid shopping source.")
    kind, ident = m.group(1), int(m.group(2))
    if kind == "recipe":
        r = require_recipe(db, owner_id, ident)
        return Source(key, r.recipe.title, r.recipe, None)
    recipe, target, _ = load_cook(db, owner_id, ident)
    return Source(key, recipe.title, recipe, target)


@dataclass
class Line:
    """One ingredient of a source at the recipe's own servings."""
    ingredient: Ingredient
    quantity: Optional[float]


def source_lines(ingredients: list[Ingredient]) -> dict[str, Line]:
    """Ingredients by match_key, in recipe order. An ingredient listed twice
    ("salt" in two places) becomes one line: amounts in the same unit add up;
    otherwise the first mention stands."""
    out: dict[str, Line] = {}
    for ing in ingredients:
        k = match_key(ing.name)
        if k not in out:
            out[k] = Line(ing, ing.quantity)
            continue
        first = out[k]
        if first.quantity is not None and ing.quantity is not None and (first.ingredient.unit or "") == (ing.unit or ""):
            first.quantity += ing.quantity
    return out


def _render(line: Line, factor: float) -> dict[str, Any]:
    """Display text and amounts for a line at ``factor`` times the recipe's amounts."""
    ing = line.ingredient
    if line.quantity != ing.quantity:  # merged amounts: describe from the parts, not the published line
        ing = ing.model_copy(update={"quantity": line.quantity, "original": None})
    return {"text": ing.describe(factor), "name": ing.name, "unit": ing.unit, "base_quantity": line.quantity,
            "quantity": None if line.quantity is None else line.quantity * factor}


# ------------------------------------------------------------------ rows
def item_out(row) -> dict[str, Any]:
    return {"id": row["id"], "text": row["text"], "name": row["name"], "quantity": row["quantity"],
            "unit": row["unit"], "checked": bool(row["checked"]), "source": row["source"],
            "source_key": row["source_key"], "source_title": row["source_title"], "servings": row["servings"],
            "user_edited": bool(row["user_edited"])}


def _items(db: Database, owner_id: int, ids: Optional[list[int]] = None, source_key: Optional[str] = None) -> list[dict]:
    sql, params = "SELECT * FROM shopping_items WHERE owner_id = ?", [owner_id]
    if ids is not None:
        sql += f" AND id IN ({','.join('?' * len(ids)) or 'NULL'})"
        params += ids
    if source_key is not None:
        sql += " AND source_key = ?"
        params.append(source_key)
    return [item_out(r) for r in db.all(sql + " ORDER BY position, id", tuple(params))]


def _next_position(c, owner_id: int) -> float:
    return float(c.execute("SELECT COALESCE(MAX(position), 0) FROM shopping_items WHERE owner_id = ?",
                           (owner_id,)).fetchone()[0]) + 1.0


def _clean_text(text: str) -> str:
    text = " ".join(text.split())
    if not text:
        raise HTTPException(422, "Write what you need to buy.")
    return text[:MAX_TEXT]


# ------------------------------------------------------------------ operations
def add_manual(db: Database, owner_id: int, text: str) -> dict:
    text = _clean_text(text)
    ing = parse_ingredient_line(text)
    with db.tx() as c:
        cur = c.execute(
            "INSERT INTO shopping_items (owner_id, text, name, match_key, quantity, unit, base_quantity, checked, "
            "source, user_edited, position, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'manual', 0, ?, ?) RETURNING id",
            (owner_id, text, ing.name, match_key(ing.name), ing.quantity, ing.unit, ing.quantity,
             _next_position(c, owner_id), time.time()))
        new_id = cur.fetchone()["id"]
    return _items(db, owner_id, [new_id])[0]


def add_from_source(db: Database, owner_id: int, source: Source, servings: Optional[int] = None,
                    lines: Optional[list[int]] = None) -> list[dict]:
    """Put a source's ingredients on the list (all of them, or the chosen indexes).
    Ingredients already there for this source are refreshed, not repeated."""
    recipe = source.recipe
    if lines is not None:
        bad = [i for i in lines if not 0 <= i < len(recipe.ingredients)]
        if bad:
            raise HTTPException(422, "One of those ingredients isn't in the recipe.")
    chosen = source_lines(recipe.ingredients if lines is None else [recipe.ingredients[i] for i in lines])
    if not chosen:
        return []
    existing = db.all("SELECT id, match_key, servings FROM shopping_items WHERE owner_id = ? AND source_key = ?",
                      (owner_id, source.key))
    if servings is None:  # keep the servings already chosen for this source, else the cook's/recipe's own
        servings = existing[0]["servings"] if existing and existing[0]["servings"] else (source.servings or recipe.servings)
    factor = servings / recipe.servings
    have = {r["match_key"]: int(r["id"]) for r in existing}
    touched: list[int] = []
    now = time.time()
    with db.tx() as c:
        if existing and servings != existing[0]["servings"]:
            _refresh(c, owner_id, source, servings)  # keep the whole source at one servings
        for k, line in chosen.items():
            r = _render(line, factor)
            if k in have:
                row = c.execute("SELECT user_edited FROM shopping_items WHERE id = ? AND owner_id = ?",
                                (have[k], owner_id)).fetchone()
                if row and not row["user_edited"]:
                    c.execute("UPDATE shopping_items SET text = ?, name = ?, quantity = ?, unit = ?, base_quantity = ?, "
                              "base_servings = ?, servings = ?, source_title = ? WHERE id = ? AND owner_id = ?",
                              (r["text"], r["name"], r["quantity"], r["unit"], r["base_quantity"], recipe.servings,
                               servings, source.title, have[k], owner_id))
                touched.append(have[k])
                continue
            cur = c.execute(
                "INSERT INTO shopping_items (owner_id, text, name, match_key, quantity, unit, base_quantity, checked, "
                "source, source_key, source_title, base_servings, servings, user_edited, position, created_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'recipe', ?, ?, ?, ?, 0, ?, ?) RETURNING id",
                (owner_id, r["text"], r["name"], k, r["quantity"], r["unit"], r["base_quantity"], source.key,
                 source.title, recipe.servings, servings, _next_position(c, owner_id), now))
            touched.append(cur.fetchone()["id"])
    return _items(db, owner_id, touched)


def _refresh(c, owner_id: int, source: Source, servings: int) -> None:
    """Recompute a source's items at ``servings`` (inside a transaction). Edited
    lines keep their text and amount; checked items are never removed; items whose
    ingredient is gone from the source are dropped unless checked or edited."""
    recipe = source.recipe
    factor = servings / recipe.servings
    lines = source_lines(recipe.ingredients)
    rows = c.execute("SELECT * FROM shopping_items WHERE owner_id = ? AND source_key = ?",
                     (owner_id, source.key)).fetchall()
    for row in rows:
        line = lines.get(row["match_key"])
        if line is None:
            if not row["checked"] and not row["user_edited"]:
                c.execute("DELETE FROM shopping_items WHERE id = ? AND owner_id = ?", (row["id"], owner_id))
            else:
                c.execute("UPDATE shopping_items SET servings = ? WHERE id = ? AND owner_id = ?",
                          (servings, row["id"], owner_id))
            continue
        if row["user_edited"]:
            c.execute("UPDATE shopping_items SET servings = ?, base_servings = ?, base_quantity = ? "
                      "WHERE id = ? AND owner_id = ?", (servings, recipe.servings, line.quantity, row["id"], owner_id))
            continue
        r = _render(line, factor)
        c.execute("UPDATE shopping_items SET text = ?, name = ?, quantity = ?, unit = ?, base_quantity = ?, "
                  "base_servings = ?, servings = ?, source_title = ? WHERE id = ? AND owner_id = ?",
                  (r["text"], r["name"], r["quantity"], r["unit"], r["base_quantity"], recipe.servings, servings,
                   source.title, row["id"], owner_id))


def refresh_source(db: Database, owner_id: int, key: str, servings: int) -> list[dict]:
    if not _SOURCE_KEY.match(key or ""):
        raise HTTPException(422, "That isn't a valid shopping source.")
    if not db.one("SELECT 1 FROM shopping_items WHERE owner_id = ? AND source_key = ? LIMIT 1", (owner_id, key)):
        raise HTTPException(404, "That recipe isn't on your shopping list.")
    source = load_source(db, owner_id, key)
    with db.tx() as c:
        _refresh(c, owner_id, source, servings)
    return _items(db, owner_id, source_key=key)


def list_sources(db: Database, owner_id: int) -> list[dict]:
    rows = db.all("SELECT source_key, source_title, servings FROM ("
                  "SELECT source_key, source_title, servings, position, id, "
                  "ROW_NUMBER() OVER (PARTITION BY source_key ORDER BY position, id) AS ordinal "
                  "FROM shopping_items WHERE owner_id = ? AND source_key IS NOT NULL) AS sources "
                  "WHERE ordinal = 1 ORDER BY position, id", (owner_id,))
    return [{"key": r["source_key"], "title": r["source_title"] or "", "servings": r["servings"] or 0} for r in rows]


# ------------------------------------------------------------------ routes
class ItemIn(BaseModel):
    text: str = Field(min_length=1, max_length=MAX_TEXT * 2)


class FromRecipeIn(BaseModel):
    recipe_id: Optional[int] = None
    cook_id: Optional[int] = None
    servings: Optional[int] = Field(default=None, ge=1, le=50)
    lines: Optional[list[int]] = None


class ItemPatch(BaseModel):
    checked: Optional[bool] = None
    text: Optional[str] = Field(default=None, max_length=MAX_TEXT * 2)


class ServingsIn(BaseModel):
    key: str
    servings: int = Field(ge=1, le=50)


@router.get("")
def get_list(uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    return {"items": _items(st.db, uid), "sources": list_sources(st.db, uid)}


@router.post("/items", status_code=201)
def add_item(body: ItemIn, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    return add_manual(st.db, uid, body.text)


@router.post("/from-recipe")
def from_recipe(body: FromRecipeIn, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    if (body.recipe_id is None) == (body.cook_id is None):
        raise HTTPException(422, "Give either a recipe or a cook.")
    key = f"recipe:{body.recipe_id}" if body.recipe_id is not None else f"cook:{body.cook_id}"
    source = load_source(st.db, uid, key)
    return {"items": add_from_source(st.db, uid, source, body.servings, body.lines)}


@router.patch("/items/{item_id}")
def patch_item(item_id: int, body: ItemPatch, uid: int = Depends(current_user),
               st: AppState = Depends(get_state)) -> dict:
    row = st.db.one("SELECT * FROM shopping_items WHERE id = ? AND owner_id = ?", (item_id, uid))
    if row is None:
        raise HTTPException(404, "That item isn't on your shopping list.")
    with st.db.tx() as c:
        if body.checked is not None:
            c.execute("UPDATE shopping_items SET checked = ? WHERE id = ? AND owner_id = ?",
                      (int(body.checked), item_id, uid))
        if body.text is not None:
            text = _clean_text(body.text)
            ing = parse_ingredient_line(text)
            # A recipe item keeps its match_key so a later refresh still recognises it.
            key = row["match_key"] if row["source"] == "recipe" else match_key(ing.name)
            c.execute("UPDATE shopping_items SET text = ?, name = ?, quantity = ?, unit = ?, match_key = ?, "
                      "user_edited = 1 WHERE id = ? AND owner_id = ?",
                      (text, ing.name, ing.quantity, ing.unit, key, item_id, uid))
    return _items(st.db, uid, [item_id])[0]


@router.delete("/items/{item_id}", status_code=204)
def delete_item(item_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> Response:
    cur = st.db.run("DELETE FROM shopping_items WHERE id = ? AND owner_id = ?", (item_id, uid))
    if cur.rowcount == 0:
        raise HTTPException(404, "That item isn't on your shopping list.")
    return Response(status_code=204)


@router.post("/clear-checked", status_code=204)
def clear_checked(uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> Response:
    st.db.run("DELETE FROM shopping_items WHERE owner_id = ? AND checked = 1", (uid,))
    return Response(status_code=204)


@router.post("/sources/servings")
def source_servings(body: ServingsIn, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    return {"items": refresh_source(st.db, uid, body.key, body.servings)}
