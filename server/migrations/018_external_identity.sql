CREATE TABLE account_phone_numbers (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  phone_index TEXT NOT NULL UNIQUE,
  phone_envelope TEXT NOT NULL
);
CREATE TABLE phone_verifications (
  id_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('enroll', 'login')),
  credential_pin TEXT NOT NULL,
  browser_hash TEXT NOT NULL,
  phone_envelope TEXT NOT NULL,
  provider_sid TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX phone_verifications_rate_idx ON phone_verifications(user_id, purpose, created_at);
CREATE INDEX phone_verifications_expiry_idx ON phone_verifications(expires_at);

CREATE TABLE social_identities (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider = 'google'),
  subject_hash TEXT NOT NULL,
  PRIMARY KEY (provider, subject_hash),
  UNIQUE (user_id, provider)
);
CREATE TABLE social_flows (
  state_hash TEXT PRIMARY KEY,
  browser_hash TEXT NOT NULL,
  verifier TEXT NOT NULL,
  owner_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  owner_session_id TEXT REFERENCES sessions(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL
);
CREATE INDEX social_flows_expiry_idx ON social_flows(expires_at);
