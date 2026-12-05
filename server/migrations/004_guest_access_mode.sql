ALTER TABLE guest_links
  ADD COLUMN access_mode TEXT NOT NULL DEFAULT 'view_only'
  CHECK (access_mode IN ('view_only', 'workspace_editor'));
