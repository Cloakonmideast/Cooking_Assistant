"""The private recipe book: versioned recipes, the account-scoped search
index, and the store adapter the CLI's tools use.

Every function takes the owner explicitly and every query filters on it.
"""

from __future__ import annotations

import time
from collections import defaultdict, deque
from dataclasses import dataclass
from typing import Annotated, Any, Optional
from urllib.parse import urlparse

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field, StringConstraints

from cooking_agent.recipe import Ingredient, Recipe, Step, derived_prep, parse_ingredient_line
from cooking_agent.recipe_store import SavedRecipe, _token_match, _tokens

from .appstate import AppState, get_state
from .auth import current_user
from .db import Database, jdumps, jloads
from .profiles import agent_profile
from .safety import warnings as diet_warnings

router = APIRouter(prefix="/api/recipes", tags=["recipes"])

SOURCE_KINDS = {"typed", "dictated", "imported", "generated", "variant", "cli_import", "community"}


# ------------------------------------------------------------------ search index
def recipe_chunks(recipe: Recipe, notes: str = "") -> list[tuple[str, int, str]]:
    """(kind, number, text) pieces indexed for one recipe."""
    out: list[tuple[str, int, str]] = [("title", 0, recipe.title)]
    out.append(("ingredients", 0, "; ".join(i.describe() for i in recipe.ingredients)))
    for n, step in enumerate(recipe.prep, 1):
        out.append(("prep", n, step.instruction))
    for n, step in enumerate(recipe.steps, 1):
        out.append(("step", n, step.instruction))
    if notes.strip():
        out.append(("notes", 0, notes.strip()))
    return out


def index_recipe(c, owner_id: int, recipe_id: int, recipe: Recipe, notes: str = "") -> None:
    c.execute("DELETE FROM recipe_chunks WHERE recipe_id = ? AND owner_id = ?", (recipe_id, owner_id))
    c.executemany("INSERT INTO recipe_chunks (text, owner_id, recipe_id, kind, number) VALUES (?, ?, ?, ?, ?)",
                  [(text, owner_id, recipe_id, kind, num) for kind, num, text in recipe_chunks(recipe, notes)])


# ------------------------------------------------------------------ repository
@dataclass
class StoredRecipe:
    id: int
    owner_id: int
    recipe: Recipe
    version: int
    source_kind: str
    source_ref: Optional[dict]
    notes: str
    favorite: bool
    created_at: float
    updated_at: float


def _row(row) -> StoredRecipe:
    return StoredRecipe(id=row["id"], owner_id=row["owner_id"], recipe=Recipe.model_validate_json(row["data"]),
                        version=row["version"], source_kind=row["source_kind"],
                        source_ref=jloads(row["source_ref"]), notes=row["notes"], favorite=bool(row["favorite"]),
                        created_at=row["created_at"], updated_at=row["updated_at"])


def create_recipe(db: Database, owner_id: int, recipe: Recipe, source_kind: str, source_ref: Optional[dict] = None,
                  notes: str = "", save_key: Optional[str] = None) -> tuple[int, bool]:
    """Insert a recipe (version 1). With ``save_key``, a repeat of the same save
    returns the recipe already made. Returns (id, created)."""
    assert source_kind in SOURCE_KINDS, source_kind
    now = time.time()
    with db.tx() as c:
        if save_key:
            hit = c.execute("SELECT id FROM recipes WHERE owner_id = ? AND save_key = ?", (owner_id, save_key)).fetchone()
            if hit:
                return int(hit["id"]), False
        data = recipe.model_dump_json()
        cur = c.execute("INSERT INTO recipes (owner_id, title, data, version, source_kind, source_ref, notes, save_key, "
                        "created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, ?, ?, ?, ?) RETURNING id",
                        (owner_id, recipe.title, data, source_kind, jdumps(source_ref) if source_ref else None,
                         notes, save_key, now, now))
        rid = cur.fetchone()["id"]
        c.execute("INSERT INTO recipe_versions (recipe_id, version, data, created_at) VALUES (?, 1, ?, ?)",
                  (rid, data, now))
        index_recipe(c, owner_id, rid, recipe, notes)
    return rid, True


def get_recipe(db: Database, owner_id: int, recipe_id: int) -> Optional[StoredRecipe]:
    row = db.one("SELECT * FROM recipes WHERE id = ? AND owner_id = ?", (recipe_id, owner_id))
    return _row(row) if row else None


def require_recipe(db: Database, owner_id: int, recipe_id: int) -> StoredRecipe:
    r = get_recipe(db, owner_id, recipe_id)
    if r is None:
        raise HTTPException(404, "That recipe isn't in your recipe book.")
    return r


def get_version(db: Database, owner_id: int, recipe_id: int, version: int) -> Optional[Recipe]:
    row = db.one("SELECT v.data FROM recipe_versions v JOIN recipes r ON r.id = v.recipe_id "
                 "WHERE v.recipe_id = ? AND v.version = ? AND r.owner_id = ?", (recipe_id, version, owner_id))
    return Recipe.model_validate_json(row["data"]) if row else None


