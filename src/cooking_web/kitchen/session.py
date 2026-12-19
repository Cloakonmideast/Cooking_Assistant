"""The web app's cooking session: the CLI's ``CookingSession`` plus a prep
stage, an ingredient checklist, index-based edits for touch, a change log,
and (de)serialisation so the server can persist and restore it.

Stages: preview -> (prep) -> cooking -> done. Cooking starts only on an
explicit "start cooking" (voice or touch); in preview a bare "next" doesn't
start it. The CLI's phases are unchanged: during prep the CLI phase stays
PREVIEW and ``prep_active`` is set.
"""

from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Optional

from cooking_agent.recipe import Ingredient, Recipe, Step, derived_prep, format_minutes, ingredient_words, parse_ingredient_line
from cooking_agent.state import Awaiting, CookingPhase, CookingSession, InvalidTransition, RecipeDraft

NOT_STARTED = ("We haven't started cooking yet. Say \"start cooking\" when you're ready, "
               "or \"walk me through the prep\".")


@dataclass
class WebCookingSession(CookingSession):
    prep_active: bool = False
    prep_index: int = -1
    prep_done: set[int] = field(default_factory=set)
    ingredients_checked: set[int] = field(default_factory=set)
    changes: list[dict] = field(default_factory=list)  # {kind, summary, ingredient?}
    edit_rev: int = 0  # number of edits to the working copy (save idempotency)
    step_edits: set[int] = field(default_factory=set)  # step numbers rewritten
    question: Optional[str] = None  # text of the app's open question

    # -- lifecycle -----------------------------------------------------------
    def load_recipe(self, recipe: Recipe) -> None:
        super().load_recipe(recipe.model_copy(deep=True))
        self.prep_active, self.prep_index = False, -1
        self.prep_done, self.ingredients_checked = set(), set()
        self.changes, self.edit_rev, self.step_edits = [], 0, set()
        self.question = None

    @property
    def stage(self) -> str:
        if self.recipe is None:
            return "none"
        if self.phase is CookingPhase.COOKING:
            return "cooking"
        if self.phase is CookingPhase.DONE:
            return "done"
        return "prep" if self.prep_active else "preview"

    # -- prep ------------------------------------------------------------------
    @property
    def prep_derived(self) -> bool:
        return self.recipe is not None and not self.recipe.prep

    def prep_steps(self) -> list[Step]:
        recipe = self._require_recipe()
        return list(recipe.prep) if recipe.prep else derived_prep(recipe)

    def _notes_for(self, text: str) -> str:
        words = set(ingredient_words(text))
        notes = [f"Leave out the {n}." for n in self.removed if self._mention_keys(n) & words]
        notes += [f"Use {s['replacement']} instead of {s['original']}." for s in self.substitutions
                  if self._mention_keys(s["original"]) & words]
        return " ".join([text, *notes])

    def prep_text(self, index: int) -> str:
        return self._notes_for(self.prep_steps()[index].instruction)

    def current_prep(self) -> dict:
        jobs = self.prep_steps()
        if not 0 <= self.prep_index < len(jobs):
            raise InvalidTransition("There's no prep job open right now.")
        job = jobs[self.prep_index]
        n = self.prep_index + 1
        out = {"prep_number": n, "total_prep": len(jobs), "instruction": self.prep_text(self.prep_index),
               "is_last_prep": n == len(jobs)}
        key = -n  # prep timers are remembered under negative numbers in timed_steps
        if job.timer_minutes and key not in self.timed_steps:
            out["suggested_timer_minutes"] = job.timer_minutes
            self.timer_offer = {"minutes": job.timer_minutes, "step_number": key, "prep_number": n}
        else:
            self.timer_offer = None
        return out

    def start_prep(self) -> dict:
        self._require_recipe()
        if self.phase is CookingPhase.COOKING:
            raise InvalidTransition(f"We're already cooking: you're on step {self.step_index + 1}.")
        if not self.prep_steps():
            raise InvalidTransition("This recipe has no prep jobs. Say \"start cooking\" when you're ready.")
        self.prep_active, self.prep_index = True, 0
        return self.current_prep()

    def next_prep(self) -> dict:
        self._require_recipe()
        if not self.prep_active:
            return self.start_prep()
        jobs = self.prep_steps()
        if 0 <= self.prep_index < len(jobs):
            self.prep_done.add(self.prep_index)
        if self.prep_index + 1 >= len(jobs):
            self.prep_index = len(jobs)
            self.timer_offer = None
            return {"prep_finished": True,
                    "message": "That's all the prep. Say \"let's start cooking\" when you're ready."}
        self.prep_index += 1
        return self.current_prep()

    def check_prep(self, index: int, done: bool) -> dict:
        jobs = self.prep_steps()
        if not 0 <= index < len(jobs):
            raise InvalidTransition(f"There are only {len(jobs)} prep jobs.")
        (self.prep_done.add if done else self.prep_done.discard)(index)
        return {"prep_number": index + 1, "done": done}

    def check_ingredient(self, index: int, done: bool) -> dict:
        recipe = self._require_recipe()
        if not 0 <= index < len(recipe.ingredients):
            raise InvalidTransition(f"There are only {len(recipe.ingredients)} ingredients.")
        (self.ingredients_checked.add if done else self.ingredients_checked.discard)(index)
        return {"ingredient": recipe.ingredients[index].name, "done": done}

    def start_cooking(self) -> dict:
        recipe = self._require_recipe()
        if self.phase is CookingPhase.COOKING:
            raise InvalidTransition(f"We're already cooking: you're on step {self.step_index + 1}.")
        if self.phase is CookingPhase.DONE:
            raise InvalidTransition("You've already finished this recipe.")
        if self.prep_active and 0 <= self.prep_index < len(self.prep_steps()):
            self.prep_done.add(self.prep_index)
        self.prep_active, self.prep_index = False, -1
        self.phase = CookingPhase.COOKING
        self.step_index = 0
        return self.current_step() | {"started": True, "title": recipe.title}

    # -- navigation: prep-aware, and no start without an explicit "start cooking"
    def next_step(self) -> dict:
        self._require_recipe()
        if self.prep_active:
            return self.next_prep()
        if self.phase is CookingPhase.PREVIEW:
            raise InvalidTransition(NOT_STARTED)
        return super().next_step()

    def previous_step(self) -> dict:
        self._require_recipe()
        if self.prep_active:
            if self.prep_index <= 0:
                raise InvalidTransition("You're on the first prep job.")
            self.prep_index = min(self.prep_index, len(self.prep_steps())) - 1
            return self.current_prep()
        return super().previous_step()

    def current_step(self) -> dict:
        if self.prep_active and 0 <= self.prep_index < len(self.prep_steps()):
            return self.current_prep()
        return super().current_step()

    def take_timer_offer(self) -> dict:
        self._require_recipe()
        offer = self.timer_offer
        if offer and "prep_number" in offer and self.prep_active:
            self.timer_offer = None
            self.timed_steps.add(offer["step_number"])
            return offer
        return super().take_timer_offer()

    # -- touch edits by index (no guessing which line is meant) -------------------
    def _index(self, index: int) -> Ingredient:
        recipe = self._require_recipe()
        if not 0 <= index < len(recipe.ingredients):
            raise InvalidTransition(f"There are only {len(recipe.ingredients)} ingredients.")
        return recipe.ingredients[index]

    def edit_ingredient(self, index: int, quantity: Optional[float] = None, unit: Optional[str] = None,
                        name: Optional[str] = None) -> dict:
        """``quantity`` is as the recipe is written (its own servings), like ``cook.ingredients``
        the touch UI edits; the lines read aloud are scaled from it."""
        ing = self._index(index)
        was = ing.describe(self.scale_factor)
        update: dict[str, Any] = {"original": None}
        if quantity is not None:
            if quantity <= 0:
                raise InvalidTransition(f"To take the {ing.name} out, remove it instead.")
            update["quantity"] = quantity
        if unit is not None:
            update["unit"] = unit.strip() or None
        if name is not None and name.strip():
            update["name"] = name.strip()
        new = ing.model_copy(update=update)
        self.recipe.ingredients[index] = new
        return {"ingredient": new.name, "was": was, "line": new.describe(self.scale_factor),
                "more": None if quantity is None or ing.quantity is None else quantity > ing.quantity}

    def swap_ingredient(self, index: int, replacement: str, quantity: Optional[float] = None,
                        unit: Optional[str] = None) -> dict:
        ing = self._index(index)
        if not replacement.strip():
            raise InvalidTransition("Say what to use instead.")
        q = ing.quantity if quantity is None else quantity  # as written, like edit_ingredient
        new = Ingredient(name=replacement.strip(), quantity=q, unit=unit if unit is not None else ing.unit,
                         note=f"instead of {ing.name}")
        self.recipe.ingredients[index] = new
        record = {"original": ing.name, "replacement": new.name}
        self.substitutions.append(record)
        return {**record, "line": new.describe(self.scale_factor)}

    def remove_ingredient_at(self, index: int) -> dict:
        recipe = self._require_recipe()
        ing = self._index(index)
        if len(recipe.ingredients) == 1:
            raise InvalidTransition("That's the only ingredient left, so I can't take it out.")
        recipe.ingredients.pop(index)
        self.removed.append(ing.name)
        self.ingredients_checked = {i - (i > index) for i in self.ingredients_checked if i != index}
        return {"removed": ing.describe(self.scale_factor), "ingredient": ing.name}

    def add_ingredient(self, line: str) -> dict:
        return super().add_ingredient(line)

    # -- the working copy ------------------------------------------------------
    def saved_copy(self, title: Optional[str] = None) -> Recipe:
        """The working copy as a standalone recipe: steps and prep carry their
        notes about swapped or removed ingredients, so it reads right on its own."""
        recipe = self._require_recipe()
        prep = [Step(instruction=self.prep_text(i), timer_minutes=s.timer_minutes)
                for i, s in enumerate(recipe.prep)]
        steps = [Step(instruction=self.step_text(i), timer_minutes=s.timer_minutes)
                 for i, s in enumerate(recipe.steps)]
        return Recipe(title=(title or recipe.title).strip(), servings=recipe.servings,
                      ingredients=[i.model_copy() for i in recipe.ingredients], prep=prep, steps=steps)

    def step_changed(self, index: int) -> bool:
        text = self.recipe.steps[index].instruction
        return (index + 1) in self.step_edits or self.step_text(index) != text

    # -- persistence --------------------------------------------------------------
    def to_state(self) -> dict:
        return {
            "recipe": self.recipe.model_dump() if self.recipe else None,
            "phase": self.phase.value, "step_index": self.step_index, "target_servings": self.target_servings,
            "substitutions": self.substitutions, "removed": self.removed, "recipe_source": self.recipe_source,
            "timer_offer": self.timer_offer, "awaiting": self.awaiting.value if self.awaiting else None,
            "timed_steps": sorted(self.timed_steps), "dish_choice": self.dish_choice,
            "prep_active": self.prep_active, "prep_index": self.prep_index, "prep_done": sorted(self.prep_done),
            "ingredients_checked": sorted(self.ingredients_checked), "changes": self.changes,
            "edit_rev": self.edit_rev, "step_edits": sorted(self.step_edits), "question": self.question,
        }

    @classmethod
    def from_state(cls, data: dict) -> "WebCookingSession":
        s = cls()
        if data.get("recipe"):
            s.recipe = Recipe.model_validate(data["recipe"])
        s.phase = CookingPhase(data.get("phase", "no_recipe"))
        s.step_index = data.get("step_index", -1)
        s.target_servings = data.get("target_servings")
        s.substitutions = list(data.get("substitutions", []))
        s.removed = list(data.get("removed", []))
        s.recipe_source = data.get("recipe_source")
        s.timer_offer = data.get("timer_offer")
        s.awaiting = Awaiting(data["awaiting"]) if data.get("awaiting") else None
        s.timed_steps = set(data.get("timed_steps", []))
        s.dish_choice = data.get("dish_choice")
        s.prep_active = bool(data.get("prep_active"))
        s.prep_index = data.get("prep_index", -1)
        s.prep_done = set(data.get("prep_done", []))
        s.ingredients_checked = set(data.get("ingredients_checked", []))
        s.changes = list(data.get("changes", []))
        s.edit_rev = data.get("edit_rev", 0)
        s.step_edits = set(data.get("step_edits", []))
        s.question = data.get("question")
        return s


