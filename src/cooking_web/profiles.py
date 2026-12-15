"""Private profiles: the editable form in the web app, and the adapter that
lets the CLI's tool code (``ToolBox``) read and update it exactly as it does
the CLI's ``PreferenceStore``.

The profile is loaded on the server for every recipe generation, swap and
safety check; the client never sends it with a request.
"""

from __future__ import annotations

import time
from typing import Optional

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, ValidationInfo, field_validator

from cooking_agent.preferences import DIET_FAMILY, diets_in

from .appstate import AppState, get_state
from .auth import current_user
from .db import Database, jdumps, jloads

router = APIRouter(prefix="/api/profile", tags=["profile"])

LIST_FIELDS = ("allergies", "intolerances", "diets", "dislikes", "preferences", "pantry")
# CLI preference categories -> profile fields
CATEGORY_FIELD = {"allergy": "allergies", "condition": "intolerances", "diet": "diets", "dislike": "dislikes",
                  "like": "preferences", "pantry": "pantry", "other": "preferences"}
FIELD_CATEGORY = {"allergies": "allergy", "intolerances": "condition", "diets": "diet", "dislikes": "dislike",
                  "preferences": "like", "pantry": "pantry"}


def _clean(items: list[str], *, preserve_case: bool = False) -> list[str]:
    out: list[str] = []
    seen: set[str] = set()
    for item in items:
        value = " ".join(str(item).split()).strip(" ,.")[:80]
        key = value.casefold()
        if key and key not in seen:
            out.append(value if preserve_case else key)
            seen.add(key)
    return out[:60]


class ProfileIn(BaseModel):
    allergies: list[str] = Field(default_factory=list)
    intolerances: list[str] = Field(default_factory=list)
    diets: list[str] = Field(default_factory=list)
    dislikes: list[str] = Field(default_factory=list)
    preferences: list[str] = Field(default_factory=list)
    pantry: list[str] = Field(default_factory=list)
    usual_servings: Optional[int] = Field(default=None, ge=1, le=50)
    display_name: Optional[str] = Field(default=None, max_length=80)
    voice_consent: Optional[bool] = None

    @field_validator(*LIST_FIELDS)
    @classmethod
    def _norm(cls, v: list[str], info: ValidationInfo) -> list[str]:
        return _clean(v, preserve_case=info.field_name in ("allergies", "intolerances"))


class ProfileOut(ProfileIn):
    display_name: str = ""
    onboarded: bool = False
    voice_consent: bool = False


class OnboardingIn(BaseModel):
    voice_consent: bool = False


def load_profile(db: Database, user_id: int) -> ProfileOut:
    row = db.one("SELECT p.*, u.display_name FROM profiles p JOIN users u ON u.id = p.user_id WHERE p.user_id = ?",
                 (user_id,))
    if row is None:
        return ProfileOut()
    return ProfileOut(**{f: jloads(row[f], []) for f in LIST_FIELDS}, usual_servings=row["usual_servings"],
                      display_name=row["display_name"], onboarded=bool(row["onboarded"]),
                      voice_consent=bool(row["voice_consent"]))


def save_profile(db: Database, user_id: int, p: ProfileIn, *, complete_setup: bool = False) -> None:
    sets = {f: jdumps(getattr(p, f)) for f in LIST_FIELDS}
    with db.tx() as c:
        c.execute(f"UPDATE profiles SET {', '.join(f'{k} = :{k}' for k in sets)}, usual_servings = :us, "
                  "updated_at = :now WHERE user_id = :uid",
                  {**sets, "us": p.usual_servings, "now": time.time(), "uid": user_id})
        if p.voice_consent is not None:
            c.execute("UPDATE profiles SET voice_consent = ? WHERE user_id = ?", (int(p.voice_consent), user_id))
        if p.display_name is not None and p.display_name.strip():
            c.execute("UPDATE users SET display_name = ? WHERE id = ?", (p.display_name.strip(), user_id))
        if complete_setup:
            c.execute("UPDATE profiles SET onboarded = 1 WHERE user_id = ?", (user_id,))
            c.execute("DELETE FROM profile_setup WHERE user_id = ?", (user_id,))


def agent_profile(db: Database, user_id: int) -> dict:
    """The profile in the shape the CLI's tools expect (``PreferenceStore.profile()``)."""
    p = load_profile(db, user_id)
    out: dict = {}
    for field_name, category in FIELD_CATEGORY.items():
        values = getattr(p, field_name)
        if values:
            out.setdefault(category, []).extend(values)
    if p.usual_servings:
        out["usual_servings"] = p.usual_servings
    return out


