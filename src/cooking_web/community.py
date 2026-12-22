"""Public recipe snapshots and community feedback."""

from __future__ import annotations

import io
import time
from typing import Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError
from pydantic import BaseModel, Field, field_validator

from cooking_agent.recipe import Recipe

from .appstate import AppState, get_state
from .auth import current_user, user_for_token
from .db import Database, jdumps, jloads
from .profiles import agent_profile
from .recipes import create_recipe, recipe_chunks, require_recipe
from .safety import warnings as diet_warnings

router = APIRouter(prefix="/api/community", tags=["community"])
PAGE = 20
MAX_PHOTO_BYTES = 5 * 1024 * 1024

PUBLIC_SELECT = (
    "SELECT p.id AS post_id, p.owner_id, p.published, p.updated_at, "
    "r.id AS revision_id, r.number, r.author, r.attribution, r.tags, r.title, "
    "(r.photo IS NOT NULL) AS has_photo, r.data, "
    "(SELECT COUNT(*) FROM community_reactions f WHERE f.post_id = p.id AND f.made = 1) AS made_count, "
    "(SELECT COUNT(*) FROM community_reactions f WHERE f.post_id = p.id AND f.liked = 1) AS like_count, "
    "(SELECT COUNT(*) FROM community_comments c WHERE c.post_id = p.id AND c.hidden = 0) AS comment_count "
    "FROM community_posts p JOIN community_revisions r ON r.id = p.revision_id "
)


def optional_user(request: Request, st: AppState = Depends(get_state)) -> int | None:
    return user_for_token(st, request.cookies.get(st.settings.cookie_name))


def public_post(db: Database, post_id: int):
    row = db.one(PUBLIC_SELECT + "WHERE p.id = ? AND p.published = 1", (post_id,))
    if row is None:
        raise HTTPException(404, "This community recipe is unavailable.")
    return row


def public_recipe(recipe: Recipe) -> dict:
    return {"title": recipe.title, "servings": recipe.servings,
            "ingredient_lines": [ingredient.describe() for ingredient in recipe.ingredients],
            "prep": [step.model_dump() for step in recipe.prep], "steps": [step.model_dump() for step in recipe.steps]}


def post_summary(row) -> dict:
    return {"id": row["post_id"], "title": row["title"], "author": row["author"], "tags": jloads(row["tags"], []),
            "revision": row["number"], "made_count": row["made_count"], "like_count": row["like_count"],
            "comment_count": row["comment_count"], "photo_url": f"/api/community/posts/{row['post_id']}/photo"
            if row["has_photo"] else None}


def source_reference(row) -> dict:
    return {"type": "community", "post_id": row["post_id"], "revision": row["number"],
            "author": row["author"], "title": row["title"]}


def community_revision(db: Database, revision_id: int):
    return db.one("SELECT r.*, r.number AS revision, r.post_id FROM community_revisions r WHERE r.id = ?", (revision_id,))


def _tags(text: str) -> list[str]:
    tags = list(dict.fromkeys(" ".join(tag.lower().split()) for tag in text.split(",") if tag.strip()))
    if len(tags) > 8 or any(len(tag) > 30 for tag in tags):
        raise HTTPException(422, "Use up to eight tags of 30 characters each.")
    return tags


def _photo(file: UploadFile | None) -> bytes | None:
    if file is None:
        return None
    raw = file.file.read(MAX_PHOTO_BYTES + 1)
    if len(raw) > MAX_PHOTO_BYTES:
        raise HTTPException(413, "Use a photo under 5 MB.")
    try:
        with Image.open(io.BytesIO(raw), formats=("JPEG", "PNG", "WEBP")) as image:
            if image.width * image.height > 16_000_000:
                raise HTTPException(422, "Use a photo under 16 megapixels.")
            clean = ImageOps.exif_transpose(image).convert("RGB")
            clean.thumbnail((1280, 1280))
            result = io.BytesIO()
            clean.save(result, format="JPEG", quality=85, exif=b"")
            return result.getvalue()
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as exc:
        raise HTTPException(422, "Choose a readable JPEG, PNG or WebP photo.") from exc


