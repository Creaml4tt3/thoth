-- The index for exact titles (025). Its own migration, so its own transaction: while it builds, page saves wait (reads
-- do not); every key is still NULL then, so it builds in about the time of one scan of `pages` (seconds for 100,000s
-- of pages). Not CONCURRENTLY: migrations run in a transaction, on PostgreSQL and on PGlite alike.
CREATE INDEX IF NOT EXISTS pages_title_key ON pages (workspace_id, title_key) WHERE deleted_at IS NULL;
