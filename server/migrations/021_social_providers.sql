CREATE TABLE social_identities_v21 (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'facebook', 'microsoft', 'apple', 'organization')),
  subject_hash TEXT NOT NULL,
  PRIMARY KEY (provider, subject_hash),
  UNIQUE (user_id, provider)
);

INSERT INTO social_identities_v21 (rowid, user_id, provider, subject_hash)
SELECT rowid, user_id, provider, subject_hash FROM social_identities;

DROP TABLE social_identities;
ALTER TABLE social_identities_v21 RENAME TO social_identities;