@router.get("/posts")
def directory(q: str = Query(default="", max_length=200), tag: str = Query(default="", max_length=30),
              page: int = Query(default=1, ge=1, le=1000), st: AppState = Depends(get_state)) -> dict:
    from .rag import database_search_query, query_terms

    sql = PUBLIC_SELECT + "WHERE p.published = 1"
    params: list = []
    if q.strip():
        match = database_search_query(st.db, query_terms(q))
        if not match:
            return {"posts": [], "has_more": False}
        predicate = "search_text @@ to_tsquery('english', ?)" if st.db.postgres else "community_chunks MATCH ?"
        sql += f" AND p.id IN (SELECT post_id FROM community_chunks WHERE {predicate})"
        params.append(match)
    if tag.strip():
        tags = "jsonb_array_elements_text(r.tags::jsonb)" if st.db.postgres else "json_each(r.tags)"
        sql += f" AND EXISTS (SELECT 1 FROM {tags} WHERE value = ?)"
        params.append(" ".join(tag.lower().split()))
    rows = st.db.all(sql + " ORDER BY p.updated_at DESC, p.id DESC LIMIT ? OFFSET ?",
                     (*params, PAGE + 1, (page - 1) * PAGE))
    return {"posts": [post_summary(row) for row in rows[:PAGE]], "has_more": len(rows) > PAGE}


def _comment(row, uid: int | None) -> dict:
    return {"id": row["id"], "author": row["author"], "body": row["body"], "created_at": row["created_at"],
            "edited_at": row["edited_at"], "can_edit": row["user_id"] == uid}


@router.get("/posts/{post_id}")
def detail(post_id: int, page: int = Query(default=1, ge=1, le=1000), uid: int | None = Depends(optional_user),
           st: AppState = Depends(get_state)) -> dict:
    row = public_post(st.db, post_id)
    comments = st.db.all("SELECT * FROM community_comments WHERE post_id = ? AND hidden = 0 ORDER BY id DESC LIMIT ? OFFSET ?",
                         (post_id, PAGE + 1, (page - 1) * PAGE))
    reaction = st.db.one("SELECT made, liked FROM community_reactions WHERE post_id = ? AND user_id = ?", (post_id, uid))
    recipe = Recipe.model_validate_json(row["data"])
    warnings = diet_warnings(agent_profile(st.db, uid), [ingredient.name for ingredient in recipe.ingredients]) if uid is not None else []
    return post_summary(row) | public_recipe(recipe) | {
        "attribution": jloads(row["attribution"]), "is_owner": row["owner_id"] == uid,
        "warnings": warnings,
        "made": bool(reaction and reaction["made"]), "liked": bool(reaction and reaction["liked"]),
        "comments": [_comment(comment, uid) for comment in comments[:PAGE]], "has_more_comments": len(comments) > PAGE,
    }


@router.get("/posts/{post_id}/photo")
def photo(post_id: int, st: AppState = Depends(get_state)) -> Response:
    row = st.db.one("SELECT r.photo FROM community_posts p JOIN community_revisions r ON r.id = p.revision_id "
                    "WHERE p.id = ? AND p.published = 1 AND r.photo IS NOT NULL", (post_id,))
    if row is None:
        raise HTTPException(404, "This recipe photo is unavailable.")
    return Response(row["photo"], media_type="image/jpeg")


def _preview(db: Database, uid: int, recipe_id: int) -> dict:
    stored = require_recipe(db, uid, recipe_id)
    user = db.one("SELECT display_name FROM users WHERE id = ?", (uid,))
    ref = stored.source_ref or {}
    attribution = {"post_id": ref["post_id"], "title": ref.get("title", "Community recipe"),
                   "author": ref.get("author", "Community cook")} if ref.get("type") == "community" and ref.get("post_id") else None
    post = db.one("SELECT p.id, p.published, r.tags, (r.photo IS NOT NULL) AS has_photo FROM community_posts p "
                  "JOIN community_revisions r ON r.id = p.revision_id WHERE p.owner_id = ? AND p.source_recipe_id = ?",
                  (uid, recipe_id))
    return public_recipe(stored.recipe) | {"version": stored.version, "author": user["display_name"], "attribution": attribution,
            "post_id": post["id"] if post else None, "published": bool(post and post["published"]),
            "tags": jloads(post["tags"], []) if post else [], "has_photo": bool(post and post["has_photo"])}


