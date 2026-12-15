-- Initial schema for the web app. Every user-owned row carries owner_id and
-- every query filters on it (derived from the signed-in session, never from
-- the request body).

CREATE TABLE users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    display_name  TEXT NOT NULL DEFAULT '',
    created_at    REAL NOT NULL
);

-- Server-managed sessions: the cookie holds a random token, the table holds
-- only its SHA-256, so a leaked database can't be used to sign in.
CREATE TABLE sessions (
    token_hash  TEXT PRIMARY KEY,
    user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at  REAL NOT NULL,
    expires_at  REAL NOT NULL,
    last_seen   REAL NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE profiles (
    user_id        INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    allergies      TEXT NOT NULL DEFAULT '[]',
    intolerances   TEXT NOT NULL DEFAULT '[]',
    diets          TEXT NOT NULL DEFAULT '[]',
    dislikes       TEXT NOT NULL DEFAULT '[]',
    preferences    TEXT NOT NULL DEFAULT '[]',
    pantry         TEXT NOT NULL DEFAULT '[]',
    usual_servings INTEGER,
    onboarded      INTEGER NOT NULL DEFAULT 0,
    voice_consent  INTEGER NOT NULL DEFAULT 0,
    updated_at     REAL NOT NULL
);

-- Changes a cook makes (swaps, removals...), kept per account like the CLI's history.
CREATE TABLE adjustments (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL,
    original    TEXT NOT NULL,
    replacement TEXT NOT NULL DEFAULT '',
    cook_id     INTEGER,
    ts          REAL NOT NULL
);

-- The recipe book. `data` is the Recipe JSON (cooking_agent.recipe.Recipe) of
-- the latest version; every version is also kept immutable in recipe_versions.
CREATE TABLE recipes (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title       TEXT NOT NULL,
    data        TEXT NOT NULL,
    version     INTEGER NOT NULL DEFAULT 1,
    source_kind TEXT NOT NULL,
    source_ref  TEXT,           -- JSON: {"type": "recipe_version"|"generated"|"url"|"file"|"cli", ...}
    notes       TEXT NOT NULL DEFAULT '',
    favorite    INTEGER NOT NULL DEFAULT 0,
    save_key    TEXT,           -- idempotency for saves ("cook:12:edit:3", "import:<preview>", "draft:7")
    created_at  REAL NOT NULL,
    updated_at  REAL NOT NULL,
    UNIQUE (owner_id, save_key)
);
CREATE INDEX recipes_owner ON recipes(owner_id, title COLLATE NOCASE);

CREATE TABLE recipe_versions (
    recipe_id  INTEGER NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
    version    INTEGER NOT NULL,
    data       TEXT NOT NULL,
    created_at REAL NOT NULL,
    PRIMARY KEY (recipe_id, version)
);

-- A model-written recipe exactly as generated, never edited afterwards.
CREATE TABLE generated_snapshots (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data       TEXT NOT NULL,
    request    TEXT NOT NULL DEFAULT '',
    created_at REAL NOT NULL
);

-- Account-scoped full-text index, one row per searchable piece so answers can
-- cite a step. owner_id sits in the index itself so the ownership filter is
-- part of every retrieval query.
CREATE VIRTUAL TABLE recipe_chunks USING fts5(
    text,
    owner_id UNINDEXED,
    recipe_id UNINDEXED,
    kind UNINDEXED,      -- title | ingredients | prep | step | notes
    number UNINDEXED,    -- step / prep number, 0 otherwise
    tokenize = 'porter unicode61'
);

-- A cook: a working copy of one recipe version or one generated snapshot.
CREATE TABLE cooks (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_kind TEXT NOT NULL,          -- recipe | generated
    recipe_id   INTEGER,                -- for source_kind recipe (no FK: the source may be deleted later)
    version     INTEGER,
    snapshot_id INTEGER,
    title       TEXT NOT NULL,
    state       TEXT NOT NULL,          -- JSON of the web cooking session
    rev         INTEGER NOT NULL DEFAULT 1,
    status      TEXT NOT NULL DEFAULT 'active',
    created_at  REAL NOT NULL,
    updated_at  REAL NOT NULL
);
CREATE INDEX cooks_owner ON cooks(owner_id, updated_at);

CREATE TABLE active_cook (
    owner_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    cook_id  INTEGER
);

-- Timers keep their deadline in wall-clock epoch seconds, so they stay right
-- across refreshes, reconnects and server restarts.
CREATE TABLE timers (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    cook_id      INTEGER,
    name         TEXT NOT NULL,
    duration_s   REAL NOT NULL,
    deadline     REAL,                  -- epoch seconds while running
    remaining_s  REAL,                  -- while paused
    state        TEXT NOT NULL,         -- running | paused | fired | cancelled
    fired_at     REAL,
    missed       INTEGER NOT NULL DEFAULT 0,
    acknowledged INTEGER NOT NULL DEFAULT 0,
    created_at   REAL NOT NULL
);
CREATE INDEX timers_owner ON timers(owner_id, state);

-- Results of client actions by id, so a repeated tap or a retried request runs once.
CREATE TABLE action_log (
    owner_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    action_id  TEXT NOT NULL,
    result     TEXT NOT NULL,
    created_at REAL NOT NULL,
    PRIMARY KEY (owner_id, action_id)
);

-- Recipe builder drafts (typed or dictated), kept until saved or discarded.
CREATE TABLE drafts (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data         TEXT NOT NULL,          -- {title, servings, ingredients, prep, steps, last_touched, pending_save, last_reply}
    rev          INTEGER NOT NULL DEFAULT 1,
    status       TEXT NOT NULL DEFAULT 'open',   -- open | saved | discarded
    saved_recipe INTEGER,
    created_at   REAL NOT NULL,
    updated_at   REAL NOT NULL
);
CREATE INDEX drafts_owner ON drafts(owner_id, status);

CREATE TABLE import_previews (
    id         TEXT PRIMARY KEY,
    owner_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    data       TEXT NOT NULL,      -- {recipe, how, warnings, source}
    created_at REAL NOT NULL
);

CREATE TABLE shopping_items (
    id           INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    text         TEXT NOT NULL,
    name         TEXT NOT NULL,
    match_key    TEXT NOT NULL DEFAULT '',   -- normalised ingredient name, to recognise the same item again
    quantity     REAL,                        -- at `servings`
    unit         TEXT,
    base_quantity REAL,                       -- at the source recipe's own servings
    checked      INTEGER NOT NULL DEFAULT 0,
    source       TEXT NOT NULL,               -- manual | recipe
    source_key   TEXT,                        -- recipe:12 | cook:5
    source_title TEXT,
    base_servings INTEGER,
    servings     INTEGER,
    user_edited  INTEGER NOT NULL DEFAULT 0,
    position     REAL NOT NULL,
    created_at   REAL NOT NULL
);
CREATE INDEX shopping_owner ON shopping_items(owner_id);

-- CLI recipes already brought into an account, so an import isn't repeated.
CREATE TABLE cli_imports (
    owner_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    cli_recipe_id INTEGER NOT NULL,
    recipe_id     INTEGER NOT NULL,
    PRIMARY KEY (owner_id, cli_recipe_id)
);
