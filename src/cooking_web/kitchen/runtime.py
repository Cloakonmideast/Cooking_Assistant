"""One kitchen per signed-in account: the cooking session, timers, the agent,
and the devices connected to it.

Every device of an account (phone, tablet, laptop) talks to the same kitchen,
so they all see the same cook, draft and timers. Voice, typed text and taps
all end up in the same tools (``WebToolBox.dispatch``); the state is saved to
SQLite after every change, so a reload, reconnect or server restart resumes
where the cook was.

A kitchen lives while a device is connected or a request uses it, and is
released ``kitchen_idle_s`` after the last one leaves. Timers keep their
deadlines in the database meanwhile: one that ends while nobody is connected
is shown as missed on the next visit.
"""

from __future__ import annotations

import asyncio
import contextlib
import dataclasses
import json
import logging
import time
from contextvars import ContextVar
from typing import Any, Callable, Optional

from cooking_agent.providers.base import ToolCall
from cooking_agent.recipe import Recipe
from cooking_agent.tools import ToolBox

from ..db import Database, jdumps, jloads
from ..profiles import WebPreferences, agent_profile, load_profile
from ..providers import UNHEARD, ProviderSet, new_stt
from ..recipes import (UserRecipeStore, create_recipe, get_recipe, get_snapshot, get_version, require_recipe, save_snapshot)
from ..safety import warnings as diet_warnings
from .agent import SPOKEN_ACTIONS, WebAgent
from .hindi import CHEF_WAKE, canonical_command
from .session import WebCookingSession, WebDraft
from .setup import ProfileSetup
from .timers import PersistentTimers

log = logging.getLogger(__name__)

SILENT_ACTIONS = {"check_ingredient", "check_prep", "scale_servings", "edit_ingredient", "swap_ingredient",
                  "remove_ingredient", "add_ingredient", "edit_step"}
TIMER_ACTIONS = {"timer_start", "timer_pause", "timer_resume", "timer_cancel", "timer_extend"}
# Taps that move through the recipe: a stale expected_rev (a double tap, or another
# device moved on first) is refused instead of skipping a step.
NAV_ACTIONS = {"next_step", "previous_step", "start_cooking", "next_prep", "start_prep"}
ACTION_LOG_DAYS = 2
CHEF_WAKE_WINDOW_S = 10
CHEF_FOLLOW_UP_WINDOW_S = 20


class KitchenError(Exception):
    def __init__(self, status: int, detail: str):
        super().__init__(detail)
        self.status, self.detail = status, detail


def _ms(t: Optional[float]) -> Optional[int]:
    return int(t * 1000) if t is not None else None


class Conn:
    """One device's WebSocket, as the kitchen sees it."""

    def __init__(self, client_id: str, send_text: Callable[[str], Any], send_bytes: Callable[[bytes], Any]):
        self.client_id = client_id
        self._send_text = send_text
        self._send_bytes = send_bytes
        self.screen = "other"
        self.cook_id: Optional[int] = None
        self.draft_id: Optional[int] = None
        self.muted = False
        self.open = True
        self.stt_task: Optional[asyncio.Task] = None
        self.frames: Optional[asyncio.Queue] = None
        self.chef_mode = False
        self.chef_armed_until = 0.0

    def chef_ready(self, *, follow_up: bool = False) -> None:
        if not self.open or not self.chef_mode or self.stt_task is None or self.stt_task.done():
            return
        seconds = CHEF_FOLLOW_UP_WINDOW_S if follow_up else CHEF_WAKE_WINDOW_S
        self.chef_armed_until = time.monotonic() + seconds
        self.send_json({"type": "chef_ready", "follow_up": follow_up, "seconds": seconds})

    def send_json(self, msg: dict) -> None:
        if self.open:
            self._send_text(json.dumps(msg))

    def send_bytes(self, data: bytes) -> None:
        if self.open:
            self._send_bytes(data)


