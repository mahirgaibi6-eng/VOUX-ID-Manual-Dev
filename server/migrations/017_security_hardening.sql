ALTER TABLE users ADD COLUMN email_envelope TEXT;
ALTER TABLE users ADD COLUMN display_name_envelope TEXT;
ALTER TABLE users ADD COLUMN recovery_question TEXT;
ALTER TABLE users ADD COLUMN recovery_answer_hash TEXT;
ALTER TABLE guest_links ADD COLUMN guest_note_envelope TEXT;

ALTER TABLE sessions ADD COLUMN device_fingerprint TEXT;
ALTER TABLE sessions ADD COLUMN country_code TEXT;
ALTER TABLE sessions ADD COLUMN network_type TEXT;
ALTER TABLE authentication_attempts ADD COLUMN country_code TEXT;
ALTER TABLE authentication_attempts ADD COLUMN country_city TEXT;
ALTER TABLE authentication_attempts ADD COLUMN network_type TEXT;
ALTER TABLE auth_challenges ADD COLUMN browser_proof_hash TEXT;

CREATE TABLE captcha_redemptions (
  token_hash TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX captcha_redemptions_expiry_idx ON captcha_redemptions(expires_at);
