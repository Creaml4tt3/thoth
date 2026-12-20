-- Page title key (0.19.0 search): the title as the exact-title match compares it (`titleKey` in src/pages.ts: NFC, lower
-- case, trimmed, runs of white space as one space), derived by the server on every write so that search finds a page
-- whose title is exactly the query through an index instead of reading every title in the workspace.
--
-- Additive and nullable only, so it is safe to apply to a live database while an older server build runs: older builds
-- never read the column (and leave it NULL on the pages they write). NULL means "not derived yet": search still finds
-- such a page by reading its title, only more slowly. SQL's lower() is not JavaScript's, so this migration cannot fill
-- the column. After it, run `node src/cli.ts backfill-title-keys` once (direct URL, safe to repeat and to run while the
-- server is serving).
ALTER TABLE pages ADD COLUMN IF NOT EXISTS title_key text;
CREATE INDEX IF NOT EXISTS pages_title_key ON pages (workspace_id, title_key) WHERE deleted_at IS NULL;
