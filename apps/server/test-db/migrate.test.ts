import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { createDatabase } from "../src/db.ts";
import { MIGRATIONS_DIR, migrate } from "../src/migrate.ts";
import { createTestDatabase } from "./helpers.ts";

describe("migration runner", () => {
  const cleanup: (() => Promise<void>)[] = [];
  afterAll(async () => {
    for (const fn of cleanup.reverse()) await fn();
  });
  const fresh = async () => {
    const database = await createTestDatabase();
    const pool = createDatabase(database.url, { max: 5 });
    cleanup.push(async () => {
      await pool.close();
      await database.drop();
    });
    return pool;
  };

  it("applies the shipped migrations once, in order, and records them", async () => {
    const pool = await fresh();
    const first = await migrate(pool);
    expect(first.applied).toEqual(["001_core.sql", "002_idempotency.sql", "003_attachments_transfers_audit.sql", "004_search.sql", "005_change_notify.sql", "006_trial_mode.sql", "007_sign_in.sql", "008_page_position.sql", "009_page_kind.sql", "010_share_links.sql", "011_invites.sql", "012_workspace_deletion.sql", "013_feedback.sql", "014_feedback_diagnostics.sql", "015_teams.sql", "016_trash.sql", "017_presence.sql", "018_page_tags.sql", "019_team_memory.sql", "020_deleted_accounts.sql", "021_server_settings.sql", "022_server_admin.sql", "023_admin_page.sql", "024_password_signin.sql", "025_page_title_key.sql", "026_page_title_key_index.sql"]);
    const again = await migrate(pool);
    expect(again).toEqual({ applied: [], alreadyApplied: 26 });
    const rows = (await pool.query("SELECT name FROM schema_migrations ORDER BY name")).rows;
    expect(rows).toHaveLength(26);
  });

  it("several instances starting together apply each migration exactly once", async () => {
    const pool = await fresh();
    const results = await Promise.all(Array.from({ length: 4 }, () => migrate(pool)));
    expect(results.flatMap((r) => r.applied)).toHaveLength(26);
  });

  it("024 upgrades a populated 023 database: old rows get a NULL origin, and the new table checks its rows", async () => {
    const pool = await fresh();
    const dir = await mkdtemp(join(tmpdir(), "thoth-mig-023-"));
    cleanup.push(() => rm(dir, { recursive: true, force: true }));
    for (const name of (await readdir(MIGRATIONS_DIR)).filter((n) => n.endsWith(".sql") && n < "024")) await copyFile(join(MIGRATIONS_DIR, name), join(dir, name));
    expect((await migrate(pool, dir)).applied).toHaveLength(23);
    await pool.query("INSERT INTO users (id, display_name) VALUES ('usr_old', 'Old')");
    await pool.query("INSERT INTO sessions (id, user_id, client_id, provider, expires_at) VALUES ('ses_old', 'usr_old', 'thoth-desktop', 'github', now() + interval '1 day')");
    await pool.query("INSERT INTO auth_codes (code_hash, user_id, client_id, redirect_uri, code_challenge, provider, expires_at) VALUES (repeat('c', 64), 'usr_old', 'thoth-desktop', 'http://127.0.0.1:1/callback', 'x', 'github', now() + interval '1 minute')");
    expect((await migrate(pool)).applied).toEqual(["024_password_signin.sql", "025_page_title_key.sql", "026_page_title_key_index.sql"]);
    expect((await pool.query("SELECT origin FROM sessions WHERE id = 'ses_old'")).rows[0]!.origin).toBeNull();
    expect((await pool.query("SELECT origin, credential_version FROM auth_codes WHERE code_hash = repeat('c', 64)")).rows[0]).toEqual({ origin: null, credential_version: null });
    const insert = (username: string, hash: string) => pool.query("INSERT INTO password_credentials (user_id, username, hash) VALUES ('usr_old', $1, $2)", [username, hash]);
    await expect(insert("Bad", "scrypt$x")).rejects.toMatchObject({ code: "23514" });
    await expect(insert("old", "md5$x")).rejects.toMatchObject({ code: "23514" });
    await insert("old", "scrypt$x");
    expect((await pool.query("SELECT version::int AS version, must_change, temp_expires_at FROM password_credentials")).rows[0]).toEqual({ version: 1, must_change: true, temp_expires_at: null });
  });

  it("rolls a failing migration back completely and reports it; a modified applied migration is an error", async () => {
    const pool = await fresh();
    const dir = await mkdtemp(join(tmpdir(), "thoth-mig-"));
    cleanup.push(() => rm(dir, { recursive: true, force: true }));
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, "001_ok.sql"), "CREATE TABLE a (id int);");
    await writeFile(join(dir, "002_bad.sql"), "CREATE TABLE b (id int); SELECT * FROM does_not_exist;");
    await expect(migrate(pool, dir)).rejects.toThrow(/002_bad.sql failed/);
    expect((await pool.query("SELECT to_regclass('b') AS t")).rows[0]!.t).toBeNull();
    expect((await pool.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name)).toEqual(["001_ok.sql"]);
    await writeFile(join(dir, "001_ok.sql"), "CREATE TABLE a (id int, extra int);");
    await writeFile(join(dir, "002_bad.sql"), "CREATE TABLE b (id int);");
    await expect(migrate(pool, dir)).rejects.toThrow(/001_ok.sql was modified/);
  });
});