class WebPreferences:
    """``PreferenceStore``'s interface over one account's profile.

    Stated preferences map onto the profile fields. The CLI's learned habits
    (diets and swaps inferred from history) are not carried over to the web
    app: changes are recorded per account, but the web profile is only what
    the cook entered or said, so nothing is applied that they can't see and
    edit on the profile page.
    """

    def __init__(self, db: Database, user_id: int):
        self.db = db
        self.user_id = user_id
        self._requests = 0

    # read
    def profile(self) -> dict:
        return agent_profile(self.db, self.user_id)

    def stated(self) -> list[dict]:
        p = load_profile(self.db, self.user_id)
        out, n = [], 0
        for field_name, category in FIELD_CATEGORY.items():
            for v in getattr(p, field_name):
                n += 1
                out.append({"id": n, "category": category, "value": v})
        return out

    def default_servings(self) -> Optional[int]:
        return load_profile(self.db, self.user_id).usual_servings

    def needs_setup(self) -> bool:
        return not load_profile(self.db, self.user_id).onboarded

    def mark_setup_done(self, skipped: bool = False) -> None:
        self.db.run("UPDATE profiles SET onboarded = 1 WHERE user_id = ?", (self.user_id,))

    # write
    def _update(self, field_name: str, values: list[str]) -> None:
        clean = _clean(values, preserve_case=field_name in ("allergies", "intolerances"))
        self.db.run(f"UPDATE profiles SET {field_name} = ?, updated_at = ? WHERE user_id = ?",
                    (jdumps(clean), time.time(), self.user_id))

    def remember(self, category: str, value: str) -> bool:
        field_name = CATEGORY_FIELD.get(category.lower())
        if field_name is None:
            raise ValueError(f"category must be one of {', '.join(CATEGORY_FIELD)}")
        v = _clean([value], preserve_case=field_name in ("allergies", "intolerances"))
        if not v:
            raise ValueError("empty preference")
        current = getattr(load_profile(self.db, self.user_id), field_name)
        if any(v[0].casefold() == existing.casefold() for existing in current):
            return False
        self._update(field_name, [*current, v[0]])
        return True

    def set_stated_diets(self, diets: set[str]) -> None:
        if not diets:
            return
        current = load_profile(self.db, self.user_id).diets
        kept = [d for d in current if not (diets_in(d) & DIET_FAMILY)]
        self._update("diets", kept + sorted(diets))

    def forget(self, value: str) -> list[dict]:
        needle = " ".join(value.casefold().split())
        p = load_profile(self.db, self.user_id)
        removed = []
        for field_name, category in FIELD_CATEGORY.items():
            values = getattr(p, field_name)
            keep = [v for v in values if needle not in v.casefold() and v.casefold() not in needle]
            if len(keep) != len(values):
                removed += [{"category": category, "value": v} for v in values if v not in keep]
                self._update(field_name, keep)
        return removed

    # history (kept per account; not turned into habits in the web app)
    def record_request(self, dish: str, constraints: Optional[str], servings: Optional[int]) -> int:
        self._requests += 1
        return self._requests

    def record_cooked(self, request_id: Optional[int], title: str, ingredient_names: list[str]) -> None:
        return None

    def record_adjustment(self, kind: str, original: str, replacement: Optional[str] = None,
                          load_id: Optional[int] = None) -> None:
        self.db.run("INSERT INTO adjustments (owner_id, kind, original, replacement, cook_id, ts) "
                    "VALUES (?, ?, ?, ?, ?, ?)", (self.user_id, kind, original, replacement or "", load_id, time.time()))


# -- routes -------------------------------------------------------------------
@router.get("", response_model=ProfileOut)
def get_profile(uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> ProfileOut:
    return load_profile(st.db, uid)


@router.put("", response_model=ProfileOut)
def put_profile(body: ProfileIn, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> ProfileOut:
    save_profile(st.db, uid, body)
    st.kitchens.profile_changed(uid)
    return load_profile(st.db, uid)


@router.post("/onboarding", response_model=ProfileOut)
def onboarding(body: OnboardingIn, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> ProfileOut:
    st.db.run("UPDATE profiles SET onboarded = 1, voice_consent = ?, updated_at = ? WHERE user_id = ?",
              (int(body.voice_consent), time.time(), uid))
    st.kitchens.profile_changed(uid)
    return load_profile(st.db, uid)
