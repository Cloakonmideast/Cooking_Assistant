"""SQLite access and migrations.

One connection for the process (a single-instance deployment). Request
handlers and the kitchen runtime all run on the asyncio event loop thread and
each call is a short indexed read or write, so they don't block the loop in a
noticeable way. A lock guards the connection in case a worker thread ever
touches it.

Migrations are numbered ``.sql`` files in ``migrations/``, applied in order
inside a transaction and recorded in ``schema_migrations``. Plain SQL rather
than an ORM migration tool, because the schema leans on SQLite specifics (an
FTS5 virtual table) that are clearest written out.
"""

from __future__ import annotations

import json
import sqlite3
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Iterator, Optional

MIGRATIONS_DIR = Path(__file__).parent / "migrations"


def migration_files() -> list[tuple[int, Path]]:
    out = []
    for p in sorted(MIGRATIONS_DIR.glob("*.sql")):
        num = int(p.name.split("_", 1)[0])
        out.append((num, p))
    return out


class Database:
    postgres = False

    def __init__(self, path: str | Path):
        self.path = str(path)
        if self.path != ":memory:":
            Path(self.path).expanduser().parent.mkdir(parents=True, exist_ok=True)
            self.path = str(Path(self.path).expanduser())
        self.conn = sqlite3.connect(self.path, check_same_thread=False, isolation_level=None)
        self.conn.row_factory = sqlite3.Row
        self.conn.execute("PRAGMA foreign_keys = ON")
        if self.path != ":memory:":
            self.conn.execute("PRAGMA journal_mode = WAL")
        self.conn.execute("PRAGMA busy_timeout = 5000")
        self._lock = threading.RLock()

    def close(self) -> None:
        self.conn.close()

    # -- migrations ---------------------------------------------------------
    def applied_migrations(self) -> list[int]:
        self.conn.execute("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, "
                          "name TEXT NOT NULL, applied_at REAL NOT NULL)")
        return [r[0] for r in self.conn.execute("SELECT version FROM schema_migrations ORDER BY version")]

    def migrate(self) -> list[str]:
        """Apply pending migrations; returns the names applied."""
        done = set(self.applied_migrations())
        applied = []
        with self._lock:
            for num, path in migration_files():
                if num in done:
                    continue
                sql = path.read_text(encoding="utf-8")
                self.conn.execute("BEGIN")
                try:
                    for stmt in _statements(sql):
                        self.conn.execute(stmt)
                    self.conn.execute("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
                                      (num, path.name, time.time()))
                    self.conn.execute("COMMIT")
                except Exception:
                    self.conn.execute("ROLLBACK")
                    raise
                applied.append(path.name)
        return applied

    # -- queries ------------------------------------------------------------
    def one(self, sql: str, params: tuple | dict = ()) -> Optional[sqlite3.Row]:
        with self._lock:
            return self.conn.execute(sql, params).fetchone()

    def all(self, sql: str, params: tuple | dict = ()) -> list[sqlite3.Row]:
        with self._lock:
            return self.conn.execute(sql, params).fetchall()

    def run(self, sql: str, params: tuple | dict = ()) -> sqlite3.Cursor:
        with self._lock:
            return self.conn.execute(sql, params)

    @contextmanager
    def tx(self) -> Iterator[sqlite3.Connection]:
        """A write transaction (BEGIN IMMEDIATE), committed on success."""
        with self._lock:
            self.conn.execute("BEGIN IMMEDIATE")
            try:
                yield self.conn
            except BaseException:
                self.conn.execute("ROLLBACK")
                raise
            else:
                self.conn.execute("COMMIT")


def _statements(sql: str) -> list[str]:
    """Split a migration file into statements (no semicolons inside strings in our files)."""
    lines = [line for line in sql.splitlines() if not line.strip().startswith("--")]
    return [s.strip() for s in "\n".join(lines).split(";") if s.strip()]


def jloads(text: Optional[str], default: Any = None) -> Any:
    if text is None or text == "":
        return default
    return json.loads(text)


def jdumps(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))
