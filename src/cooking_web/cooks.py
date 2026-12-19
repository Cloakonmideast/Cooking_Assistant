"""Cooks (a working copy of a recipe being cooked) and timers, over REST.

Everything goes through the account's kitchen, the same one the WebSocket
uses, so a REST change shows on every connected device at once.
"""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field, model_validator

from .appstate import AppState, get_state
from .auth import current_user
from .db import jloads
from .kitchen.runtime import Kitchen, KitchenError

router = APIRouter(prefix="/api", tags=["cooks"])


def kitchen_for(uid: int, st: AppState) -> Kitchen:
    return st.kitchens.get(uid)


def _raise(e: KitchenError):
    raise HTTPException(e.status, e.detail)


# ------------------------------------------------------------------ cooks
class GenerateIn(BaseModel):
    dish: str = Field(min_length=1, max_length=200)
    servings: Optional[int] = Field(default=None, ge=1, le=50)
    constraints: Optional[str] = Field(default=None, max_length=500)
    pantry: list[str] = Field(default_factory=list, max_length=100)


class CookIn(BaseModel):
    recipe_id: Optional[int] = None
    generate: Optional[GenerateIn] = None

    @model_validator(mode="after")
    def _one(self):
        if (self.recipe_id is None) == (self.generate is None):
            raise ValueError("Give either recipe_id or generate.")
        return self


class SaveIn(BaseModel):
    title: Optional[str] = Field(default=None, max_length=200)


@router.post("/cooks")
async def create_cook(body: CookIn, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    k = kitchen_for(uid, st)
    try:
        if body.recipe_id is not None:
            return await k.open_recipe(body.recipe_id)
        g = body.generate
        return await k.generate(g.dish.strip(), g.servings, g.constraints, g.pantry)
    except KitchenError as e:
        _raise(e)


@router.get("/cooks")
async def list_cooks(uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    rows = st.db.all("SELECT id, title, state, status, updated_at FROM cooks WHERE owner_id = ? AND status = 'active' "
                     "ORDER BY updated_at DESC LIMIT 20", (uid,))
    out = []
    for r in rows:
        s = jloads(r["state"], {})
        recipe = s.get("recipe") or {}
        phase = s.get("phase")
        stage = ("cooking" if phase == "cooking" else "done" if phase == "done" else
                 "prep" if s.get("prep_active") else "preview")
        out.append({"id": r["id"], "title": r["title"], "stage": stage, "step_index": s.get("step_index", -1),
                    "total_steps": len(recipe.get("steps", [])), "updated_at": r["updated_at"]})
    return {"cooks": out}


@router.get("/cooks/active")
async def active_cook(uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    cook = kitchen_for(uid, st).cook_api()
    return {"cook": cook if cook and cook["status"] == "active" else None}


@router.get("/cooks/{cook_id}")
async def get_cook(cook_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    cook = kitchen_for(uid, st).cook_api(cook_id)
    if cook is None:
        raise HTTPException(404, "That cook isn't yours or doesn't exist.")
    return cook


@router.post("/cooks/{cook_id}/open")
async def open_cook(cook_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    try:
        return await kitchen_for(uid, st).open_cook(cook_id)
    except KitchenError as e:
        _raise(e)


@router.post("/cooks/{cook_id}/save")
async def save_cook(cook_id: int, body: SaveIn, uid: int = Depends(current_user),
                    st: AppState = Depends(get_state)) -> dict:
    k = kitchen_for(uid, st)
    try:
        if cook_id != k.cook_id:
            await k.open_cook(cook_id)
        return k.save_variant(body.title)
    except KitchenError as e:
        _raise(e)


@router.post("/cooks/{cook_id}/discard-changes")
async def discard_changes(cook_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    k = kitchen_for(uid, st)
    try:
        if cook_id != k.cook_id:
            await k.open_cook(cook_id)
        return await k.discard_changes(cook_id)
    except KitchenError as e:
        _raise(e)


@router.post("/cooks/{cook_id}/finish")
async def finish_cook(cook_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    try:
        out = await kitchen_for(uid, st).finish(cook_id)
    except KitchenError as e:
        _raise(e)
    if out is None:
        raise HTTPException(404, "That cook isn't yours or doesn't exist.")
    return out


# ------------------------------------------------------------------ timers
class TimerIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    seconds: float = Field(gt=0, le=24 * 3600)
    action_id: str = Field(default="", max_length=100)


class TimerActionIn(BaseModel):
    action_id: str = Field(default="", max_length=100)


class ExtendIn(TimerActionIn):
    seconds: float = Field(gt=0, le=6 * 3600)


class AckIn(BaseModel):
    ids: list[int] = Field(max_length=100)


async def _timer(uid: int, st: AppState, name: str, args: dict, action_id: str) -> dict:
    k = kitchen_for(uid, st)
    out = await k.run_action(None, name, args, action_id)
    if not out.get("ok"):
        err = out.get("error") or "That didn't work."
        raise HTTPException(404 if "doesn't exist" in err else 409, err)
    if "result" in out:
        return out["result"]
    row = k.timers._row(int(args["id"]))
    return k.timers.api(row)


@router.get("/timers")
async def list_timers(uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    import time
    k = kitchen_for(uid, st)
    return {"server_now": int(time.time() * 1000), "timers": k.timers_api()}


@router.post("/timers")
async def create_timer(body: TimerIn, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    return await _timer(uid, st, "timer_start", {"name": body.name, "seconds": body.seconds}, body.action_id)


@router.post("/timers/ack", status_code=204)
async def ack_timers(body: AckIn, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> Response:
    k = kitchen_for(uid, st)
    k.timers.acknowledge(body.ids)
    return Response(status_code=204)


@router.post("/timers/{timer_id}/pause")
async def pause_timer(timer_id: int, body: TimerActionIn, uid: int = Depends(current_user),
                      st: AppState = Depends(get_state)) -> dict:
    return await _timer(uid, st, "timer_pause", {"id": timer_id}, body.action_id)


@router.post("/timers/{timer_id}/resume")
async def resume_timer(timer_id: int, body: TimerActionIn, uid: int = Depends(current_user),
                       st: AppState = Depends(get_state)) -> dict:
    return await _timer(uid, st, "timer_resume", {"id": timer_id}, body.action_id)


@router.post("/timers/{timer_id}/cancel")
async def cancel_timer(timer_id: int, body: TimerActionIn, uid: int = Depends(current_user),
                       st: AppState = Depends(get_state)) -> dict:
    return await _timer(uid, st, "timer_cancel", {"id": timer_id}, body.action_id)


@router.post("/timers/{timer_id}/extend")
async def extend_timer(timer_id: int, body: ExtendIn, uid: int = Depends(current_user),
                       st: AppState = Depends(get_state)) -> dict:
    return await _timer(uid, st, "timer_extend", {"id": timer_id, "seconds": body.seconds}, body.action_id)