@dataclass
class WebDraft(RecipeDraft):
    """A recipe being typed or dictated in the builder, persisted after every change."""

    id: int = 0
    prep: list[Step] = field(default_factory=list)
    rev: int = 1
    last_touched: Optional[tuple[str, int]] = None  # ("ingredient" | "prep" | "step", index)
    pending_save: bool = False
    last_reply: Optional[str] = None

    def summary(self) -> dict:
        return super().summary() | {"prep": [s.instruction for s in self.prep]}

    def to_recipe(self) -> Recipe:
        recipe = super().to_recipe()
        return recipe.model_copy(update={"prep": list(self.prep)})

    def to_data(self) -> dict:
        return {"title": self.title, "servings": self.servings,
                "ingredients": [i.model_dump() for i in self.ingredients],
                "prep": [s.model_dump() for s in self.prep], "steps": [s.model_dump() for s in self.steps],
                "last_touched": list(self.last_touched) if self.last_touched else None,
                "pending_save": self.pending_save, "last_reply": self.last_reply}

    @classmethod
    def from_data(cls, draft_id: int, rev: int, data: dict) -> "WebDraft":
        lt = data.get("last_touched")
        return cls(title=data.get("title") or "", servings=data.get("servings"),
                   ingredients=[Ingredient.model_validate(i) for i in data.get("ingredients", [])],
                   steps=[Step.model_validate(s) for s in data.get("steps", [])],
                   id=draft_id, prep=[Step.model_validate(s) for s in data.get("prep", [])], rev=rev,
                   last_touched=(lt[0], lt[1]) if lt else None, pending_save=bool(data.get("pending_save")),
                   last_reply=data.get("last_reply"))

    def api(self, updated_at: float) -> dict:
        return {"id": self.id, "title": self.title, "servings": self.servings,
                "ingredients": [i.model_dump() for i in self.ingredients],
                "ingredient_lines": [i.describe() for i in self.ingredients],
                "prep": [s.model_dump() for s in self.prep], "steps": [s.model_dump() for s in self.steps],
                "rev": self.rev, "updated_at": updated_at, "pending_save": self.pending_save,
                "last_reply": self.last_reply}


def lines_to_ingredients(lines: list[str]) -> list[Ingredient]:
    return [parse_ingredient_line(x) for x in lines if x.strip()]


__all__ = ["WebCookingSession", "WebDraft", "NOT_STARTED", "lines_to_ingredients", "format_minutes"]
