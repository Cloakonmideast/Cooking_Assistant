"""Postgres backend for the web app, including Supabase's session pooler."""

from __future__ import annotations

import os
import re
import threading
import time
from contextlib import contextmanager
from pathlib import Path

from .db import Database, _statements

MIGRATIONS_DIR = Path(__file__).parent / "migrations_pg"
SCHEMA = "chef"
MIGRATION_LOCK = 482260715


class Row(dict):
    def __getitem__(self, key):
        if isinstance(key, int):
            return tuple(self.values())[key]
        return super().__getitem__(key)


def _rows(cursor):
    names = [column.name for column in cursor.description or ()]
    return lambda values: Row(zip(names, values))


def _parameters(sql: str, params) -> str:
    # App queries use SQLite-style placeholders. Only SQL literals in application
    # code reach here. User values are always passed separately to the driver.
    if isinstance(params, dict):
        return re.sub(r"(?<!:):([a-zA-Z_]\w*)", r"%(\1)s", sql)
    return sql.replace("?", "%s")


class _Connection:
    def __init__(self, conn):
        self.raw = conn

    def execute(self, sql: str, params=None):
        return self.raw.execute(_parameters(sql, params) if params else sql, params or None)

    def executemany(self, sql: str, params):
        with self.raw.cursor() as cursor:
            cursor.executemany(_parameters(sql, ()), params)


class PostgresDatabase(Database):
    postgres = True

    def __init__(self, dsn: str):
        self._dsn = dsn
        self._lock = threading.RLock()
        self._connection = None

    @property
    def conn(self):
        if self._connection is None or self._connection.raw.closed:
            import certifi
            import psycopg
            from psycopg.conninfo import conninfo_to_dict

            settings = conninfo_to_dict(self._dsn)
            settings.setdefault("sslmode", "verify-full")
            settings.setdefault("sslrootcert", os.environ.get("PGSSLROOTCERT") or certifi.where())
            settings.setdefault("connect_timeout", "8")
            raw = psycopg.connect(**settings, autocommit=True, row_factory=_rows)
            try:
                raw.execute(f"SET search_path TO {SCHEMA}, pg_catalog")
                raw.execute("SET extra_float_digits TO 3")
            except BaseException:
                raw.close()
                raise
            self._connection = _Connection(raw)
        return self._connection

    def close(self) -> None:
        with self._lock:
            if self._connection is not None:
                self._connection.raw.close()

    @contextmanager
    def tx(self):
        with self._lock:
            conn = self.conn
            with conn.raw.transaction():
                yield conn

    def applied_migrations(self) -> list[int]:
        if not self.one("SELECT to_regclass('chef.schema_migrations') AS migrations")["migrations"]:
            return []
        return [row["version"] for row in self.all("SELECT version FROM schema_migrations ORDER BY version")]

    def migrate(self) -> list[str]:
        applied = []
        with self.tx() as conn:
            conn.execute("SELECT pg_advisory_xact_lock(?)", (MIGRATION_LOCK,))
            conn.execute(f"CREATE SCHEMA IF NOT EXISTS {SCHEMA}")
            conn.execute(f"REVOKE ALL ON SCHEMA {SCHEMA} FROM PUBLIC")
            conn.execute("CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, "
                         "name TEXT NOT NULL, applied_at DOUBLE PRECISION NOT NULL)")
            done = set(self.applied_migrations())
            for path in sorted(MIGRATIONS_DIR.glob("*.sql")):
                version = int(path.name.split("_", 1)[0])
                if version in done:
                    continue
                for stmt in _statements(path.read_text(encoding="utf-8")):
                    conn.execute(stmt)
                conn.execute("INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
                             (version, path.name, time.time()))
                applied.append(path.name)
        return applied
