ALTER TABLE users ADD COLUMN frozen_until TEXT;
ALTER TABLE password_change_attempts RENAME TO credential_verification_attempts;

CREATE TABLE api_rate_windows (
  scope TEXT NOT NULL,
  source_hash TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  request_count INTEGER NOT NULL,
  PRIMARY KEY (scope, source_hash, window_start)
);
CREATE INDEX api_rate_windows_expiry_idx ON api_rate_windows(window_start);