class Kitchen:
    def __init__(self, registry: "KitchenRegistry", user_id: int):
        self.registry = registry
        self.db: Database = registry.db
        self.ps: ProviderSet = registry.providers
        self.user_id = user_id
        self.conns: list[Conn] = []
        self.audio_from: Optional[Conn] = None  # the device that spoke or tapped last hears the reply
        self._recipe_request: ContextVar[Optional[tuple[Conn, str]]] = ContextVar("recipe_request", default=None)
        self._builder_conn: Optional[Conn] = None
        self._seq = 0
        self._release_task: Optional[asyncio.Task] = None
        self._tasks: list[asyncio.Task] = []
        self.closed = False
        self._listeners: list[Callable[[str, str], None]] = []

        self.session = WebCookingSession()
        self.store = UserRecipeStore(self.db, user_id)
        self.prefs = WebPreferences(self.db, user_id)
        self.profile_setup = ProfileSetup(self.db, user_id, self.ps)
        self.timers = PersistentTimers(self.db, user_id, on_fire=self._timer_fired, on_change=self._timers_changed)
        self.cook_id: Optional[int] = None
        self.cook_rev = 0
        self.cook_meta: dict = {}
        self._saved_state: Optional[str] = None
        self._load_active()
        self.agent = WebAgent(self, self.ps.llm, self.ps.new_tts())

    # ================================================================ lifecycle
    def start(self) -> None:
        self.timers.load()
        self._tasks = self.agent.start_background()

    async def close(self) -> None:
        self.closed = True
        for c in list(self.conns):
            self._stop_voice(c)
        with contextlib.suppress(Exception):
            await self.agent._cancel_output()
        for t in self._tasks:
            t.cancel()
        await self.timers.aclose()
        with contextlib.suppress(Exception):
            if hasattr(self.agent.tts, "aclose"):
                await self.agent.tts.aclose()

    def attach(self, conn: Conn) -> None:
        self.conns.append(conn)
        if self._release_task:
            self._release_task.cancel()
            self._release_task = None

    def detach(self, conn: Conn) -> None:
        conn.open = False
        self._stop_voice(conn)
        if conn in self.conns:
            self.conns.remove(conn)
        if self.audio_from is conn:
            self.audio_from = None
        if self._builder_conn is conn:
            self._builder_conn = None
        self.touch()

    def touch(self) -> None:
        """Something used the kitchen: release it once idle and nobody is connected."""
        if self.conns or self.closed:
            return
        if self._release_task:
            self._release_task.cancel()
        self._release_task = asyncio.get_running_loop().create_task(self._release_later())

    async def _release_later(self) -> None:
        await asyncio.sleep(self.registry.idle_s)
        if not self.conns and not (self.agent._output and self.agent._output.task):
            await self.registry.release(self.user_id, self)

    # ================================================================ sending
    def broadcast(self, msg: dict) -> None:
        for c in list(self.conns):
            try:
                c.send_json(msg)
            except Exception:  # a closing socket: its handler detaches it
                log.debug("send failed", exc_info=True)

    def broadcast_setup(self, msg: dict) -> None:
        for conn in list(self.conns):
            if conn.screen == "setup":
                conn.send_json(msg)

    def audio_conn(self) -> Optional[Conn]:
        c = self.audio_from
        if c is None or not c.open or c.muted or c not in self.conns:
            return None
        return c

    def next_seq(self) -> int:
        self._seq += 1
        return self._seq

    def send_reading(self, pending: Optional[dict]) -> None:
        self.broadcast({"type": "reading", "pending": pending})

    def voice_error(self, message: str) -> None:
        self.broadcast({"type": "voice_state", "listening": any(c.stt_task for c in self.conns),
                        "provider": self.ps.info["stt"].name, "error": message})

    def on_text(self, who: str, text: str) -> None:
        for listener in list(self._listeners):
            listener(who, text)
        if text.strip():
            turn = self.agent._turn_counter if hasattr(self, "agent") else 0
            self.broadcast({"type": "transcript", "role": who, "text": text, "turn": turn + (who == "user")})

    @property
    def builder_focused(self) -> bool:
        c = self._builder_conn
        return c is not None and c.screen == "builder" and self.session.draft is not None

    def snapshot(self) -> dict:
        return {"type": "snapshot", "server_now": _ms(time.time()), "cook": self.cook_api(),
                "draft": self.draft_api(), "timers": self.timers_api()}

    def timers_api(self) -> list[dict]:
        return self.timers.visible()

    def _timers_changed(self) -> None:
        self.broadcast({"type": "timers", "server_now": _ms(time.time()), "timers": self.timers_api()})

    def _timer_fired(self, row: dict) -> bool:
        if not self.conns:
            return False  # nobody to hear or see it: shown as missed next time
        self.broadcast({"type": "timer_fired", "server_now": _ms(time.time()), "timer": row})
        self.agent._on_timer_fired(row["name"])
        return True

    # ================================================================ cooks
    def _load_active(self) -> None:
        row = self.db.one("SELECT c.* FROM active_cook a JOIN cooks c ON c.id = a.cook_id "
                          "WHERE a.owner_id = ? AND c.owner_id = ? AND c.status = 'active'", (self.user_id, self.user_id))
        if row is None:
            return
        self._use_cook_row(row)

    def _use_cook_row(self, row) -> None:
        data = jloads(row["state"], {})
        self._set_session(self._restore_session(data, keep_draft=getattr(self, "session", None)))
        self.cook_id, self.cook_rev = int(row["id"]), int(row["rev"])
        self.cook_meta = data.get("_web", {})
        self._saved_state = row["state"]
        self.timers.cook_id = self.cook_id

    def _restore_session(self, data: dict, keep_draft: Optional[WebCookingSession]) -> WebCookingSession:
        s = WebCookingSession.from_state(data)
        if keep_draft is not None:
            s.draft = keep_draft.draft
        return s

    def _set_session(self, new: WebCookingSession) -> None:
        """Switch to another cook's state. The session object itself stays the
        same, updated in place: the agent's tools (the CLI's too) hold on to it."""
        if not hasattr(self, "agent"):
            self.session = new
            return
        for f in dataclasses.fields(WebCookingSession):
            setattr(self.session, f.name, getattr(new, f.name))
        self.agent.pending = None
        self.send_reading(None)

    def _source(self) -> dict:
        row = self.db.one("SELECT source_kind, recipe_id, version, snapshot_id, community_revision_id FROM cooks WHERE id = ?",
                          (self.cook_id,))
        return self._source_from(row)

    def _source_from(self, row) -> dict:
        if row is None:
            return {"kind": "generated", "label": ""}
        if row["source_kind"] == "recipe":
            return {"kind": "recipe", "recipe_id": row["recipe_id"], "version": row["version"],
                    "label": "From your recipe book"}
        if row["source_kind"] == "community":
            from ..community import community_revision, source_reference

            revision = community_revision(self.db, row["community_revision_id"])
            ref = source_reference(revision) if revision else {}
            return {"kind": "community", "label": "From Community Recipes", **ref}
        return {"kind": "generated", "snapshot_id": row["snapshot_id"], "label": "Written by the assistant"}

    def cook_api(self, cook_id: Optional[int] = None) -> Optional[dict]:
        if cook_id is not None and cook_id != self.cook_id:
            return self._stored_cook_api(cook_id)
        s = self.session
        if self.cook_id is None or s.recipe is None:
            return None
        row = self.db.one("SELECT status, updated_at FROM cooks WHERE id = ?", (self.cook_id,))
        return self._cook_dict(self.cook_id, self.cook_rev, row["status"] if row else "active",
                               row["updated_at"] if row else time.time(), s, self.cook_meta, self._source())

    def _stored_cook_api(self, cook_id: int) -> Optional[dict]:
        row = self.db.one("SELECT * FROM cooks WHERE id = ? AND owner_id = ?", (cook_id, self.user_id))
        if row is None:
            return None
        data = jloads(row["state"], {})
        s = WebCookingSession.from_state(data)
        if s.recipe is None:
            return None
        src = self._source_from(row)
        return self._cook_dict(cook_id, row["rev"], row["status"], row["updated_at"], s, data.get("_web", {}), src)

    def _cook_dict(self, cook_id: int, rev: int, status: str, updated_at: float, s: WebCookingSession,
                   meta: dict, source: dict) -> dict:
        r = s.recipe
        jobs = s.prep_steps()
        profile = agent_profile(self.db, self.user_id)
        names = [i.name for i in r.ingredients]
        changes = [{"kind": c["kind"], "summary": c["summary"], "steps": c.get("steps", [])} for c in s.changes]
        return {
            "id": cook_id, "rev": rev, "status": status, "stage": s.stage, "title": r.title, "source": source,
            "servings": s.target_servings or r.servings, "original_servings": r.servings,
            "ingredient_lines": s.ingredient_lines(), "ingredients": [i.model_dump() for i in r.ingredients],
            "ingredients_checked": sorted(s.ingredients_checked),
            "prep": [{"text": s.prep_text(i), "timer_minutes": j.timer_minutes, "done": i in s.prep_done}
                     for i, j in enumerate(jobs)],
            "prep_derived": s.prep_derived and bool(jobs),
            "prep_index": s.prep_index if s.prep_active else -1,
            "step_index": s.step_index,
            "steps": [{"number": i + 1, "text": s.step_text(i), "timer_minutes": st.timer_minutes,
                       "changed": s.step_changed(i)} for i, st in enumerate(r.steps)],
            "changes": changes,
            "modified": any(c["kind"] != "servings" for c in s.changes),
            "warnings": diet_warnings(profile, names, getattr(self.agent.tools, "_request", "") or ""),
            "awaiting": s.awaiting.value if s.awaiting else None,
            "question": s.question if s.awaiting else None,
            "saved_recipe": meta.get("saved_recipe"),
            "updated_at": updated_at,
        }

    def _state_json(self) -> str:
        data = self.session.to_state()
        data["_web"] = self.cook_meta
        return jdumps(data)

    def changed(self, edited: bool = False, force: bool = False) -> None:
        """Save the cook if anything changed, and show it on every device."""
        if self.cook_id is None or self.session.recipe is None:
            return
        if edited:
            self.cook_meta.pop("saved_recipe", None)
        state = self._state_json()
        if state == self._saved_state and not force:
            return
        if state != self._saved_state:
            self.cook_rev += 1
            status = "finished" if self.session.stage == "done" else "active"
            self.db.run("UPDATE cooks SET state = ?, rev = ?, title = ?, status = ?, updated_at = ? "
                        "WHERE id = ? AND owner_id = ?",
                        (state, self.cook_rev, self.session.recipe.title, status, time.time(),
                         self.cook_id, self.user_id))
            self._saved_state = state
        self.broadcast({"type": "cook", "cook": self.cook_api()})

    def _new_cook(self, source_kind: str, recipe_id: Optional[int], version: Optional[int],
                  snapshot_id: Optional[int], community_revision_id: Optional[int] = None) -> int:
        now = time.time()
        self.cook_meta = {}
        state = self._state_json()
        with self.db.tx() as c:
            cur = c.execute("INSERT INTO cooks (owner_id, source_kind, recipe_id, version, snapshot_id, community_revision_id, "
                            "title, state, rev, status, created_at, updated_at) "
                            "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 'active', ?, ?) RETURNING id",
                            (self.user_id, source_kind, recipe_id, version, snapshot_id, community_revision_id,
                             self.session.recipe.title, state, now, now))
            cook_id = cur.fetchone()["id"]
            c.execute("INSERT INTO active_cook (owner_id, cook_id) VALUES (?, ?) "
                      "ON CONFLICT(owner_id) DO UPDATE SET cook_id = excluded.cook_id", (self.user_id, cook_id))
        self.cook_id, self.cook_rev, self._saved_state = cook_id, 1, state
        self.timers.cook_id = cook_id
        return cook_id

    def on_recipe_loaded(self, recipe: Recipe, saved, request: str) -> None:
        """A recipe was opened (asked for by voice, or from the book or pantry):
        it becomes a new cook with its own working copy."""
        if saved is not None:
            self._new_cook("recipe", saved.id, getattr(saved, "version", None), None)
        else:
            snap = save_snapshot(self.db, self.user_id, recipe, request)
            self._new_cook("generated", None, None, snap)
        self.agent.pending = None
        self.send_reading(None)
        self.broadcast({"type": "cook", "cook": self.cook_api()})
        request = self._recipe_request.get()
        if request is not None:
            device, screen = request
            if device.screen == screen:
                device.send_json({"type": "open_cook", "cook_id": self.cook_id})

    async def open_recipe(self, recipe_id: int) -> dict:
        stored = require_recipe(self.db, self.user_id, recipe_id)
        await self.agent._cancel_output()
        draft = self.session.draft
        fresh = WebCookingSession()
        fresh.draft = draft
        self._set_session(fresh)
        tools = self.agent.tools
        from cooking_agent.recipe_store import SavedRecipe
        saved = SavedRecipe(stored.id, stored.recipe, stored.source_kind, stored.created_at)
        saved.version = stored.version  # type: ignore[attr-defined]
        tools._last_saved = saved
        tools._loaded(stored.recipe, "recipe book", None, stored.recipe.title)
        usual = load_profile(self.db, self.user_id).usual_servings
        if usual and usual != stored.recipe.servings:
            self.session.scale_servings(usual)
            self.changed()
        return self.cook_api()

    async def generate(self, dish: str, servings: Optional[int], constraints: Optional[str],
                       pantry: list[str]) -> dict:
        """Write a new recipe (from the pantry page, or "make something new")."""
        await self.agent._cancel_output()
        tools = self.agent.tools
        tools.force_generate, tools.pantry = True, [p for p in pantry if p.strip()]
        before = self.cook_id
        try:
            args: dict[str, Any] = {"dish": dish}
            if servings:
                args["servings"] = servings
            if constraints:
                args["constraints"] = constraints
            result = await tools.dispatch(ToolCall("get_recipe", args))
        finally:
            tools.force_generate, tools.pantry = False, []
        if "error" in result.result:
            raise KitchenError(422, str(result.result["error"]))
        if self.cook_id == before or self.cook_id is None:
            raise KitchenError(422, result.result.get("question") or "The assistant couldn't write that recipe.")
        return self.cook_api()

    async def open_community(self, recipe: Recipe, revision_id: int) -> dict:
        await self.agent._cancel_output()
        fresh = WebCookingSession()
        fresh.draft = self.session.draft
        self._set_session(fresh)
        ToolBox._loaded(self.agent.tools, recipe, "community", None, recipe.title)
        usual = load_profile(self.db, self.user_id).usual_servings
        if usual and usual != recipe.servings:
            self.session.scale_servings(usual)
        self._new_cook("community", None, None, None, community_revision_id=revision_id)
        self.agent.pending = None
        self.send_reading(None)
        result = self.cook_api()
        self.broadcast({"type": "cook", "cook": result})
        return result

    async def open_cook(self, cook_id: int) -> dict:
        row = self.db.one("SELECT * FROM cooks WHERE id = ? AND owner_id = ?", (cook_id, self.user_id))
        if row is None:
            raise KitchenError(404, "That cook isn't yours or doesn't exist.")
        # Older versions could mark a cook finished without advancing its stage.
        if row["status"] == "finished" and jloads(row["state"], {}).get("phase") != "done":
            self.db.run("UPDATE cooks SET status = 'active' WHERE id = ?", (cook_id,))
            row = self.db.one("SELECT * FROM cooks WHERE id = ?", (cook_id,))
        if cook_id != self.cook_id:
            await self.agent._cancel_output()
            self._use_cook_row(row)
        self.db.run("INSERT INTO active_cook (owner_id, cook_id) VALUES (?, ?) "
                    "ON CONFLICT(owner_id) DO UPDATE SET cook_id = excluded.cook_id", (self.user_id, cook_id))
        self.changed(force=True)
        return self.cook_api()

    def _require_current(self, cook_id: int) -> None:
        row = self.db.one("SELECT id FROM cooks WHERE id = ? AND owner_id = ?", (cook_id, self.user_id))
        if row is None:
            raise KitchenError(404, "That cook isn't yours or doesn't exist.")
        if cook_id != self.cook_id:
            raise KitchenError(409, "That isn't the cook that's open. Open it first.")

    def save_variant(self, title: Optional[str] = None) -> dict:
        """"Save as my recipe": the working copy becomes a new recipe of the
        cook's own, pointing at where it came from. The original is untouched.
        Saving the same edits again returns the same recipe."""
        s = self.session
        if self.cook_id is None or s.recipe is None:
            raise KitchenError(409, "There's no recipe open to save.")
        src = self._source()
        original = s.recipe.title
        new_title = (title or "").strip() or f"{original} (my version)"
        ref = {"type": src["kind"], "title": original, "cook_id": self.cook_id}
        for k in ("recipe_id", "version", "snapshot_id", "post_id", "revision", "author"):
            if src.get(k) is not None:
                ref[k] = src[k]
        if src["kind"] == "community":
            ref["title"] = src.get("title", original)
        elif src["kind"] == "recipe":
            stored = get_recipe(self.db, self.user_id, src["recipe_id"])
            if stored and (stored.source_ref or {}).get("type") == "community":
                ref.update(stored.source_ref)
        rid, created = create_recipe(self.db, self.user_id, s.saved_copy(new_title), "variant", source_ref=ref,
                                     save_key=f"cook:{self.cook_id}:edit:{s.edit_rev}")
        row = self.db.one("SELECT title FROM recipes WHERE id = ?", (rid,))
        out = {"recipe_id": rid, "title": row["title"] if row else new_title, "created": created}
        self.cook_meta["saved_recipe"] = {"recipe_id": rid, "title": out["title"]}
        self.changed()
        return out

    async def discard_changes(self, cook_id: int) -> dict:
        """Back to the source recipe; the step, servings, stage and timers stay."""
        self._require_current(cook_id)
        row = self.db.one("SELECT * FROM cooks WHERE id = ?", (cook_id,))
        if row["source_kind"] == "recipe":
            source = get_version(self.db, self.user_id, row["recipe_id"], row["version"])
        elif row["source_kind"] == "community":
            from ..community import community_revision

            revision = community_revision(self.db, row["community_revision_id"])
            source = Recipe.model_validate_json(revision["data"]) if revision else None
        else:
            source = get_snapshot(self.db, self.user_id, row["snapshot_id"])
        if source is None:
            raise KitchenError(409, "The original recipe isn't there any more, so there's nothing to go back to.")
        s = self.session
        state = s.to_state()
        state.update(recipe=source.model_dump(), substitutions=[], removed=[], changes=[], step_edits=[],
                     ingredients_checked=[], edit_rev=s.edit_rev + 1, timer_offer=None, awaiting=None, question=None)
        steps = len(source.steps)
        if state["step_index"] >= steps:
            state["step_index"] = steps - 1
        new = WebCookingSession.from_state(state)
        new.draft = s.draft
        if new.prep_active and new.prep_index > len(new.prep_steps()):
            new.prep_index = len(new.prep_steps())
        self._set_session(new)
        self.changed(edited=True, force=True)
        return self.cook_api()

    async def finish(self, cook_id: int) -> dict:
        cook = self.cook_api(cook_id)
        if cook is None:
            raise KitchenError(404, "That cook isn't yours or doesn't exist.")
        if cook["stage"] == "done":
            return cook
        if cook["stage"] != "cooking" or cook["step_index"] != len(cook["steps"]) - 1:
            raise KitchenError(409, "Finish the last cooking step first.")
        if cook_id != self.cook_id:
            await self.open_cook(cook_id)
        self.session.next_step()
        self.changed()
        return self.cook_api()

    # ================================================================ drafts
    def _draft_row(self, draft_id: int):
        return self.db.one("SELECT * FROM drafts WHERE id = ? AND owner_id = ?", (draft_id, self.user_id))

    def load_draft(self, draft_id: int) -> WebDraft:
        cur = self.session.draft
        if isinstance(cur, WebDraft) and cur.id == draft_id:
            return cur
        row = self._draft_row(draft_id)
        if row is None:
            raise KitchenError(404, "That draft isn't yours or doesn't exist.")
        return WebDraft.from_data(row["id"], row["rev"], jloads(row["data"], {}))

    def draft_api(self, d: Optional[WebDraft] = None) -> Optional[dict]:
        d = d if d is not None else self.session.draft
        if not isinstance(d, WebDraft):
            return None
        row = self.db.one("SELECT updated_at FROM drafts WHERE id = ?", (d.id,))
        return d.api(row["updated_at"] if row else time.time())

    def focus_draft(self, draft_id: Optional[int]) -> None:
        if draft_id is None:
            return
        row = self._draft_row(draft_id)
        if row is None or row["status"] != "open":
            return
        cur = self.session.draft
        if isinstance(cur, WebDraft) and cur.id == draft_id:
            return
        self.session.draft = WebDraft.from_data(row["id"], row["rev"], jloads(row["data"], {}))
        self.broadcast({"type": "draft", "draft": self.draft_api()})

    def new_draft(self, title: str = "", servings: Optional[int] = None) -> WebDraft:
        now = time.time()
        d = WebDraft(title=title.strip() or "New recipe", servings=servings)
        row = self.db.one("INSERT INTO drafts (owner_id, data, rev, status, created_at, updated_at) "
                          "VALUES (?, ?, 1, 'open', ?, ?) RETURNING id", (self.user_id, jdumps(d.to_data()), now, now))
        d.id, d.rev = row["id"], 1
        self.session.draft = d
        self.broadcast({"type": "draft", "draft": self.draft_api()})
        return d

    def draft_changed(self, d: Optional[WebDraft] = None) -> None:
        d = d if d is not None else self.session.draft
        if not isinstance(d, WebDraft) or not d.id:
            return
        d.rev += 1
        self.db.run("UPDATE drafts SET data = ?, rev = ?, updated_at = ? WHERE id = ? AND owner_id = ?",
                    (jdumps(d.to_data()), d.rev, time.time(), d.id, self.user_id))
        if d is self.session.draft:
            self.broadcast({"type": "draft", "draft": self.draft_api()})

    def put_draft(self, draft_id: int, title: str, servings: Optional[int], ingredients, prep, steps,
                  rev: int) -> dict:
        d = self.load_draft(draft_id)
        row = self._draft_row(draft_id)
        if row["status"] != "open":
            raise KitchenError(409, "That draft was already saved or discarded.")
        if rev != d.rev:
            raise KitchenError(409, "The draft changed on another device. Reload it and try again.")
        d.title, d.servings = title.strip() or d.title, servings
        d.ingredients, d.prep, d.steps = ingredients, prep, steps
        d.last_touched, d.pending_save = None, False
        self.draft_changed(d)
        return self.draft_api(d)

    def save_draft(self, draft_id: int, confirm: bool) -> dict:
        """Save the draft as a recipe (explicit confirm). Repeats return the same recipe."""
        if not confirm:
            raise KitchenError(422, "Saving needs an explicit confirm.")
        row = self._draft_row(draft_id)
        if row is None:
            raise KitchenError(404, "That draft isn't yours or doesn't exist.")
        if row["status"] == "saved" and row["saved_recipe"]:
            rec = self.db.one("SELECT title FROM recipes WHERE id = ? AND owner_id = ?", (row["saved_recipe"], self.user_id))
            return {"id": int(row["saved_recipe"]), "title": rec["title"] if rec else ""}
        if row["status"] != "open":
            raise KitchenError(409, "That draft was discarded.")
        d = self.load_draft(draft_id)
        try:
            recipe = d.to_recipe()
        except Exception as e:
            raise KitchenError(422, str(e))
        kind = "dictated" if d.last_reply else "typed"
        rid, _ = create_recipe(self.db, self.user_id, recipe, kind, source_ref={"type": "draft", "draft_id": draft_id},
                               save_key=f"draft:{draft_id}")
        self.db.run("UPDATE drafts SET status = 'saved', saved_recipe = ?, updated_at = ? WHERE id = ?",
                    (rid, time.time(), draft_id))
        if isinstance(self.session.draft, WebDraft) and self.session.draft.id == draft_id:
            self.session.draft = None
            if self.session.awaiting is not None and self.session.awaiting.name == "DRAFT_SAVE":
                self.session.awaiting = None
            self.broadcast({"type": "draft", "draft": None})
        return {"id": rid, "title": recipe.title}

    def discard_draft(self, draft_id: Optional[int] = None) -> None:
        d = self.session.draft
        target = draft_id if draft_id is not None else (d.id if isinstance(d, WebDraft) else None)
        if target is None:
            self.session.draft = None
            return
        row = self._draft_row(target)
        if row is None:
            raise KitchenError(404, "That draft isn't yours or doesn't exist.")
        self.db.run("UPDATE drafts SET status = 'discarded', updated_at = ? WHERE id = ? AND status = 'open'",
                    (time.time(), target))
        if isinstance(d, WebDraft) and d.id == target:
            self.session.draft = None
            self.broadcast({"type": "draft", "draft": None})

    async def draft_command(self, draft_id: int, text: str) -> dict:
        """A typed builder command ("add two cloves of garlic"): the same turn as
        saying it on the builder screen."""
        row = self._draft_row(draft_id)
        if row is None:
            raise KitchenError(404, "That draft isn't yours or doesn't exist.")
        if row["status"] != "open":
            raise KitchenError(409, "That draft was already saved or discarded.")
        self.focus_draft(draft_id)
        replies: list[str] = []
        listener = self._collect(replies)
        prev = self._builder_conn
        self._builder_conn = _BuilderProbe()
        try:
            task = self.agent.on_final(text)
            if task is not None:
                with contextlib.suppress(asyncio.CancelledError):
                    await task
        finally:
            self._builder_conn = prev
            self._listeners.remove(listener)
        d = self.session.draft if isinstance(self.session.draft, WebDraft) and self.session.draft.id == draft_id \
            else self.load_draft(draft_id)
        reply = " ".join(replies).strip()
        if reply and isinstance(d, WebDraft):
            d.last_reply = reply
            self.db.run("UPDATE drafts SET data = ? WHERE id = ?", (jdumps(d.to_data()), d.id))
        return {"draft": self.draft_api(d) if isinstance(d, WebDraft) else None, "reply": reply}

    def _collect(self, out: list[str]):
        def listener(who: str, text: str) -> None:
            if who == "assistant":
                out.append(text)

        self._listeners.append(listener)
        return listener

    # ================================================================ timers
    def timer_action(self, name: str, args: dict) -> dict:
        t = self.timers
        if name == "timer_start":
            seconds = float(args.get("seconds") or 0)
            label = str(args.get("name") or "").strip() or "timer"
            if not 1 <= seconds <= 24 * 3600:
                raise KitchenError(422, "A timer runs from 1 second to 24 hours.")
            row = t.start(label, seconds, self.cook_id)
            row.pop("_replaced", None)
            return row
        tid = int(args.get("id") or args.get("timer_id") or 0)
        if name == "timer_pause":
            return t.pause(tid)
        if name == "timer_resume":
            return t.resume(tid)
        if name == "timer_cancel":
            return t.cancel_id(tid)
        if name == "timer_extend":
            seconds = float(args.get("seconds") or 60)
            if not 1 <= seconds <= 24 * 3600:
                raise KitchenError(422, "Add between 1 second and 24 hours.")
            return t.extend(tid, seconds)
        raise KitchenError(422, f"Unknown timer action {name}.")

    # ================================================================ actions (idempotent by id)
    def _logged(self, action_id: str) -> Optional[dict]:
        row = self.db.one("SELECT result FROM action_log WHERE owner_id = ? AND action_id = ?",
                          (self.user_id, action_id))
        return jloads(row["result"]) if row else None

    def _log(self, action_id: str, result: dict) -> None:
        now = time.time()
        self.db.run("INSERT INTO action_log (owner_id, action_id, result, created_at) VALUES (?, ?, ?, ?) "
                    "ON CONFLICT (owner_id, action_id) DO NOTHING",
                    (self.user_id, action_id, jdumps(result), now))
        self.db.run("DELETE FROM action_log WHERE owner_id = ? AND created_at < ?",
                    (self.user_id, now - ACTION_LOG_DAYS * 86400))

    async def run_action(self, conn: Optional[Conn], name: str, args: dict, action_id: str,
                         expected_rev: Optional[int] = None) -> dict:
        """A tap (or a REST timer call). Returns {ok, error?, result?}; a repeated
        action_id returns the first result without running it again."""
        if action_id:
            done = self._logged(action_id)
            if done is not None:
                return done
        out = await self._run_action(conn, name, args or {}, expected_rev)
        if action_id:
            self._log(action_id, out)
        return out

    async def _run_action(self, conn: Optional[Conn], name: str, args: dict, expected_rev: Optional[int]) -> dict:
        try:
            if name in ("profile_setup_start", "profile_setup_cancel"):
                if conn is None or conn.screen != "setup":
                    return {"ok": False, "error": "Open the profile setup first."}
                if name == "profile_setup_cancel":
                    self.profile_setup.cancel()
                    self.agent.client_interrupt(None)
                    self.broadcast_setup({"type": "setup", "setup": None})
                else:
                    consent = args.get("voice_consent") is True
                    draft = self.profile_setup.start(consent)
                    self.broadcast_setup({"type": "setup", "setup": draft.event()})
                    if consent:
                        self.audio_from = conn
                        self.agent.speak_setup(draft.prompt())
                return {"ok": True}
            if name in TIMER_ACTIONS:
                return {"ok": True, "result": self.timer_action(name, args)}
            if name not in SILENT_ACTIONS and name not in SPOKEN_ACTIONS:
                return {"ok": False, "error": f"Unknown action {name}."}
            if self.session.recipe is None:
                return {"ok": False, "error": "There's no recipe open."}
            if name in NAV_ACTIONS and expected_rev is not None and expected_rev != self.cook_rev:
                self.broadcast({"type": "cook", "cook": self.cook_api()})
                return {"ok": False, "error": "The recipe had already moved on; this is where it is now."}
            if name in SILENT_ACTIONS:
                res = await self.agent.tools.dispatch(ToolCall(name, args))
                if "error" in res.result:
                    return {"ok": False, "error": str(res.result["error"])}
                return {"ok": True}
            if conn is not None:
                self.audio_from = conn
            loop = asyncio.get_running_loop()
            fut = loop.create_future()
            self.agent.action_done = fut
            task = self.agent.on_action(name, args)
            if task is None:
                return {"ok": False, "error": "The kitchen isn't listening right now."}
            try:
                error = await asyncio.wait_for(asyncio.shield(fut), timeout=30)
            except asyncio.TimeoutError:
                return {"ok": False, "error": "That took too long. Try again."}
            return {"ok": True} if not error else {"ok": False, "error": error}
        except KitchenError as e:
            return {"ok": False, "error": e.detail}
        except Exception as e:
            from cooking_agent.timers import TimerError
            if isinstance(e, TimerError):
                return {"ok": False, "error": str(e)}
            log.exception("action %s failed", name)
            return {"ok": False, "error": "Something went wrong on the server."}

    # ================================================================ text and voice
    def say(self, conn: Optional[Conn], text: str) -> bool:
        text = text.strip()[:2000]
        if not text:
            return False
        if conn is not None:
            conn.chef_armed_until = 0.0
            if conn.screen == "setup":
                if self.profile_setup.get() is None:
                    conn.send_json({"type": "error", "message": "Start the profile guide before answering."})
                    return True
                task = asyncio.create_task(self._setup_answer(conn, text), name=f"profile-answer-{self.user_id}")
                self._tasks.append(task)
                task.add_done_callback(self._tasks.remove)
                return True
            self.audio_from = conn
            if conn.screen == "builder":
                self._builder_conn = conn
        request = self._recipe_request.set((conn, conn.screen) if conn is not None else None)
        try:
            self.agent.on_final(text)
        finally:
            self._recipe_request.reset(request)
        return True

    async def _setup_answer(self, conn: Conn, text: str) -> None:
        def active() -> bool:
            return conn.open and conn.screen == "setup" and not self.closed

        try:
            event = await self.profile_setup.answer(text, active)
            if event is None:
                return
            self.broadcast_setup({"type": "setup", "setup": event})
            if event["done"]:
                self.profile_changed()
                # The browser closes the guide after save, so show the saved notice there.
            elif event["pending_profile"]["voice_consent"]:
                self.audio_from = conn
                self.agent.speak_setup(event["reply"])
        except Exception:
            log.exception("profile setup answer failed")
            conn.send_json({"type": "error", "message": "The profile setup couldn't process that answer. Try again."})

    def focus(self, conn: Conn, screen: str, cook_id: Optional[int], draft_id: Optional[int]) -> None:
        was_setup = conn.screen == "setup"
        conn.screen = screen if screen in ("home", "cook", "builder", "other", "setup") else "other"
        conn.cook_id, conn.draft_id = cook_id, draft_id
        if was_setup and conn.screen != "setup" and (
                not conn.chef_mode or not load_profile(self.db, self.user_id).voice_consent):
            self._stop_voice(conn)
        if conn.screen == "setup":
            draft = self.profile_setup.get()
            conn.send_json({"type": "setup", "setup": draft.event() if draft is not None else None})
        if conn.screen == "builder":
            self._builder_conn = conn
            self.focus_draft(draft_id)
        elif self._builder_conn is conn:
            self._builder_conn = None

    def start_voice(self, conn: Conn) -> None:
        if conn.stt_task and not conn.stt_task.done():
            return
        if conn.screen == "setup":
            draft = self.profile_setup.get()
            allowed = draft.profile.voice_consent if draft is not None else load_profile(self.db, self.user_id).voice_consent
        else:
            allowed = load_profile(self.db, self.user_id).voice_consent
        if not allowed:
            self._voice_disabled(conn)
            return
        try:
            stt = new_stt(self.ps, self.user_id)
        except Exception as e:
            self.voice_error(f"Speech recognition isn't available: {e}")
            return
        if stt is None:
            self.voice_error("Speech recognition isn't set up on this server.")
            return
        conn.frames = asyncio.Queue(maxsize=500)
        conn.stt_task = asyncio.get_running_loop().create_task(self._listen(conn, stt), name=f"stt-{self.user_id}")
        self.broadcast({"type": "voice_state", "listening": True, "provider": self.ps.info["stt"].name})
        if conn.screen == "setup" and draft is not None and self.agent._output is None:
            conn.chef_ready(follow_up=True)

    def feed(self, conn: Conn, frame: bytes) -> None:
        q = conn.frames
        if q is None:
            return
        try:
            q.put_nowait(frame)
        except asyncio.QueueFull:
            pass  # recognition fell behind: drop rather than build up latency

    def _stop_voice(self, conn: Conn) -> None:
        conn.chef_armed_until = 0.0
        if conn.frames is not None:
            with contextlib.suppress(asyncio.QueueFull):
                conn.frames.put_nowait(None)
        conn.frames = None
        task, conn.stt_task = conn.stt_task, None
        if task and not task.done():
            asyncio.get_running_loop().call_later(2.0, task.cancel)  # let a last final arrive

    def stop_voice(self, conn: Conn) -> None:
        self._stop_voice(conn)
        self.broadcast({"type": "voice_state", "listening": any(c.stt_task for c in self.conns),
                        "provider": self.ps.info["stt"].name})

    async def _listen(self, conn: Conn, stt) -> None:
        q = conn.frames
        setup = conn.screen == "setup"

        def partial(text: str) -> None:
            send = conn.send_json if setup else self.broadcast
            send({"type": "partial", "text": text})

        async def frames():
            while True:
                f = await q.get()
                if f is None:
                    return
                yield f

        try:
            async for ev in stt.stream(frames()):
                if not conn.open:
                    break
                if conn.chef_mode:
                    if conn.stt_task is not asyncio.current_task():
                        break
                    text = ev.text.strip() if ev.text else ""
                    wake = CHEF_WAKE.match(text)
                    if ev.kind == "partial" and (wake or time.monotonic() < conn.chef_armed_until):
                        conn.send_json({"type": "partial", "text": text})
                    if ev.kind != "final" or not text or text == UNHEARD:
                        continue
                    conn.send_json({"type": "partial", "text": ""})
                    if wake:
                        text = text[wake.end():].strip()
                        if not text:
                            conn.chef_ready()
                            continue
                    elif time.monotonic() >= conn.chef_armed_until:
                        continue
                    conn.chef_armed_until = 0.0
                    command = canonical_command(text)
                    msg = {"type": "chef_command", "text": text}
                    if command != text:
                        msg["command"] = command
                    conn.send_json(msg)
                    continue
                if setup != (conn.screen == "setup"):
                    break
                if ev.kind == "partial" and ev.text:
                    partial(ev.text)
                elif ev.kind == "final":
                    partial("")
                    if ev.text == UNHEARD or not ev.text.strip():
                        self.voice_error("I heard something but couldn't make it out.")
                        continue
                    if not setup or self.profile_setup.get() is not None:
                        self.say(conn, ev.text)
        except asyncio.CancelledError:
            pass
        except Exception as e:
            log.warning("speech recognition failed: %s: %s", type(e).__name__, e)
            self.voice_error(f"Speech recognition stopped ({type(e).__name__}). Turn the mic on to try again.")
        finally:
            if conn.stt_task is asyncio.current_task():
                conn.stt_task, conn.frames = None, None
                conn.chef_armed_until = 0.0
            with contextlib.suppress(Exception):
                self.broadcast({"type": "voice_state", "listening": any(c.stt_task for c in self.conns),
                                "provider": self.ps.info["stt"].name})

    def profile_changed(self) -> None:
        active = [conn for conn in self.conns if conn.screen != "setup" and conn.stt_task is not None]
        if active and not load_profile(self.db, self.user_id).voice_consent:
            for conn in active:
                conn.stt_task.cancel()
                self._stop_voice(conn)
                self._voice_disabled(conn)
        self.changed(force=True)

    def _voice_disabled(self, conn: Conn) -> None:
        page = "profile setup" if conn.screen == "setup" else "Profile"
        conn.send_json({"type": "voice_state", "listening": False, "provider": self.ps.info["stt"].name,
                        "error": f"Enable voice in {page} before turning on the microphone."})


