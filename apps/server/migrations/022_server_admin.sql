-- Server admins (ADR-0065 rules 3 and 4). `users.is_server_admin` marks the accounts that may manage the server itself;
-- it is separate from workspace roles and gives no access to page content. `admin_setup_tokens` holds the one-time setup
-- link a server writes to its log at start while no admin exists: the SHA-256 of its token (the token itself is never
-- stored), when it stops working (1 hour), and when and by whom it was used. Used and expired rows are removed by
-- maintenance after a day.
--
-- Additive only (one column with a default, one new table, one nullable column on auth_requests), so it is safe to apply
-- to a live database while an older server build runs: older builds never read the new column or table, and they write
-- auth_requests without the new column (it stays NULL). Runs on PostgreSQL and PGlite (rule 20). Production runs with
-- MIGRATE_ON_START=false: apply it (`node src/cli.ts migrate`, direct URL) before deploying a server build that reads it.
-- No backfill: no account is a server admin until `make-admin` or the setup link makes one.
ALTER TABLE users ADD COLUMN IF NOT EXISTS is_server_admin boolean NOT NULL DEFAULT false;
-- "Is there any admin?" at every start and on every setup page, and the admin list.
CREATE INDEX IF NOT EXISTS users_server_admin_idx ON users (id) WHERE is_server_admin;

CREATE TABLE IF NOT EXISTS admin_setup_tokens (
  id         text PRIMARY KEY,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at    timestamptz,
  used_by    text REFERENCES users (id) ON DELETE SET NULL
);

-- A sign-in started from the setup page goes through the broker's provider callback like any other; this names the setup
-- link it returns to. NULL for every other sign-in (and for every row an older build writes).
ALTER TABLE auth_requests ADD COLUMN IF NOT EXISTS admin_setup_id text REFERENCES admin_setup_tokens (id) ON DELETE CASCADE;
