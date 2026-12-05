ALTER TABLE authentication_attempts ADD COLUMN source_network TEXT;
ALTER TABLE sessions ADD COLUMN source_network TEXT;

CREATE TABLE known_login_browsers (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  browser_hash TEXT NOT NULL CHECK (length(browser_hash) = 64),
  last_seen_at TEXT NOT NULL,
  PRIMARY KEY (user_id, browser_hash)
);
CREATE INDEX known_login_browsers_expiry_idx ON known_login_browsers(last_seen_at);

CREATE TABLE security_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK (kind IN ('new_browser', 'unfamiliar_network', 'login_after_failures', 'login_blocked')),
  source_network TEXT,
  user_agent TEXT,
  occurred_at TEXT NOT NULL,
  dedupe_key TEXT UNIQUE
);
CREATE INDEX security_events_owner_idx ON security_events(user_id, id DESC);
CREATE INDEX security_events_expiry_idx ON security_events(occurred_at);
