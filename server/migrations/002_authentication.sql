CREATE TABLE users (
  id TEXT PRIMARY KEY NOT NULL,
  normalized_email TEXT NOT NULL COLLATE BINARY UNIQUE
    CHECK (length(normalized_email) BETWEEN 3 AND 254),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
  password_hash TEXT NOT NULL CHECK (length(password_hash) BETWEEN 40 AND 512),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY NOT NULL,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  revoked_at TEXT,
  last_seen_at TEXT
);
CREATE INDEX sessions_user_expiry_idx ON sessions(user_id, expires_at);
CREATE INDEX sessions_active_token_idx ON sessions(token_hash, expires_at) WHERE revoked_at IS NULL;

CREATE TABLE authentication_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email_hash TEXT NOT NULL CHECK (length(email_hash) = 64),
  source_hash TEXT NOT NULL CHECK (length(source_hash) = 64),
  attempted_at TEXT NOT NULL,
  succeeded INTEGER NOT NULL CHECK (succeeded IN (0, 1))
);
CREATE INDEX authentication_attempts_email_time_idx
  ON authentication_attempts(email_hash, attempted_at DESC) WHERE succeeded = 0;
CREATE INDEX authentication_attempts_source_time_idx
  ON authentication_attempts(source_hash, attempted_at DESC) WHERE succeeded = 0;