def list_recipes(db: Database, owner_id: int, q: str = "", favorites: bool = False) -> list[StoredRecipe]:
    rows = db.all("SELECT * FROM recipes WHERE owner_id = ?" + (" AND favorite = 1" if favorites else "")
                  + " ORDER BY favorite DESC, updated_at DESC", (owner_id,))
    items = [_row(r) for r in rows]
    if not q.strip():
        return items
    # title words (fuzzy, like the CLI's book) or anything the full-text index finds
    words = _tokens(q)
    by_title = {r.id for r in items if words and all(_token_match(w, _tokens(r.recipe.title)) for w in words)}
    from .rag import search_chunks  # local import: rag imports this module
    by_text = {h["recipe_id"] for h in search_chunks(db, owner_id, q, limit=50)}
    ranked = [r for r in items if r.id in by_title] + [r for r in items if r.id in by_text and r.id not in by_title]
    return ranked


def update_recipe(db: Database, owner_id: int, recipe_id: int, recipe: Recipe | RecipeLinesIn,
                  notes: Optional[str] = None) -> StoredRecipe:
    """Store a new version; earlier versions stay as they were (cooks keep pointing at theirs)."""
    now = time.time()
    with db.tx() as c:
        cur = require_recipe(db, owner_id, recipe_id)
        if isinstance(recipe, RecipeLinesIn):
            recipe = recipe.to_recipe(cur.recipe)
        v = cur.version + 1
        data = recipe.model_dump_json()
        c.execute("INSERT INTO recipe_versions (recipe_id, version, data, created_at) VALUES (?, ?, ?, ?)",
                  (recipe_id, v, data, now))
        c.execute("UPDATE recipes SET title = ?, data = ?, version = ?, notes = COALESCE(?, notes), updated_at = ? "
                  "WHERE id = ? AND owner_id = ?", (recipe.title, data, v, notes, now, recipe_id, owner_id))
        index_recipe(c, owner_id, recipe_id, recipe, cur.notes if notes is None else notes)
    return require_recipe(db, owner_id, recipe_id)


def patch_recipe(db: Database, owner_id: int, recipe_id: int, favorite: Optional[bool] = None,
                 notes: Optional[str] = None) -> StoredRecipe:
    cur = require_recipe(db, owner_id, recipe_id)
    with db.tx() as c:
        if favorite is not None:
            c.execute("UPDATE recipes SET favorite = ? WHERE id = ? AND owner_id = ?", (int(favorite), recipe_id, owner_id))
        if notes is not None:
            c.execute("UPDATE recipes SET notes = ?, updated_at = ? WHERE id = ? AND owner_id = ?",
                      (notes, time.time(), recipe_id, owner_id))
            index_recipe(c, owner_id, recipe_id, cur.recipe, notes)
    return require_recipe(db, owner_id, recipe_id)


def delete_recipe(db: Database, owner_id: int, recipe_id: int) -> None:
    require_recipe(db, owner_id, recipe_id)
    with db.tx() as c:
        c.execute("DELETE FROM recipe_chunks WHERE recipe_id = ? AND owner_id = ?", (recipe_id, owner_id))
        c.execute("DELETE FROM recipes WHERE id = ? AND owner_id = ?", (recipe_id, owner_id))


def save_snapshot(db: Database, owner_id: int, recipe: Recipe, request: str = "") -> int:
    row = db.one("INSERT INTO generated_snapshots (owner_id, data, request, created_at) VALUES (?, ?, ?, ?) RETURNING id",
                 (owner_id, recipe.model_dump_json(), request, time.time()))
    return row["id"]


def get_snapshot(db: Database, owner_id: int, snapshot_id: int) -> Optional[Recipe]:
    row = db.one("SELECT data FROM generated_snapshots WHERE id = ? AND owner_id = ?", (snapshot_id, owner_id))
    return Recipe.model_validate_json(row["data"]) if row else None


# ------------------------------------------------------------------ adapter for the CLI's tools
class UserRecipeStore:
    """``RecipeStore``'s interface over one account's recipe book."""

    def __init__(self, db: Database, owner_id: int):
        self.db = db
        self.owner_id = owner_id
        self.last_added: Optional[int] = None

    def _saved(self, r: StoredRecipe) -> SavedRecipe:
        saved = SavedRecipe(r.id, r.recipe, r.source_kind, r.created_at)
        saved.version = r.version  # type: ignore[attr-defined]
        return saved

    def all(self) -> list[SavedRecipe]:
        rows = self.db.all("SELECT * FROM recipes WHERE owner_id = ? ORDER BY lower(title)", (self.owner_id,))
        return [self._saved(_row(r)) for r in rows]

    def __len__(self) -> int:
        return self.db.one("SELECT COUNT(*) FROM recipes WHERE owner_id = ?", (self.owner_id,))[0]

    def get(self, recipe_id: int) -> Optional[SavedRecipe]:
        r = get_recipe(self.db, self.owner_id, recipe_id)
        return self._saved(r) if r else None

    def search(self, query: str, limit: int = 5) -> list[SavedRecipe]:
        """Same matching as the CLI's book: every meaningful word of the query in the title."""
        q = _tokens(query)
        if not q:
            return []
        scored = []
        for saved in self.all():
            title = _tokens(saved.title)
            if title and all(_token_match(w, title) for w in q):
                scored.append((len(title) - len(q), -saved.added_at, saved))
        scored.sort(key=lambda x: (x[0], x[1]))
        return [s for *_, s in scored[:limit]]

    def find(self, query: str) -> Optional[SavedRecipe]:
        hits = self.search(query, limit=1)
        return hits[0] if hits else None

    def add(self, recipe: Recipe, source: str = "") -> int:
        kind = "dictated" if source == "dictated" else "generated"
        rid, _ = create_recipe(self.db, self.owner_id, recipe, kind)
        self.last_added = rid
        return rid


