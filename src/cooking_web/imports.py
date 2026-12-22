"""Bringing recipes in: a web page or an uploaded file (preview, then confirm),
and the explicit one-time import of the CLI's local recipe book.

Imported text is untrusted. It is parsed into the recipe schema and stored as
data; nothing in it is ever executed or treated as an instruction (when a model
is used to read a messy source it may only copy, and the CLI's importer checks
that). The web app also never lets a pasted address reach the server's own
network: pages are fetched here, not by the importer, and only from public
addresses.
"""

from __future__ import annotations

import asyncio
import ipaddress
import json
import logging
import re
import secrets
import socket
import sqlite3
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Optional
from urllib.parse import quote, urlparse

from fastapi import APIRouter, Depends, HTTPException, Request
from pydantic import BaseModel, Field
from starlette.datastructures import UploadFile

from cooking_agent.recipe import Recipe
from cooking_agent.recipe_import import USER_AGENT, RecipeImportError, import_recipe

from .appstate import AppState, get_state
from .auth import current_user
from .db import Database, jdumps, jloads
from .profiles import CATEGORY_FIELD, LIST_FIELDS, ProfileIn, load_profile, save_profile
from .recipes import create_recipe, detail, require_recipe

log = logging.getLogger(__name__)

router = APIRouter(prefix="/api/import", tags=["import"])
cli_router = APIRouter(prefix="/api/cli-import", tags=["import"])

MAX_UPLOAD_BYTES = 25 * 1024 * 1024
MAX_PAGE_BYTES = 5 * 1024 * 1024
FETCH_TIMEOUT_S = 20.0
PREVIEW_KEEP_S = 7 * 86400
CLI_OWNER_ONLY = "Only the owner of this computer's account can import its CLI data."


class FetchError(Exception):
    """The page couldn't be downloaded (network, HTTP error, too big)."""


