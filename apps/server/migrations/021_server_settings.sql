-- Stored settings (ADR-0065 rules 8 to 11): limits and switches an admin saves, which win over the environment. The key
-- is the setting's environment variable name (MAX_PAGES_PER_WORKSPACE, PUBLIC_SHARE, ...), the value its text as JSON (a
-- string), so a saved value goes through the variable's own parser. No row means the environment or profile default.
-- `updated_by` names the account that saved it; it is cleared when that account is deleted.
--
-- Additive only (one new table), so it is safe to apply to a live database while an older server build runs: older
-- builds never read it. Runs on PostgreSQL and PGlite (rule 20). Production runs with MIGRATE_ON_START=false: apply it
-- (`node src/cli.ts migrate`, direct URL) before deploying a server build that reads it. No backfill.
CREATE TABLE IF NOT EXISTS server_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by text REFERENCES users (id) ON DELETE SET NULL
);
