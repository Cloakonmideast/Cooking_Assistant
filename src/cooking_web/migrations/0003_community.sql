CREATE TABLE community_posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    source_recipe_id INTEGER REFERENCES recipes(id) ON DELETE SET NULL,
    revision_id INTEGER,
    published INTEGER NOT NULL DEFAULT 1,
    updated_at REAL NOT NULL,
    UNIQUE(owner_id, source_recipe_id)
);

CREATE TABLE community_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    title TEXT NOT NULL,
    data TEXT NOT NULL,
    author TEXT NOT NULL,
    attribution TEXT,
    tags TEXT NOT NULL,
    photo BLOB,
    UNIQUE(post_id, number)
);

CREATE INDEX community_posts_directory ON community_posts(published, updated_at DESC, id DESC);
CREATE VIRTUAL TABLE community_chunks USING fts5(text, post_id UNINDEXED, kind UNINDEXED, number UNINDEXED,
    tokenize = 'porter unicode61');

CREATE TABLE community_reactions (
    post_id INTEGER NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    made INTEGER NOT NULL,
    liked INTEGER NOT NULL,
    PRIMARY KEY(post_id, user_id)
);

CREATE TABLE community_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    post_id INTEGER NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    author TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at REAL NOT NULL,
    edited_at REAL,
    hidden INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX community_comments_post ON community_comments(post_id, hidden, id DESC);

CREATE TABLE community_reports (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    comment_id INTEGER NOT NULL REFERENCES community_comments(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    created_at REAL NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    UNIQUE(comment_id, user_id)
);
CREATE INDEX community_reports_queue ON community_reports(status, id DESC);

ALTER TABLE cooks ADD COLUMN community_revision_id INTEGER REFERENCES community_revisions(id) ON DELETE SET NULL;
