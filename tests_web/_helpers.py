"""Shared builders for the web-app unit tests: an in-memory database, users,
sample recipes, cooks and a TestClient over just the routers under test."""

from __future__ import annotations

import json
import time
from types import SimpleNamespace
from typing import Optional

from fastapi import FastAPI
from fastapi.testclient import TestClient

from cooking_agent.recipe import Recipe, Step, parse_ingredient_line
from cooking_web.appstate import get_state
from cooking_web.auth import current_user
from cooking_web.db import Database
from cooking_web.recipes import create_recipe


def make_db() -> Database:
    db = Database(":memory:")
    db.migrate()
    return db


def add_user(db: Database, email: str) -> int:
    now = time.time()
    cur = db.run("INSERT INTO users (email, password_hash, display_name, created_at) VALUES (?, 'x', ?, ?)",
                 (email, email.split("@")[0], now))
    uid = int(cur.lastrowid)
    db.run("INSERT INTO profiles (user_id, updated_at) VALUES (?, ?)", (uid, now))
    return uid


def set_profile(db: Database, uid: int, **fields: list[str]) -> None:
    for name, values in fields.items():
        db.run(f"UPDATE profiles SET {name} = ? WHERE user_id = ?", (json.dumps(values), uid))


def recipe(title: str, servings: int, ingredients: list[str], steps: list[str], prep: Optional[list[str]] = None) -> Recipe:
    return Recipe(title=title, servings=servings, ingredients=[parse_ingredient_line(i) for i in ingredients],
                  prep=[Step(instruction=p) for p in prep or []], steps=[Step(instruction=s) for s in steps])


def save(db: Database, uid: int, r: Recipe, kind: str = "typed", notes: str = "") -> int:
    return create_recipe(db, uid, r, kind, notes=notes)[0]


def add_cook(db: Database, uid: int, r: Recipe, target_servings: Optional[int] = None,
             recipe_id: Optional[int] = None) -> int:
    now = time.time()
    state = {"recipe": r.model_dump(), "target_servings": target_servings or r.servings}
    cur = db.run("INSERT INTO cooks (owner_id, source_kind, recipe_id, version, title, state, created_at, updated_at) "
                 "VALUES (?, 'recipe', ?, 1, ?, ?, ?, ?)", (uid, recipe_id, r.title, json.dumps(state), now, now))
    return int(cur.lastrowid)


class FakeLLM:
    """Records prompts and answers with a canned GroundedAnswer-shaped reply."""

    def __init__(self, answer: str = "Simmer for 15 minutes.", sources: Optional[list[int]] = None, fail: bool = False):
        self.prompts: list[str] = []
        self.answer, self.sources, self.fail = answer, [1] if sources is None else sources, fail

    async def generate_structured(self, prompt, schema, media=None):
        self.prompts.append(prompt)
        if self.fail:
            raise RuntimeError("model down")
        return schema(answer=self.answer, sources=self.sources)


def providers(mode: str = "scripted", llm=None, import_llm=None) -> SimpleNamespace:
    return SimpleNamespace(mode=mode, llm=llm, import_llm=import_llm, transcriber=None)


def make_state(db: Database, mode: str = "scripted", llm=None, cli_db_path: str = "", cli_import_owner=None,
               import_llm=None) -> SimpleNamespace:
    settings = SimpleNamespace(cli_db_path=cli_db_path, cli_import_owner=cli_import_owner, mode=mode)
    return SimpleNamespace(db=db, settings=settings, providers=providers(mode, llm, import_llm), kitchens=None)


def make_client(st, *routers) -> tuple[TestClient, dict]:
    """A client over the given routers; ``who['uid']`` is the signed-in user."""
    app = FastAPI()
    who = {"uid": 0}
    for r in routers:
        app.include_router(r)
    app.dependency_overrides[current_user] = lambda: who["uid"]
    app.dependency_overrides[get_state] = lambda: st
    return TestClient(app), who
