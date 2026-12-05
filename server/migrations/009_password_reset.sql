CREATE TABLE password_reset_tokens (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK (length(token_hash) = 64),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE INDEX password_reset_user_idx ON password_reset_tokens(user_id);
CREATE INDEX password_reset_expiry_idx ON password_reset_tokens(expires_at);

CREATE TABLE password_reset_events (
  id INTEGER PRIMARY KEY,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  email_hash TEXT,
  source_hash TEXT NOT NULL,
  event TEXT NOT NULL CHECK (event IN (
    'requested', 'issued', 'send_accepted', 'send_failed',
    'invalid_request', 'invalid_token', 'reset_completed', 'throttled'
  )),
  occurred_at TEXT NOT NULL
);
CREATE INDEX password_reset_event_email_idx ON password_reset_events(event, email_hash, occurred_at);
CREATE INDEX password_reset_event_source_idx ON password_reset_events(event, source_hash, occurred_at);
CREATE INDEX password_reset_event_time_idx ON password_reset_events(occurred_at);
