ALTER TABLE users ADD COLUMN login_start_hour INTEGER CHECK (login_start_hour BETWEEN 0 AND 23);
ALTER TABLE users ADD COLUMN login_end_hour INTEGER CHECK (login_end_hour BETWEEN 0 AND 23);
ALTER TABLE sessions ADD COLUMN reauthenticated_at TEXT;
ALTER TABLE authentication_attempts ADD COLUMN account_id TEXT REFERENCES users(id) ON DELETE CASCADE;

CREATE TABLE backup_recovery_codes (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL CHECK (length(code_hash) = 64),
  PRIMARY KEY (user_id, code_hash)
);

CREATE TABLE account_audit_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
  event TEXT NOT NULL,
  occurred_at TEXT NOT NULL
);
CREATE INDEX account_audit_events_owner_idx ON account_audit_events(user_id, id DESC);
CREATE INDEX account_audit_events_expiry_idx ON account_audit_events(occurred_at);

CREATE TRIGGER account_audit_immutable BEFORE UPDATE ON account_audit_events
BEGIN
  SELECT RAISE(ABORT, 'Audit entries cannot be updated');
END;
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
CREATE TRIGGER audit_session_started AFTER INSERT ON sessions
BEGIN
  INSERT INTO account_audit_events (user_id, event, occurred_at) VALUES (NEW.user_id, 'session_started', NEW.created_at);
END;
CREATE TRIGGER audit_session_revoked AFTER UPDATE OF revoked_at ON sessions WHEN OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL
BEGIN
  INSERT INTO account_audit_events (user_id, event, occurred_at) VALUES (NEW.user_id, 'session_revoked', NEW.revoked_at);
END;
CREATE TRIGGER audit_login_attempt AFTER INSERT ON authentication_attempts WHEN NEW.account_id IS NOT NULL
BEGIN
  INSERT INTO account_audit_events (user_id, event, occurred_at)
    VALUES (NEW.account_id, CASE NEW.succeeded WHEN 1 THEN 'login_succeeded' ELSE 'login_failed' END, NEW.attempted_at);
END;
CREATE TRIGGER audit_guest_action AFTER INSERT ON guest_link_activity
BEGIN
  INSERT INTO account_audit_events (user_id, event, occurred_at)
    SELECT owner_id, 'guest_' || NEW.event, NEW.occurred_at FROM guest_links WHERE id = NEW.link_id;
END;
CREATE TRIGGER audit_reset_action AFTER INSERT ON password_reset_events WHEN NEW.user_id IS NOT NULL
BEGIN
  INSERT INTO account_audit_events (user_id, event, occurred_at) VALUES (NEW.user_id, 'reset_' || NEW.event, NEW.occurred_at);
END;
CREATE TRIGGER audit_security_event AFTER INSERT ON security_events WHEN NEW.user_id IS NOT NULL
BEGIN
  INSERT INTO account_audit_events (user_id, event, occurred_at) VALUES (NEW.user_id, 'security_' || NEW.kind, NEW.occurred_at);
END;
