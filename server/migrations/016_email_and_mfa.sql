ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1));
ALTER TABLE users ADD COLUMN mfa_method TEXT CHECK (mfa_method IN ('email', 'totp'));
ALTER TABLE users ADD COLUMN mfa_secret TEXT;
ALTER TABLE users ADD COLUMN mfa_last_step INTEGER;

CREATE INDEX authentication_attempts_account_idx ON authentication_attempts(account_id, attempted_at DESC);

CREATE TABLE auth_challenges (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK (length(token_hash) = 64),
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('magic', 'email_change', 'mfa_login', 'mfa_enroll_email', 'mfa_enroll_totp', 'mfa_disable')),
  credential_pin TEXT NOT NULL,
  verifier TEXT,
  pending_email TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX auth_challenges_owner_idx ON auth_challenges(user_id, purpose, created_at);
CREATE INDEX auth_challenges_expiry_idx ON auth_challenges(expires_at);

CREATE TABLE mail_notifications (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('login', 'guest', 'lockout')),
  slot INTEGER NOT NULL,
  PRIMARY KEY (user_id, kind, slot)
);
CREATE INDEX mail_notifications_slot_idx ON mail_notifications(slot);
