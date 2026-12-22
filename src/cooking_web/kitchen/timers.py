"""Timers with persisted wall-clock deadlines.

Same interface as the CLI's ``TimerManager`` (``set``, ``cancel``, ``list``,
``active_names`` ...), so the CLI's tools and instant commands drive it
unchanged, plus pause / resume / extend / acknowledge for the web app.

The database is the source of truth: a refresh, reconnect or server restart
reloads the deadlines. Expiry is a single atomic transition
(``running -> fired`` only if still running), so a timer can only be announced
once however many wake-ups, reconnects or devices are involved.
"""

from __future__ import annotations

import asyncio
import logging
import time
from typing import Callable, Optional

from cooking_agent.timers import TimerError, normalize_name

from ..db import Database

log = logging.getLogger(__name__)

# on_fire(timer_row_dict) -> True if some device was connected to hear/see it
FireCallback = Callable[[dict], bool]


class PersistentTimers:
    def __init__(self, db: Database, owner_id: int, on_fire: FireCallback,
                 on_change: Callable[[], None] = lambda: None, clock: Callable[[], float] = time.time):
        self.db = db
        self.owner_id = owner_id
        self._on_fire = on_fire
        self._on_change = on_change
        self._clock = clock
        self._tasks: dict[int, asyncio.Task] = {}
        self.cook_id: Optional[int] = None  # new timers belong to this cook

    # -- loading ------------------------------------------------------------
    def load(self) -> list[dict]:
        """Reconcile after (re)loading: timers whose deadline passed while this
        account's kitchen wasn't running fired while nobody was connected
        (missed). Schedules the rest. Returns the newly missed ones."""
        now = self._clock()
        missed = []
        for row in self._rows("state = 'running'"):
            if row["deadline"] <= now:
                cur = self.db.run("UPDATE timers SET state = 'fired', fired_at = deadline, missed = 1 "
                                  "WHERE id = ? AND owner_id = ? AND state = 'running'", (row["id"], self.owner_id))
                if cur.rowcount:
                    missed.append(self.api(self._row(row["id"])))
            else:
                self._schedule(row["id"], row["deadline"])
        return missed

    # -- CLI-compatible interface ---------------------------------------------
    def set(self, name: str, seconds: float) -> dict:
        row = self.start(name, seconds)
        return {"name": row["name"], "seconds": seconds, "replaced_existing": row.pop("_replaced"), "id": row["id"]}

    def cancel(self, name: str) -> dict:
        key = normalize_name(name)
        row = self.db.one("SELECT id FROM timers WHERE owner_id = ? AND name = ? AND state IN ('running', 'paused') "
                          "ORDER BY id DESC LIMIT 1", (self.owner_id, key))
        if row is None:
            active = self.active_names
            raise TimerError(f"There's no running timer called {key}."
                             + (f" Running timers: {', '.join(active)}." if active else " No timers are running."))
        self.cancel_id(row["id"])
        return {"cancelled": key}

    def cancel_all(self) -> list[str]:
        names = []
        for row in self._rows("state IN ('running', 'paused')"):
            self.cancel_id(row["id"])
            names.append(row["name"])
        return names

    def list(self) -> list[dict]:
        now = self._clock()
        out = []
        for row in self._rows("state IN ('running', 'paused')", order="COALESCE(deadline, 1e18)"):
            left = row["deadline"] - now if row["state"] == "running" else row["remaining_s"]
            item = {"name": row["name"], "remaining_seconds": max(0, round(left))}
            if row["state"] == "paused":
                item["paused"] = True
            out.append(item)
        return out

    def now(self) -> float:
        return self._clock()

    def deadlines(self) -> dict[str, float]:
        return {row["name"]: row["deadline"] for row in self._rows("state = 'running'")}

    def recently_finished(self) -> list[str]:
        rows = self.db.all("SELECT name FROM timers WHERE owner_id = ? AND state = 'fired' ORDER BY fired_at DESC "
                           "LIMIT 5", (self.owner_id,))
        return [r["name"] for r in reversed(rows)]

    @property
    def active_names(self) -> list[str]:
        return sorted({row["name"] for row in self._rows("state IN ('running', 'paused')")})

    async def aclose(self) -> None:
        """Stop the in-memory wake-ups only; the deadlines stay in the database."""
        tasks = list(self._tasks.values())
        for t in tasks:
            t.cancel()
        self._tasks.clear()
        await asyncio.gather(*tasks, return_exceptions=True)

    # -- web actions ---------------------------------------------------------------
    def named_action(self, action: str, name: Optional[str], seconds: Optional[float]) -> dict:
        states = {
            "pause": "state = 'running'",
            "resume": "state = 'paused'",
            "extend": "state IN ('running', 'paused')",
        }
        rows = self._rows(states[action])
        key = normalize_name(name) if name else None
        possible = [row for row in rows if key is None or row["name"] == key]
        if not possible:
            raise TimerError(f"There is no {key} timer to {action}." if key else f"There is no timer to {action}.")
        if len(possible) > 1:
            raise TimerError(f"Which timer do you want to {action}? " + ", ".join(row["name"] for row in possible) + ".")
        timer_id = possible[0]["id"]
        if action == "pause":
            return self.pause(timer_id)
        if action == "resume":
            return self.resume(timer_id)
        if seconds is None:
            raise TimerError("How much time do you want to add?")
        return self.extend(timer_id, seconds)

    def start(self, name: str, seconds: float, cook_id: Optional[int] = None) -> dict:
        key = normalize_name(name)
        if not key:
            raise TimerError("A timer needs a name, like 'rice' or 'pasta'.")
        if seconds <= 0:
            raise TimerError("Timer duration must be positive.")
        if seconds > 24 * 3600:
            raise TimerError("Timers longer than 24 hours aren't supported.")
        replaced = False
        for row in self._rows("state IN ('running', 'paused') AND name = ?", (key,)):
            self._stop(row["id"], "cancelled")  # reusing a name restarts it, as in the CLI
            replaced = True
        now = self._clock()
        row = self.db.one("INSERT INTO timers (owner_id, cook_id, name, duration_s, deadline, state, created_at) "
                          "VALUES (?, ?, ?, ?, ?, 'running', ?) RETURNING id",
                          (self.owner_id, cook_id if cook_id is not None else self.cook_id, key, seconds, now + seconds, now))
        tid = row["id"]
        self._schedule(tid, now + seconds)
        self._on_change()
        return self.api(self._row(tid)) | {"_replaced": replaced}

    def pause(self, timer_id: int) -> dict:
        row = self._require(timer_id)
        if row["state"] != "running":
            raise TimerError(f"The {row['name']} timer isn't running.")
        left = max(0.0, row["deadline"] - self._clock())
        self.db.run("UPDATE timers SET state = 'paused', remaining_s = ?, deadline = NULL WHERE id = ? AND owner_id = ? "
                    "AND state = 'running'", (left, timer_id, self.owner_id))
        self._unschedule(timer_id)
        self._on_change()
        return self.api(self._row(timer_id))

    def resume(self, timer_id: int) -> dict:
        row = self._require(timer_id)
        if row["state"] != "paused":
            raise TimerError(f"The {row['name']} timer isn't paused.")
        deadline = self._clock() + (row["remaining_s"] or 0)
        self.db.run("UPDATE timers SET state = 'running', deadline = ?, remaining_s = NULL WHERE id = ? AND owner_id = ?",
                    (deadline, timer_id, self.owner_id))
        self._schedule(timer_id, deadline)
        self._on_change()
        return self.api(self._row(timer_id))

    def extend(self, timer_id: int, seconds: float) -> dict:
        row = self._require(timer_id)
        if seconds <= 0 or seconds > 6 * 3600:
            raise TimerError("Add between a second and six hours.")
        if row["state"] == "running":
            deadline = row["deadline"] + seconds
            self.db.run("UPDATE timers SET deadline = ?, duration_s = duration_s + ? WHERE id = ? AND owner_id = ?",
                        (deadline, seconds, timer_id, self.owner_id))
            self._schedule(timer_id, deadline)
        elif row["state"] == "paused":
            self.db.run("UPDATE timers SET remaining_s = remaining_s + ?, duration_s = duration_s + ? WHERE id = ? "
                        "AND owner_id = ?", (seconds, seconds, timer_id, self.owner_id))
        elif row["state"] == "fired":  # "+1 min" on a finished timer runs it again for that long
            deadline = self._clock() + seconds
            self.db.run("UPDATE timers SET state = 'running', deadline = ?, duration_s = ?, fired_at = NULL, "
                        "missed = 0, acknowledged = 0 WHERE id = ? AND owner_id = ?",
                        (deadline, seconds, timer_id, self.owner_id))
            self._schedule(timer_id, deadline)
        else:
            raise TimerError(f"The {row['name']} timer was cancelled.")
        self._on_change()
        return self.api(self._row(timer_id))

    def cancel_id(self, timer_id: int) -> dict:
        row = self._require(timer_id)
        if row["state"] in ("running", "paused"):
            self._stop(timer_id, "cancelled")
        elif row["state"] == "fired":
            self.acknowledge([timer_id])
        self._on_change()
        return self.api(self._row(timer_id))

    def acknowledge(self, ids: list[int]) -> list[int]:
        done = []
        for tid in ids:
            cur = self.db.run("UPDATE timers SET acknowledged = 1 WHERE id = ? AND owner_id = ? AND state = 'fired'",
                              (int(tid), self.owner_id))
            if cur.rowcount:
                done.append(int(tid))
        if done:
            self._on_change()
        return done

    def visible(self) -> list[dict]:
        """What devices show: running, paused, and finished ones not yet dismissed."""
        rows = self._rows("state IN ('running', 'paused') OR (state = 'fired' AND acknowledged = 0)",
                          order="CASE state WHEN 'fired' THEN 0 ELSE 1 END, COALESCE(deadline, 1e18), id")
        return [self.api(r) for r in rows]

    def api(self, row) -> dict:
        now = self._clock()
        if row["state"] == "running":
            left = max(0.0, row["deadline"] - now)
        elif row["state"] == "paused":
            left = row["remaining_s"] or 0.0
        else:
            left = 0.0
        return {"id": row["id"], "name": row["name"], "cook_id": row["cook_id"], "state": row["state"],
                "duration_s": row["duration_s"],
                "deadline": round(row["deadline"] * 1000) if row["deadline"] is not None else None,
                "remaining_s": round(left, 1),
                "fired_at": round(row["fired_at"] * 1000) if row["fired_at"] is not None else None,
                "missed": bool(row["missed"]), "acknowledged": bool(row["acknowledged"])}

    # -- internals ---------------------------------------------------------------------
    def _rows(self, where: str, params: tuple = (), order: str = "id"):
        return self.db.all(f"SELECT * FROM timers WHERE owner_id = ? AND ({where}) ORDER BY {order}",
                           (self.owner_id, *params))

    def _row(self, timer_id: int):
        return self.db.one("SELECT * FROM timers WHERE id = ? AND owner_id = ?", (timer_id, self.owner_id))

    def _require(self, timer_id: int):
        row = self._row(int(timer_id))
        if row is None:
            raise TimerError("That timer doesn't exist.")
        return row

    def _stop(self, timer_id: int, state: str) -> None:
        self.db.run("UPDATE timers SET state = ?, deadline = NULL WHERE id = ? AND owner_id = ?",
                    (state, timer_id, self.owner_id))
        self._unschedule(timer_id)

    def _unschedule(self, timer_id: int) -> None:
        task = self._tasks.pop(timer_id, None)
        if task and not task.done() and task is not asyncio.current_task():
            task.cancel()

    def _schedule(self, timer_id: int, deadline: float) -> None:
        self._unschedule(timer_id)
        try:
            loop = asyncio.get_running_loop()
        except RuntimeError:  # no loop (e.g. a sync test): loaded and fired on the next load()
            return
        self._tasks[timer_id] = loop.create_task(self._wait(timer_id, deadline), name=f"timer:{timer_id}")

    async def _wait(self, timer_id: int, deadline: float) -> None:
        while True:
            left = deadline - self._clock()
            if left <= 0:
                break
            await asyncio.sleep(min(left, 30.0))  # re-check: the wall clock may jump
        self._tasks.pop(timer_id, None)
        self.fire(timer_id)

    def fire(self, timer_id: int) -> bool:
        """Mark it finished if it still is running and due; announce once."""
        now = self._clock()
        cur = self.db.run("UPDATE timers SET state = 'fired', fired_at = ? WHERE id = ? AND owner_id = ? "
                          "AND state = 'running' AND deadline <= ?", (now, timer_id, self.owner_id, now + 0.05))
        if not cur.rowcount:
            return False  # cancelled, paused, extended or already fired
        row = self._row(timer_id)
        delivered = False
        try:
            delivered = bool(self._on_fire(self.api(row)))
        except Exception:
            log.exception("timer fire callback failed")
        if not delivered:
            self.db.run("UPDATE timers SET missed = 1 WHERE id = ?", (timer_id,))
        self._on_change()
        return True