@router.get("/recipes/{recipe_id}/preview")
def preview(recipe_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    return _preview(st.db, uid, recipe_id)


@router.get("/recipes/{recipe_id}/photo")
def preview_photo(recipe_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> Response:
    row = st.db.one("SELECT r.photo FROM community_posts p JOIN community_revisions r ON r.id = p.revision_id "
                    "WHERE p.owner_id = ? AND p.source_recipe_id = ? AND r.photo IS NOT NULL", (uid, recipe_id))
    if row is None:
        raise HTTPException(404, "There is no photo to preview.")
    return Response(row["photo"], media_type="image/jpeg")


@router.post("/recipes/{recipe_id}/publish")
def publish(recipe_id: int, version: int = Form(ge=1), public_author: str = Form(max_length=254),
            tags: str = Form(default="", max_length=250), remove_photo: bool = Form(default=False),
            photo_file: UploadFile | None = File(default=None), uid: int = Depends(current_user),
            st: AppState = Depends(get_state)) -> dict:
    require_recipe(st.db, uid, recipe_id)
    image = _photo(photo_file)
    tag_list = _tags(tags)
    with st.db.tx() as conn:
        view = _preview(st.db, uid, recipe_id)
        stored = require_recipe(st.db, uid, recipe_id)
        if view["version"] != version or view["author"] != public_author:
            raise HTTPException(409, "The recipe or display name changed. Open the preview again.")
        old = conn.execute("SELECT p.id, r.number, r.photo, r.data, r.author, r.tags, r.attribution, p.published "
                           "FROM community_posts p JOIN community_revisions r ON r.id = p.revision_id "
                           "WHERE p.owner_id = ? AND p.source_recipe_id = ?", (uid, recipe_id)).fetchone()
        data = stored.recipe.model_dump_json()
        encoded_tags = jdumps(tag_list)
        attribution = jdumps(view["attribution"]) if view["attribution"] else None
        if image is None and old and not remove_photo:
            image = old["photo"]
        if old and old["published"] and (data, public_author, encoded_tags, attribution, image) == (
                old["data"], old["author"], old["tags"], old["attribution"], old["photo"]):
            return {"id": old["id"], "revision": old["number"]}
        now = time.time()
        post_id = old["id"] if old else conn.execute(
            "INSERT INTO community_posts(owner_id, source_recipe_id, updated_at) VALUES (?, ?, ?) RETURNING id",
            (uid, recipe_id, now)).fetchone()["id"]
        revision = old["number"] + 1 if old else 1
        revision_id = conn.execute("INSERT INTO community_revisions(post_id, number, title, data, author, attribution, tags, photo) "
                                   "VALUES (?, ?, ?, ?, ?, ?, ?, ?) RETURNING id",
                                   (post_id, revision, stored.recipe.title, data, public_author, attribution, encoded_tags, image)
                                   ).fetchone()["id"]
        conn.execute("UPDATE community_posts SET revision_id = ?, published = 1, updated_at = ? WHERE id = ?",
                     (revision_id, now, post_id))
        conn.execute("DELETE FROM community_chunks WHERE post_id = ?", (post_id,))
        chunks = recipe_chunks(stored.recipe) + [("tags", 0, " ".join(tag_list))]
        conn.executemany("INSERT INTO community_chunks(text, post_id, kind, number) VALUES (?, ?, ?, ?)",
                         [(text, post_id, kind, number) for kind, number, text in chunks])
    return {"id": post_id, "revision": revision}


@router.delete("/posts/{post_id}", status_code=204)
def unpublish(post_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> Response:
    with st.db.tx() as conn:
        result = conn.execute("UPDATE community_posts SET published = 0 WHERE id = ? AND owner_id = ?", (post_id, uid))
        if not result.rowcount:
            raise HTTPException(404, "This post isn't yours.")
        conn.execute("DELETE FROM community_chunks WHERE post_id = ?", (post_id,))
    return Response(status_code=204)


@router.post("/posts/{post_id}/copy")
def save_copy(post_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    row = public_post(st.db, post_id)
    recipe_id, created = create_recipe(st.db, uid, Recipe.model_validate_json(row["data"]), "community",
                                      source_ref=source_reference(row), save_key=f"community:{post_id}:{row['revision_id']}")
    return {"recipe_id": recipe_id, "created": created}


@router.post("/posts/{post_id}/cook")
async def cook(post_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    row = public_post(st.db, post_id)
    return await st.kitchens.get(uid).open_community(Recipe.model_validate_json(row["data"]), row["revision_id"])


class ReactionIn(BaseModel):
    made: bool
    liked: bool


class CommentIn(BaseModel):
    body: str = Field(max_length=2000)

    @field_validator("body")
    @classmethod
    def trim(cls, value: str) -> str:
        if not value.strip():
            raise ValueError("Write a comment first.")
        return value.strip()


class ReportIn(BaseModel):
    reason: Literal["spam", "abuse", "unsafe advice", "other"]


@router.put("/posts/{post_id}/reaction", status_code=204)
def react(post_id: int, body: ReactionIn, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> Response:
    with st.db.tx() as conn:
        public_post(st.db, post_id)
        if body.liked and not body.made:
            raise HTTPException(422, "Mark the recipe as made before leaving a like.")
        conn.execute("INSERT INTO community_reactions(post_id, user_id, made, liked) VALUES (?, ?, ?, ?) "
                     "ON CONFLICT(post_id, user_id) DO UPDATE SET made = excluded.made, liked = excluded.liked",
                     (post_id, uid, int(body.made), int(body.liked)))
    return Response(status_code=204)


def _require_comment(db: Database, post_id: int, comment_id: int, owner: int | None = None):
    public_post(db, post_id)
    row = db.one("SELECT * FROM community_comments WHERE id = ? AND post_id = ? AND hidden = 0", (comment_id, post_id))
    if row is None or (owner is not None and row["user_id"] != owner):
        raise HTTPException(404, "This comment is unavailable.")
    return row


@router.post("/posts/{post_id}/comments", status_code=201)
def comment(post_id: int, body: CommentIn, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    with st.db.tx() as conn:
        public_post(st.db, post_id)
        author = conn.execute("SELECT display_name FROM users WHERE id = ?", (uid,)).fetchone()["display_name"]
        cid = conn.execute("INSERT INTO community_comments(post_id, user_id, author, body, created_at) "
                           "VALUES (?, ?, ?, ?, ?) RETURNING id", (post_id, uid, author, body.body, time.time())).fetchone()["id"]
        return _comment(_require_comment(st.db, post_id, cid), uid)


@router.put("/posts/{post_id}/comments/{comment_id}", status_code=204)
def edit_comment(post_id: int, comment_id: int, body: CommentIn, uid: int = Depends(current_user),
                 st: AppState = Depends(get_state)) -> Response:
    with st.db.tx() as conn:
        _require_comment(st.db, post_id, comment_id, uid)
        conn.execute("UPDATE community_comments SET body = ?, edited_at = ? WHERE id = ?", (body.body, time.time(), comment_id))
    return Response(status_code=204)


@router.delete("/posts/{post_id}/comments/{comment_id}", status_code=204)
def delete_comment(post_id: int, comment_id: int, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> Response:
    with st.db.tx() as conn:
        _require_comment(st.db, post_id, comment_id, uid)
        conn.execute("DELETE FROM community_comments WHERE id = ?", (comment_id,))
    return Response(status_code=204)


@router.post("/posts/{post_id}/comments/{comment_id}/report", status_code=204)
def report(post_id: int, comment_id: int, body: ReportIn, uid: int = Depends(current_user),
           st: AppState = Depends(get_state)) -> Response:
    with st.db.tx() as conn:
        row = _require_comment(st.db, post_id, comment_id)
        if row["user_id"] == uid:
            raise HTTPException(422, "You can delete your own comment.")
        conn.execute("INSERT INTO community_reports(comment_id, user_id, reason, created_at) VALUES (?, ?, ?, ?) "
                     "ON CONFLICT (comment_id, user_id) DO NOTHING",
                     (comment_id, uid, body.reason, time.time()))
    return Response(status_code=204)


def moderator(uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> int:
    if uid != st.settings.community_moderator_user_id:
        raise HTTPException(403, "Community moderator access is required.")
    return uid


@router.get("/moderation")
def reports(_: int = Depends(moderator), st: AppState = Depends(get_state)) -> dict:
    return {"reports": [dict(row) for row in st.db.all(
        "SELECT f.id, f.reason, c.body, c.author, c.post_id FROM community_reports f "
        "JOIN community_comments c ON c.id = f.comment_id WHERE f.status = 'pending' ORDER BY f.id DESC LIMIT 100")]}


class ResolveIn(BaseModel):
    action: Literal["dismiss", "hide"]


@router.post("/moderation/{report_id}", status_code=204)
def resolve(report_id: int, body: ResolveIn, _: int = Depends(moderator), st: AppState = Depends(get_state)) -> Response:
    with st.db.tx() as conn:
        row = conn.execute("SELECT comment_id FROM community_reports WHERE id = ? AND status = 'pending'", (report_id,)).fetchone()
        if not row:
            raise HTTPException(404, "That report is no longer pending.")
        if body.action == "hide":
            conn.execute("UPDATE community_comments SET hidden = 1 WHERE id = ?", (row["comment_id"],))
            conn.execute("UPDATE community_reports SET status = 'hidden' WHERE comment_id = ? AND status = 'pending'",
                         (row["comment_id"],))
        else:
            conn.execute("UPDATE community_reports SET status = 'dismissed' WHERE id = ?", (report_id,))
    return Response(status_code=204)