# ------------------------------------------------------------------ fetching pages safely
def check_public_url(url: str) -> None:
    """Allow only http(s) URLs whose host resolves to public addresses.

    Without this a signed-in user could make the server fetch its own loopback or
    private network (``http://127.0.0.1/...``, cloud metadata addresses). Checked
    again on every redirect. (A host that changes its DNS answer between this check
    and the connection is not covered; the server holds nothing a fetch could
    return that the page's author doesn't already publish.)
    """
    parts = urlparse(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ValueError("Only web addresses starting with http:// or https:// can be imported.")
    try:
        infos = socket.getaddrinfo(parts.hostname, parts.port or (443 if parts.scheme == "https" else 80),
                                   type=socket.SOCK_STREAM)
    except OSError as e:
        raise FetchError(f"couldn't find {parts.hostname}") from e
    for info in infos:
        if not ipaddress.ip_address(info[4][0].split("%")[0]).is_global:
            raise ValueError("That address isn't a public web page, so it can't be imported.")


class _CheckedRedirects(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        check_public_url(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def safe_fetch(url: str) -> str:
    """Download a web page as text (public addresses only, size-capped)."""
    check_public_url(url)
    opener = urllib.request.build_opener(_CheckedRedirects())
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "text/html"})
    try:
        with opener.open(req, timeout=FETCH_TIMEOUT_S) as resp:
            raw = resp.read(MAX_PAGE_BYTES + 1)
            if len(raw) > MAX_PAGE_BYTES:
                raise FetchError("the page is too large")
            return raw.decode(resp.headers.get_content_charset() or "utf-8", errors="replace")
    except FetchError:
        raise
    except urllib.error.HTTPError as e:
        raise FetchError(f"the site answered {e.code}") from e
    except (urllib.error.URLError, OSError, TimeoutError) as e:
        raise FetchError(str(getattr(e, "reason", e))) from e


fetch_page = safe_fetch  # a module-level name so tests can swap the network out


# ------------------------------------------------------------------ preview
class UrlIn(BaseModel):
    url: str = Field(min_length=1, max_length=2000)


class ConfirmIn(BaseModel):
    preview_id: str = Field(min_length=1, max_length=64)
    title: Optional[str] = Field(default=None, max_length=200)
    servings: Optional[int] = Field(default=None, ge=1, le=50)


def _safe_filename(name: str) -> str:
    base = re.sub(r"[^\w.\- ]", "_", Path(name or "upload").name).strip(". ") or "upload"
    return base[-80:]  # keep the end: that is where the suffix is


async def _import_url(st: AppState, url: str):
    """(result, source) for a web address: media links go to the video importer,
    pages are fetched here and read from a temporary file."""
    from cooking_agent import media_import as mi

    url = url.strip()
    try:
        if mi.is_media_url(url):
            check_public_url(url)
            res = await import_recipe(url, llm=st.providers.import_llm, transcriber=st.providers.transcriber)
        else:
            page = await asyncio.to_thread(fetch_page, url)
            with tempfile.TemporaryDirectory(prefix="cooking-import-") as tmp:
                path = Path(tmp) / "page.html"
                path.write_text(page, encoding="utf-8")
                res = await import_recipe(str(path), llm=st.providers.import_llm,
                                          transcriber=st.providers.transcriber)
            res.how = res.how.replace("the saved web page", "the web page")
        return res
    except ValueError as e:
        if isinstance(e, RecipeImportError):
            raise
        raise HTTPException(422, str(e))
    except FetchError as e:
        raise HTTPException(502, f"Couldn't fetch that page: {e}")


async def _import_upload(st: AppState, upload: UploadFile):
    name = _safe_filename(upload.filename or "")
    with tempfile.TemporaryDirectory(prefix="cooking-import-") as tmp:
        path = Path(tmp) / name
        size = 0
        with path.open("wb") as out:
            while chunk := await upload.read(1024 * 1024):
                size += len(chunk)
                if size > MAX_UPLOAD_BYTES:
                    raise HTTPException(413, "That file is too large to import (25 MB at most).")
                out.write(chunk)
        if size == 0:
            raise HTTPException(422, "That file is empty.")
        return await import_recipe(str(path), llm=st.providers.import_llm, transcriber=st.providers.transcriber), name


def _preview_out(preview_id: str, recipe: Recipe, how: str, warnings: list[str], source: str) -> dict[str, Any]:
    return {"preview_id": preview_id, "recipe": recipe.model_dump(),
            "ingredient_lines": [i.describe() for i in recipe.ingredients], "how": how, "warnings": warnings,
            "source": source}


@router.post("/preview")
async def preview(request: Request, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    ctype = request.headers.get("content-type", "")
    try:
        if ctype.startswith("multipart/form-data"):
            if int(request.headers.get("content-length") or 0) > MAX_UPLOAD_BYTES + 1024 * 1024:
                raise HTTPException(413, "That file is too large to import (25 MB at most).")
            form = await request.form()
            upload = form.get("file")
            if not isinstance(upload, UploadFile):
                raise HTTPException(422, "Choose a file to import.")
            try:
                res, source = await _import_upload(st, upload)
            finally:
                await upload.close()
            kind = "file"
        else:
            try:
                body = UrlIn.model_validate(await request.json())
            except Exception:
                raise HTTPException(422, "Give a web address (url) or a file.")
            res, source, kind = await _import_url(st, body.url), body.url.strip(), "url"
    except RecipeImportError as e:
        msg = str(e)
        if msg.startswith("could not download"):  # the importer's own fetch of a video/page failed
            raise HTTPException(502, f"Couldn't fetch that page: {msg.removeprefix('could not download ')}")
        raise HTTPException(422, msg)
    except HTTPException:
        raise
    except Exception as e:  # the model or a media tool failed: say so without a stack trace
        log.warning("import failed: %s", e, exc_info=True)
        raise HTTPException(502, "Couldn't read that source right now. Try again, or paste the recipe in.")

    preview_id = secrets.token_urlsafe(12)
    data = {"recipe": res.recipe.model_dump(), "how": res.how, "warnings": res.warnings, "source": source,
            "kind": kind}
    now = time.time()
    with st.db.tx() as c:
        c.execute("DELETE FROM import_previews WHERE owner_id = ? AND created_at < ?", (uid, now - PREVIEW_KEEP_S))
        c.execute("INSERT INTO import_previews (id, owner_id, data, created_at) VALUES (?, ?, ?, ?)",
                  (preview_id, uid, jdumps(data), now))
    return _preview_out(preview_id, res.recipe, res.how, res.warnings, source)


@router.post("/confirm")
def confirm(body: ConfirmIn, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    return confirm_preview(st.db, uid, body.preview_id, body.title, body.servings)


def confirm_preview(db: Database, owner_id: int, preview_id: str, title: Optional[str] = None,
                    servings: Optional[int] = None) -> dict:
    row = db.one("SELECT data FROM import_previews WHERE id = ? AND owner_id = ?", (preview_id, owner_id))
    if row is None:
        raise HTTPException(404, "That import preview has expired. Import the recipe again.")
    data = jloads(row["data"], {})
    recipe = Recipe.model_validate(data["recipe"])
    update: dict[str, Any] = {}
    if title and title.strip():
        update["title"] = " ".join(title.split())
    if servings:  # the stated servings only; quantities stay as written
        update["servings"] = servings
    if update:
        recipe = recipe.model_copy(update=update)
    source = data.get("source", "")
    ref = {"type": "url", "url": source} if data.get("kind") == "url" else {"type": "file", "file": source}
    rid, _ = create_recipe(db, owner_id, recipe, "imported", ref, save_key=f"import:{preview_id}")
    return detail(db, require_recipe(db, owner_id, rid))


# ------------------------------------------------------------------ the CLI's recipe book
def cli_import_allowed(st: AppState, user_id: int) -> bool:
    """Only the owner of the computer may read its CLI data: the account named in
    CLI_IMPORT_OWNER, or when that's unset, the first account created."""
    row = st.db.one("SELECT email FROM users WHERE id = ?", (user_id,))
    if row is None:
        return False
    owner = (st.settings.cli_import_owner or "").strip().lower()
    if owner:
        return row["email"].strip().lower() == owner
    first = st.db.one("SELECT MIN(id) AS id FROM users")
    return first is not None and first["id"] == user_id


def cli_db_file(st: AppState) -> Path:
    return Path(st.settings.cli_db_path).expanduser()


def open_cli_db(path: Path) -> sqlite3.Connection:
    """Open the CLI's database read-only. Never creates the file and cannot write to it."""
    uri = "file:" + quote(path.resolve().as_posix(), safe="/:") + "?mode=ro"
    con = sqlite3.connect(uri, uri=True, timeout=2.0)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA query_only = ON")
    return con


def read_cli(path: Path) -> tuple[list[dict], list[dict]]:
    """(recipes, preferences) from the CLI database; a missing table counts as empty.
    Recipes: {cli_id, recipe, source}. Preferences: {category, value}."""
    con = open_cli_db(path)
    try:
        recipes: list[dict] = []
        try:
            rows = con.execute("SELECT id, title, data, source FROM recipes ORDER BY title COLLATE NOCASE").fetchall()
        except sqlite3.OperationalError:
            rows = []
        for r in rows:
            try:
                recipes.append({"cli_id": int(r["id"]), "recipe": Recipe.model_validate(json.loads(r["data"])),
                                "source": r["source"]})
            except Exception:  # an unreadable row doesn't stop the rest
                log.warning("skipping CLI recipe %s: not a valid recipe", r["id"])
        prefs: list[dict] = []
        try:
            for r in con.execute("SELECT category, value FROM preferences ORDER BY id"):
                if r["category"] in CATEGORY_FIELD and str(r["value"]).strip():
                    prefs.append({"category": r["category"], "value": str(r["value"]).strip()})
        except sqlite3.OperationalError:
            pass
        return recipes, prefs
    finally:
        con.close()


def _unavailable(reason: str) -> dict[str, Any]:
    return {"available": False, "reason": reason, "recipes": [], "preferences": []}


def cli_preview(st: AppState, user_id: int) -> dict[str, Any]:
    if not cli_import_allowed(st, user_id):
        return _unavailable(CLI_OWNER_ONLY)
    path = cli_db_file(st)
    if not path.is_file():
        return _unavailable("No recipe book from the command-line app was found on this computer.")
    try:
        recipes, prefs = read_cli(path)
    except sqlite3.Error:
        return _unavailable("The command-line app's recipe book couldn't be read.")
    done = {r["cli_recipe_id"] for r in st.db.all("SELECT cli_recipe_id FROM cli_imports WHERE owner_id = ?",
                                                  (user_id,))}
    return {"available": True, "path": str(path), "preferences": prefs,
            "recipes": [{"cli_id": r["cli_id"], "title": r["recipe"].title, "servings": r["recipe"].servings,
                         "already_imported": r["cli_id"] in done} for r in recipes]}


def merge_preferences(db: Database, user_id: int, prefs: list[dict]) -> int:
    """Add CLI preferences to the profile without duplicates; returns how many were new."""
    current = load_profile(db, user_id)
    fields = {f: list(getattr(current, f)) for f in LIST_FIELDS}
    added = 0
    for p in prefs:
        f = CATEGORY_FIELD[p["category"]]
        value = " ".join(p["value"].lower().split()).strip(" ,.")[:80]
        if value and value not in fields[f]:
            fields[f].append(value)
            added += 1
    if added:
        save_profile(db, user_id, ProfileIn(**fields, usual_servings=current.usual_servings))
    return added


class CliImportIn(BaseModel):
    recipe_ids: list[int] = Field(default_factory=list, max_length=1000)
    include_preferences: bool = False


def run_cli_import(st: AppState, user_id: int, recipe_ids: list[int], include_preferences: bool) -> dict[str, int]:
    if not cli_import_allowed(st, user_id):
        raise HTTPException(403, CLI_OWNER_ONLY)
    path = cli_db_file(st)
    if not path.is_file():
        raise HTTPException(404, "No recipe book from the command-line app was found on this computer.")
    try:
        recipes, prefs = read_cli(path)
    except sqlite3.Error:
        raise HTTPException(422, "The command-line app's recipe book couldn't be read.")
    by_id = {r["cli_id"]: r for r in recipes}
    wanted = list(dict.fromkeys(recipe_ids))
    done = {r["cli_recipe_id"] for r in st.db.all("SELECT cli_recipe_id FROM cli_imports WHERE owner_id = ?",
                                                  (user_id,))}
    imported = skipped = 0
    for cli_id in wanted:
        item = by_id.get(cli_id)
        if item is None or cli_id in done:
            skipped += 1
            continue
        rid, created = create_recipe(st.db, user_id, item["recipe"], "cli_import",
                                     {"type": "cli", "cli_id": cli_id}, save_key=f"cli:{cli_id}")
        st.db.run("INSERT INTO cli_imports (owner_id, cli_recipe_id, recipe_id) VALUES (?, ?, ?) "
                  "ON CONFLICT (owner_id, cli_recipe_id) DO NOTHING",
                  (user_id, cli_id, rid))
        imported += created
        skipped += not created
    out = {"imported": imported, "skipped": skipped}
    if include_preferences and prefs:
        out["preferences_added"] = merge_preferences(st.db, user_id, prefs)
        if out["preferences_added"] and getattr(st, "kitchens", None) is not None:
            st.kitchens.profile_changed(user_id)
    return out


@cli_router.get("")
def cli_preview_route(uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    return cli_preview(st, uid)


@cli_router.post("")
def cli_import_route(body: CliImportIn, uid: int = Depends(current_user), st: AppState = Depends(get_state)) -> dict:
    return run_cli_import(st, uid, body.recipe_ids, body.include_preferences)
