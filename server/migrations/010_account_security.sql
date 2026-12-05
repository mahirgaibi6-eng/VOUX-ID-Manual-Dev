ALTER TABLE users ADD COLUMN password_changed_at TEXT;
ALTER TABLE authentication_attempts ADD COLUMN user_agent TEXT;

CREATE INDEX authentication_attempts_history_idx
  ON authentication_attempts(email_hash, attempted_at DESC, id DESC);
CREATE INDEX authentication_attempts_time_idx ON authentication_attempts(attempted_at);

CREATE TABLE password_change_attempts (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  attempted_at TEXT NOT NULL
);
CREATE INDEX password_change_attempts_user_idx ON password_change_attempts(user_id, attempted_at);
CREATE INDEX password_change_attempts_time_idx ON password_change_attempts(attempted_at);

CREATE TABLE security_score_history (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  day TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 100),
  PRIMARY KEY (user_id, day)
);
