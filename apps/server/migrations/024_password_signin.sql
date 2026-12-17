-- ADR-0067: built-in username and password sign-in, and the sign-in origin bound to each flow. Additive only.
-- A NULL origin means PUBLIC_URL's, which is every row written before this migration.

CREATE TABLE IF NOT EXISTS password_credentials (
  user_id         text PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  username        text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,63}$'),
  hash            text NOT NULL CHECK (hash LIKE 'scrypt$%'),
  version         bigint NOT NULL DEFAULT 1,
  must_change     boolean NOT NULL DEFAULT true,
  temp_expires_at timestamptz,
  updated_at      timestamptz NOT NULL DEFAULT now(),
  updated_by      text REFERENCES users (id) ON DELETE SET NULL
);
ALTER TABLE auth_requests  ADD COLUMN IF NOT EXISTS origin text;
ALTER TABLE auth_requests  ADD COLUMN IF NOT EXISTS password_attempts integer NOT NULL DEFAULT 0;
ALTER TABLE auth_requests  ADD COLUMN IF NOT EXISTS password_user_id text REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE auth_requests  ADD COLUMN IF NOT EXISTS password_version bigint;
ALTER TABLE auth_requests  ADD COLUMN IF NOT EXISTS password_proof_until timestamptz;
ALTER TABLE auth_codes     ADD COLUMN IF NOT EXISTS origin text;
ALTER TABLE auth_codes     ADD COLUMN IF NOT EXISTS credential_version bigint;
ALTER TABLE sessions       ADD COLUMN IF NOT EXISTS origin text;
ALTER TABLE invite_tickets ADD COLUMN IF NOT EXISTS credential_version bigint;
