CREATE TABLE guest_link_activity_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  link_id TEXT NOT NULL REFERENCES guest_links(id) ON DELETE CASCADE,
  event TEXT NOT NULL CHECK (event IN ('view', 'revoked', 'created', 'profile_updated')),
  occurred_at TEXT NOT NULL
);
INSERT INTO guest_link_activity_new (id, link_id, event, occurred_at)
SELECT id, link_id, event, occurred_at FROM guest_link_activity;
DROP TABLE guest_link_activity;
ALTER TABLE guest_link_activity_new RENAME TO guest_link_activity;