class _BuilderProbe:
    """Stands in for a builder-screen device while a typed draft command runs."""
    screen = "builder"


class KitchenRegistry:
    def __init__(self, db: Database, providers: ProviderSet, idle_s: float = 600.0):
        self.db = db
        self.providers = providers
        self.idle_s = idle_s
        self._kitchens: dict[int, Kitchen] = {}
        self.loop: Optional[asyncio.AbstractEventLoop] = None

    def get(self, user_id: int) -> Kitchen:
        self.loop = asyncio.get_running_loop()
        k = self._kitchens.get(user_id)
        if k is None or k.closed:
            k = Kitchen(self, user_id)
            self._kitchens[user_id] = k
            k.start()
        k.touch()
        return k

    def peek(self, user_id: int) -> Optional[Kitchen]:
        return self._kitchens.get(user_id)

    async def release(self, user_id: int, k: Kitchen) -> None:
        if self._kitchens.get(user_id) is k:
            del self._kitchens[user_id]
        await k.close()

    def profile_changed(self, user_id: int) -> None:
        """Safe from a sync route's worker thread: the kitchen is updated on its loop."""
        k = self._kitchens.get(user_id)
        if k is None:
            return
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        if running is self.loop or self.loop is None:
            k.profile_changed()
        else:
            self.loop.call_soon_threadsafe(k.profile_changed)

    async def close(self) -> None:
        for uid, k in list(self._kitchens.items()):
            await self.release(uid, k)
