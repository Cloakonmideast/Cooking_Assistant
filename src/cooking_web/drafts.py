"""Recipe builder drafts over REST. A draft is saved after every change, so it
survives a reload or reconnect; saving it as a recipe needs an explicit confirm."""

from __future__ import annotations

from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field

from cooking_agent.recipe import Step

from .appstate import AppState, get_state
from .auth import current_user
from .db import jloads
from .kitchen.runtime import KitchenError
from .kitchen.session import WebDraft, lines_to_ingredients
from .recipes import detail, require_recipe

router = APIRouter(prefix="/api/drafts", tags=["drafts"])


class DraftNew(BaseModel):
    title: Optional[str] = Field(default=None, max_length=200)
    servings: Optional[int] = Field(default=None, ge=1, le=50)


class DraftPut(BaseModel):
    title: str = Field(max_length=200)
    servings: Optional[int] = Field(default=None, ge=1, le=50)
    ingredients: list[str] = Field(default_factory=list, max_length=200)
    prep: list[str] = Field(default_factory=list, max_length=100)
    steps: list[str] = Field(default_factory=list, max_length=200)
    rev: int


class CommandIn(BaseModel):
    text: str = Field(min_length=1, max_length=1000)


class SaveIn(BaseModel):
    confirm: bool = False


def _raise(e: KitchenError):
    raise HTTPException(e.status, e.detail)


@router.get("")
async def list_drafts(uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    rows = st.db.all("SELECT * FROM drafts WHERE owner_id = ? AND status = 'open' ORDER BY updated_at DESC", (uid,))
    k = st.kitchens.peek(uid)
    live = k.session.draft if k is not None and isinstance(k.session.draft, WebDraft) else None
    out = []
    for r in rows:
        d = live if live is not None and live.id == r["id"] else WebDraft.from_data(r["id"], r["rev"], jloads(r["data"], {}))
        out.append(d.api(r["updated_at"]))
    return {"drafts": out}


@router.post("")
async def new_draft(body: DraftNew, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    k = st.kitchens.get(uid)
    d = k.new_draft(body.title or "", body.servings)
    return k.draft_api(d)


@router.get("/{draft_id}")
async def get_draft(draft_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    k = st.kitchens.get(uid)
    try:
        return k.draft_api(k.load_draft(draft_id))
    except KitchenError as e:
        _raise(e)


@router.put("/{draft_id}")
async def put_draft(draft_id: int, body: DraftPut, uid: int = Depends(current_user),
                    st: AppState = Depends(get_state)) -> dict:
    k = st.kitchens.get(uid)
    try:
        return k.put_draft(draft_id, body.title, body.servings, lines_to_ingredients(body.ingredients),
                           [Step(instruction=x.strip()) for x in body.prep if x.strip()],
                           [Step(instruction=x.strip()) for x in body.steps if x.strip()], body.rev)
    except KitchenError as e:
        _raise(e)


@router.post("/{draft_id}/command")
async def draft_command(draft_id: int, body: CommandIn, uid: int = Depends(current_user),
                        st: AppState = Depends(get_state)) -> dict:
    k = st.kitchens.get(uid)
    try:
        return await k.draft_command(draft_id, body.text)
    except KitchenError as e:
        _raise(e)


@router.post("/{draft_id}/save")
async def save_draft(draft_id: int, body: SaveIn, uid: int = Depends(current_user),
                     st: AppState = Depends(get_state)) -> dict:
    k = st.kitchens.get(uid)
    try:
        out = k.save_draft(draft_id, body.confirm)
    except KitchenError as e:
        _raise(e)
    return detail(st.db, require_recipe(st.db, uid, out["id"]))


@router.delete("/{draft_id}", status_code=204)
async def delete_draft(draft_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> Response:
    k = st.kitchens.get(uid)
    try:
        k.discard_draft(draft_id)
    except KitchenError as e:
        _raise(e)
    return Response(status_code=204)
