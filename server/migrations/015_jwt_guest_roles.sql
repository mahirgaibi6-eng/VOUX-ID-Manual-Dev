ALTER TABLE sessions ADD COLUMN auth_scheme TEXT NOT NULL DEFAULT 'opaque' CHECK (auth_scheme IN ('opaque', 'jwt'));

CREATE TABLE refresh_tokens (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK (length(token_hash) = 64),
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  used_at TEXT
);
CREATE UNIQUE INDEX refresh_tokens_current_idx ON refresh_tokens(session_id) WHERE used_at IS NULL;
CREATE INDEX refresh_tokens_session_idx ON refresh_tokens(session_id);

ALTER TABLE guest_links ADD COLUMN guest_note TEXT NOT NULL DEFAULT '' CHECK (length(guest_note) <= 280);

CREATE TABLE guest_link_activity_v15 (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id TEXT NOT NULL REFERENCES guest_links(id) ON DELETE CASCADE,
  event TEXT NOT NULL CHECK (event IN ('view', 'revoked', 'created', 'profile_updated', 'note_updated')),
  occurred_at TEXT NOT NULL
);
INSERT INTO guest_link_activity_v15 SELECT * FROM guest_link_activity;
DROP TABLE guest_link_activity;
ALTER TABLE guest_link_activity_v15 RENAME TO guest_link_activity;
CREATE TRIGGER audit_guest_action AFTER INSERT ON guest_link_activity
BEGIN
  INSERT INTO account_audit_events (user_id, event, occurred_at)
    SELECT owner_id, 'guest_' || NEW.event, NEW.occurred_at FROM guest_links WHERE id = NEW.link_id;
END;
