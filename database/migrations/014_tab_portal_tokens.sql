-- Tab-scoped Admin portal impersonation sessions so Admin stays Admin in original tab
-- while inspecting a staff member's portal in a newly opened tab.

CREATE TABLE IF NOT EXISTS portal_tab_sessions (
  portal_token_hash TEXT PRIMARY KEY,
  sid TEXT NOT NULL REFERENCES sessions(sid) ON DELETE CASCADE,
  admin_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_portal_tab_sessions_sid ON portal_tab_sessions(sid);