# ------------------------------------------------------------------ API shapes
def source_label(r: StoredRecipe, db: Optional[Database] = None) -> str:
    ref = r.source_ref or {}
    if ref.get("type") == "community":
        return f"Community recipe by {ref.get('author') or 'a community cook'}"
    if r.source_kind == "imported":
        url = ref.get("url")
        if url:
            return f"Imported from {urlparse(url).netloc or url}"
        return f"Imported from {ref.get('file') or 'a file'}"
    if r.source_kind == "variant":
        return f"Your version of {ref.get('title') or 'a recipe'}"
    return {"typed": "Typed in", "dictated": "Dictated", "generated": "Written by the assistant",
            "cli_import": "From your CLI recipe book"}.get(r.source_kind, r.source_kind)


def summary(r: StoredRecipe) -> dict[str, Any]:
    return {"id": r.id, "title": r.recipe.title, "servings": r.recipe.servings,
            "ingredient_count": len(r.recipe.ingredients), "step_count": len(r.recipe.steps),
            "prep_count": len(r.recipe.prep), "favorite": r.favorite, "source_kind": r.source_kind,
            "source_label": source_label(r), "updated_at": r.updated_at}


def detail(db: Database, r: StoredRecipe) -> dict[str, Any]:
    profile = agent_profile(db, r.owner_id)
    return summary(r) | {
        "recipe": r.recipe.model_dump(),
        "ingredient_lines": [i.describe() for i in r.recipe.ingredients],
        "derived_prep": [s.model_dump() for s in derived_prep(r.recipe)] if not r.recipe.prep else [],
        "notes": r.notes, "version": r.version, "source_ref": r.source_ref,
        "warnings": diet_warnings(profile, [i.name for i in r.recipe.ingredients]),
    }


# ------------------------------------------------------------------ routes
class RecipeLinesIn(BaseModel):
    title: str = Field(min_length=1)
    servings: int = Field(ge=1, le=50)
    ingredients: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]] = Field(min_length=1)
    prep: list[Step] = Field(default_factory=list)
    steps: list[Step] = Field(min_length=1)

    def to_recipe(self, previous: Optional[Recipe] = None) -> Recipe:
        unchanged: dict[str, deque[Ingredient]] = defaultdict(deque)
        if previous is not None:
            for ingredient in previous.ingredients:
                unchanged[ingredient.describe().strip()].append(ingredient)
        ingredients = [
            unchanged[line].popleft() if unchanged.get(line) else parse_ingredient_line(line)
            for line in self.ingredients
        ]
        return Recipe(title=self.title, servings=self.servings, ingredients=ingredients, prep=self.prep, steps=self.steps)


class RecipeIn(BaseModel):
    recipe: Recipe | RecipeLinesIn
    notes: Optional[str] = Field(default=None, max_length=5000)


class RecipePatch(BaseModel):
    favorite: Optional[bool] = None
    notes: Optional[str] = Field(default=None, max_length=5000)


@router.get("")
def list_route(q: str = "", favorites: int = 0, uid: int = Depends(current_user),
               st: AppState = Depends(get_state)) -> dict:
    return {"recipes": [summary(r) for r in list_recipes(st.db, uid, q, bool(favorites))]}


@router.post("", status_code=201)
def create_route(body: RecipeIn, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    recipe = body.recipe.to_recipe() if isinstance(body.recipe, RecipeLinesIn) else body.recipe
    rid, _ = create_recipe(st.db, uid, recipe, "typed", notes=body.notes or "")
    return detail(st.db, require_recipe(st.db, uid, rid))


@router.get("/{recipe_id}")
def get_route(recipe_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    return detail(st.db, require_recipe(st.db, uid, recipe_id))


@router.put("/{recipe_id}")
def put_route(recipe_id: int, body: RecipeIn, uid: int = Depends(current_user),
              st: AppState = Depends(get_state)) -> dict:
    return detail(st.db, update_recipe(st.db, uid, recipe_id, body.recipe, body.notes))


@router.patch("/{recipe_id}")
def patch_route(recipe_id: int, body: RecipePatch, uid: int = Depends(current_user),
                st: AppState = Depends(get_state)) -> dict:
    return detail(st.db, patch_recipe(st.db, uid, recipe_id, body.favorite, body.notes))


@router.delete("/{recipe_id}", status_code=204)
def delete_route(recipe_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> Response:
    delete_recipe(st.db, uid, recipe_id)
    return Response(status_code=204)
