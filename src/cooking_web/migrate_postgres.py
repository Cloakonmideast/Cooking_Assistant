"""Copy a consistent SQLite snapshot into an empty Chef Postgres database."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections import Counter
from contextlib import closing
from pathlib import Path

from .db import Database
from .postgres import MIGRATION_LOCK, PostgresDatabase

# Parents precede their dependents. Search tables carry the original chunks;
# Postgres builds the generated search vectors from the copied text.
TABLES = (
    "users", "sessions", "profiles", "adjustments", "recipes", "recipe_versions",
    "generated_snapshots", "recipe_chunks", "community_posts", "community_revisions",
    "community_chunks", "community_reactions", "community_comments", "community_reports",
    "cooks", "active_cook", "timers", "action_log", "drafts", "import_previews", "shopping_items",
    "cli_imports", "profile_setup",
)
IDENTITIES = (
    "users", "adjustments", "recipes", "generated_snapshots", "community_posts", "community_revisions",
    "community_comments", "community_reports", "cooks", "timers", "drafts", "shopping_items",
)


def _fingerprint(row) -> bytes:
    def binary(value):
        if isinstance(value, bytes):
            return {"bytes": value.hex()}
        raise TypeError(type(value).__name__)

    data = json.dumps(tuple(row), ensure_ascii=False, default=binary).encode("utf-8")
    return hashlib.sha256(data).digest()


def copy_sqlite(path: Path, target: PostgresDatabase) -> dict[str, int]:
    source_uri = path.expanduser().resolve(strict=True).as_uri() + "?mode=ro"
    with closing(sqlite3.connect(source_uri, uri=True)) as source, closing(Database(":memory:")) as snapshot:
        source.backup(snapshot.conn)
        target_versions = target.applied_migrations()
        if snapshot.applied_migrations() != target_versions:
            snapshot.migrate()
        if snapshot.applied_migrations() != target_versions:
            raise ValueError("The SQLite and Postgres schema versions differ. Use the matching app version.")
        return _copy_snapshot(snapshot, target)


def _copy_snapshot(snapshot: Database, target: PostgresDatabase) -> dict[str, int]:
    counts = {}
    with target.tx() as dest:
        dest.execute("SELECT pg_advisory_xact_lock(?)", (MIGRATION_LOCK,))
        dest.execute(f"LOCK TABLE {', '.join(TABLES)} IN SHARE ROW EXCLUSIVE MODE")
        for table in TABLES:
            if dest.execute(f"SELECT 1 FROM {table} LIMIT 1").fetchone():
                raise ValueError(f"Chef's Postgres schema is already in use ({table}). No rows were overwritten.")
        for table in TABLES:
            source_rows = snapshot.conn.execute(f"SELECT * FROM {table}")
            cols = ", ".join(column[0] for column in source_rows.description)
            placeholders = ", ".join("?" for _ in source_rows.description)
            insert = f"INSERT INTO {table} ({cols}) VALUES ({placeholders})"
            expected: Counter[bytes] = Counter()
            while batch := source_rows.fetchmany(250):
                rows = [tuple(row) for row in batch]
                dest.executemany(insert, rows)
                expected.update(_fingerprint(row) for row in rows)
            counts[table] = expected.total()
            with dest.raw.cursor(name="chef_migration_verify", binary=True) as check:
                check.execute(f"SELECT {cols} FROM {table}")
                actual = Counter(_fingerprint(row.values()) for row in check)
            if actual != expected:
                raise ValueError(f"Copied data did not match SQLite in {table}. The import was rolled back.")
        for table in IDENTITIES:
            sequence = snapshot.one("SELECT seq FROM sqlite_sequence WHERE name = ?", (table,))
            latest = snapshot.one(f"SELECT MAX(id) AS id FROM {table}")["id"] or 0
            next_id = max(latest, sequence["seq"] if sequence is not None else 0, 0) + 1
            dest.execute(f"ALTER TABLE {table} ALTER COLUMN id RESTART WITH {next_id}")
    return counts
