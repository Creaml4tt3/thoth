-- Page title key (0.19.0 search): the title as the exact-title match compares it (`titleKey` in src/pages.ts: NFC, lower
-- case, trimmed, runs of white space as one space), derived by the server on every write so that search finds a page
-- whose title is exactly the query through an index (026) instead of reading every title in the workspace.
--
-- Additive and nullable only, so it is safe to apply to a live database while an older server build runs. NULL means
-- "not derived yet": search still finds such a page by reading its title, only more slowly. An older build never writes
-- the column, so a rename by it would leave a stale key that hides the new title: the trigger clears the key whenever a
-- statement changes the title without changing the key. (A newer build's case-only rename, whose key is unchanged, is
-- cleared too: still found, more slowly, until the next backfill.) SQL's lower() is not JavaScript's, so this migration
-- cannot fill the column. After it, run `node src/cli.ts backfill-title-keys` once, and once more after the last older
-- instance stops (direct URL, safe to repeat and to run while the server is serving).
ALTER TABLE pages ADD COLUMN IF NOT EXISTS title_key text;

CREATE OR REPLACE FUNCTION thoth_title_key_stale() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.title IS DISTINCT FROM OLD.title AND NEW.title_key IS NOT DISTINCT FROM OLD.title_key THEN
    NEW.title_key := NULL;
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS pages_title_key_stale ON pages;
CREATE TRIGGER pages_title_key_stale BEFORE UPDATE OF title ON pages FOR EACH ROW EXECUTE FUNCTION thoth_title_key_stale();
