CREATE TABLE guest_links (
  id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE CHECK (length(token_hash) = 64),
  label TEXT NOT NULL CHECK (length(label) BETWEEN 1 AND 80),
  expires_at TEXT NOT NULL,
  one_time INTEGER NOT NULL DEFAULT 0 CHECK (one_time IN (0, 1)),
  used_at TEXT,
  revoked_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX guest_links_owner_created_idx ON guest_links(owner_id, created_at DESC);
CREATE TABLE guest_link_activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id TEXT NOT NULL REFERENCES guest_links(id) ON DELETE CASCADE,
  event TEXT NOT NULL CHECK (event IN ('view', 'revoked', 'created')),
  occurred_at TEXT NOT NULL
);
