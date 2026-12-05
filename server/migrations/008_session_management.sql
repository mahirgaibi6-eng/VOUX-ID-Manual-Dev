ALTER TABLE users ADD COLUMN single_device INTEGER NOT NULL DEFAULT 0 CHECK (single_device IN (0, 1));
ALTER TABLE sessions ADD COLUMN user_agent TEXT;
