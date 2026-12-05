CREATE TABLE social_identities_v19 (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL CHECK (provider IN ('google', 'facebook')),
  subject_hash TEXT NOT NULL,
  PRIMARY KEY (provider, subject_hash),
  UNIQUE (user_id, provider)
);

INSERT INTO social_identities_v19 (user_id, provider, subject_hash)
SELECT user_id, provider, subject_hash FROM social_identities;

DROP TABLE social_identities;
ALTER TABLE social_identities_v19 RENAME TO social_identities;
