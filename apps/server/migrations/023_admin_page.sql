-- The server admin page (ADR-0065 rules 5 and 6). `users.disabled_at` marks an account an admin disabled: its personal
-- access tokens and sign-in sessions stop working and sign-in refuses it, until an admin enables it again (rule 6.2).
-- `admin_sessions` holds the admin page's own short session (1 hour): the SHA-256 of the cookie value (the value itself is
-- never stored), the account, and the one-time message the next page shows after a change (`flash`). Expired rows are
-- removed by maintenance.
--
-- Additive only (one nullable column, one new table), so it is safe to apply to a live database while an older server
-- build runs: older builds never read the new column or table. Runs on PostgreSQL and PGlite (rule 20). Production runs
-- with MIGRATE_ON_START=false: apply it (`node src/cli.ts migrate`, direct URL) before deploying a server build that reads
-- it. No backfill: no account is disabled and no admin session exists until the page makes one.
ALTER TABLE users ADD COLUMN IF NOT EXISTS disabled_at timestamptz;

CREATE TABLE IF NOT EXISTS admin_sessions (
  session_hash text PRIMARY KEY CHECK (session_hash ~ '^[0-9a-f]{64}$'),
  user_id      text NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  created_at   timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  flash        text
);
CREATE INDEX IF NOT EXISTS admin_sessions_user_idx ON admin_sessions (user_id);
CREATE INDEX IF NOT EXISTS admin_sessions_expires_idx ON admin_sessions (expires_at);
