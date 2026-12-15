CREATE TABLE profile_setup (
    user_id INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    question_index INTEGER NOT NULL CHECK (question_index BETWEEN 0 AND 8),
    pending_profile TEXT NOT NULL
);
