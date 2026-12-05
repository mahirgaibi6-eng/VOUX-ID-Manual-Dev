-- foreign_keys: off
CREATE TABLE users_v20 (
  id TEXT PRIMARY KEY NOT NULL,
  normalized_email TEXT NOT NULL COLLATE BINARY UNIQUE
    CHECK (length(normalized_email) BETWEEN 3 AND 254),
  display_name TEXT NOT NULL CHECK (length(display_name) BETWEEN 1 AND 100),
  password_hash TEXT CHECK (length(password_hash) BETWEEN 40 AND 512),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  single_device INTEGER NOT NULL DEFAULT 0 CHECK (single_device IN (0, 1)),
  password_changed_at TEXT,
  profile_locked INTEGER NOT NULL DEFAULT 0 CHECK (profile_locked IN (0, 1)),
  frozen_until TEXT,
  login_start_hour INTEGER CHECK (login_start_hour BETWEEN 0 AND 23),
  login_end_hour INTEGER CHECK (login_end_hour BETWEEN 0 AND 23),
  email_verified INTEGER NOT NULL DEFAULT 0 CHECK (email_verified IN (0, 1)),
  mfa_method TEXT CHECK (mfa_method IN ('email', 'totp')),
  mfa_secret TEXT,
  mfa_last_step INTEGER,
  email_envelope TEXT,
  display_name_envelope TEXT,
  recovery_question TEXT,
  recovery_answer_hash TEXT
);

INSERT INTO users_v20 (
  rowid, id, normalized_email, display_name, password_hash, created_at, updated_at,
  single_device, password_changed_at, profile_locked, frozen_until, login_start_hour, login_end_hour,
  email_verified, mfa_method, mfa_secret, mfa_last_step, email_envelope, display_name_envelope,
  recovery_question, recovery_answer_hash
)
SELECT rowid, id, normalized_email, display_name, password_hash, created_at, updated_at,
  single_device, password_changed_at, profile_locked, frozen_until, login_start_hour, login_end_hour,
  email_verified, mfa_method, mfa_secret, mfa_last_step, email_envelope, display_name_envelope,
  recovery_question, recovery_answer_hash
FROM users;
DROP TABLE users;
ALTER TABLE users_v20 RENAME TO users;

CREATE TRIGGER audit_user_created AFTER INSERT ON users
BEGIN
  INSERT INTO account_audit_events (user_id, event, occurred_at) VALUES (NEW.id, 'account_created', NEW.created_at);
END;

CREATE TRIGGER audit_user_deleted BEFORE DELETE ON users
BEGIN
  INSERT INTO account_audit_events (user_id, event, occurred_at)
    VALUES (NULL, 'account_deleted', strftime('%Y-%m-%dT%H:%M:%fZ', 'now'));
END;

CREATE TRIGGER audit_user_controls AFTER UPDATE ON users
BEGIN
  INSERT INTO account_audit_events (user_id, event, occurred_at)
    SELECT NEW.id, 'password_updated', strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE NEW.password_hash IS NOT OLD.password_hash
    UNION ALL SELECT NEW.id, 'account_frozen', strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE NEW.frozen_until IS NOT OLD.frozen_until AND NEW.frozen_until IS NOT NULL
    UNION ALL SELECT NEW.id, 'profile_lock_changed', strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE NEW.profile_locked IS NOT OLD.profile_locked
    UNION ALL SELECT NEW.id, 'single_device_changed', strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE NEW.single_device IS NOT OLD.single_device
    UNION ALL SELECT NEW.id, 'login_hours_changed', strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
      WHERE NEW.login_start_hour IS NOT OLD.login_start_hour OR NEW.login_end_hour IS NOT OLD.login_end_hour;
END;
