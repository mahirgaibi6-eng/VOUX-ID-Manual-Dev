ALTER TABLE users ADD COLUMN profile_locked INTEGER NOT NULL DEFAULT 0 CHECK (profile_locked IN (0, 1));

ALTER TABLE guest_links ADD COLUMN show_name INTEGER NOT NULL DEFAULT 1 CHECK (show_name IN (0, 1));
ALTER TABLE guest_links ADD COLUMN show_member_since INTEGER NOT NULL DEFAULT 0 CHECK (show_member_since IN (0, 1));
ALTER TABLE guest_links ADD COLUMN browser_restricted INTEGER NOT NULL DEFAULT 0 CHECK (browser_restricted IN (0, 1));

CREATE TABLE guest_sessions (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK (length(token_hash) = 64),
  link_id TEXT NOT NULL REFERENCES guest_links(id) ON DELETE CASCADE,
  last_seen_at TEXT NOT NULL
);
CREATE INDEX guest_sessions_link_idx ON guest_sessions(link_id);
CREATE INDEX guest_sessions_idle_idx ON guest_sessions(last_seen_at);
