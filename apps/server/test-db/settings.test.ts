import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.ts";
import { SETTINGS_REFRESH_MS, Settings } from "../src/settings.ts";
import { startTestEnv, type TestEnv, type TestPrincipal } from "./helpers.ts";
import { createPage, uuid } from "./support.ts";

const quiet = { info: () => undefined, warn: () => undefined, error: () => undefined };

/** ADR-0065 rules 8 to 12: stored settings, on PostgreSQL and on PGlite (THOTH_TEST_DB=pglite). */
describe("stored settings", () => {
  let env: TestEnv;
  let owner: TestPrincipal;
  let ws: string;
  const settings = () => env.server.deps.settings;
  const limits = async () => (await env.api(null, "GET", "/capabilities")).json;

  beforeAll(async () => {
    env = await startTestEnv({ env: { MAX_PAGES_PER_WORKSPACE: "5", MAX_ATTACHMENT_BYTES: "2048", MAX_TRANSFER_BYTES: "33554432" } });
    owner = await env.user("Owner");
    ws = await env.workspace("W", { members: { [owner.userId]: "owner" } });
  });
  afterEach(async () => {
    await env.db.query("DELETE FROM server_settings");
    await settings().load();
  });
  afterAll(() => env.close());

  it("with no saved row the server is exactly what its environment says", async () => {
    const fromEnv = loadConfig({ DATABASE_URL: env.databaseUrl, BLOB_DIR: env.blobDir, HOST: "127.0.0.1", PORT: "0", LOG_LEVEL: "silent", PASSWORD_SIGNIN: "off", MAX_PAGES_PER_WORKSPACE: "5", MAX_ATTACHMENT_BYTES: "2048", MAX_TRANSFER_BYTES: "33554432" });
    await settings().load();
    expect({ ...env.config, port: 0 }).toEqual({ ...fromEnv, port: 0 });
  });

  it("a saved value wins over the environment, applies without a restart, and reset brings the environment's back", async () => {
    await settings().save("MAX_PAGES_PER_WORKSPACE", "1", owner.userId);
    expect((await limits()).limits.maxPagesPerWorkspace).toBe(1);
    const { rows } = await env.db.query<{ value: unknown; updated_by: string }>("SELECT value, updated_by FROM server_settings WHERE key = 'MAX_PAGES_PER_WORKSPACE'");
    expect(rows).toEqual([{ value: "1", updated_by: owner.userId }]);
    const other = await env.workspace("Small", { members: { [owner.userId]: "owner" } });
    await createPage(env, owner, other);
    const res = await env.api(owner, "PUT", `/workspaces/${other}/pages/${uuid()}`, { headers: { "if-none-match": "*" }, json: { title: "Two", markdown: "x" } });
    expect([res.status, res.json.quota, res.json.limit]).toEqual([409, "pagesPerWorkspace", 1]);

    await settings().save("MAX_PAGES_PER_WORKSPACE", "unlimited");
    expect((await limits()).limits.maxPagesPerWorkspace).toBeUndefined();
    await settings().reset("MAX_PAGES_PER_WORKSPACE");
    expect((await limits()).limits.maxPagesPerWorkspace).toBe(5);
    expect((await env.db.query("SELECT key FROM server_settings")).rows).toEqual([]);
  });

  it("a bad value is refused with the variable's own rule and stores nothing; environment-only keys cannot be saved", async () => {
    await expect(settings().save("MAX_PAGES_PER_WORKSPACE", "0")).rejects.toThrow(new ConfigError('MAX_PAGES_PER_WORKSPACE must be an integer between 1 and 100000000, or "unlimited"'));
    await expect(settings().save("PUBLIC_SHARE", "maybe")).rejects.toThrow(/PUBLIC_SHARE must be one of on, off/);
    // Checked together with the other values: a transfer limit below the Markdown limit is refused.
    await expect(settings().save("MAX_TRANSFER_BYTES", "2048")).rejects.toThrow(/MAX_TRANSFER_BYTES must be an integer between 1048576/);
    for (const key of ["DATABASE_URL", "CRON_SECRET", "THOTH_PROFILE", "ADMIN_PAGE"]) await expect(settings().save(key, "x")).rejects.toThrow(`${key} is not a stored setting`);
    expect((await env.db.query("SELECT key FROM server_settings")).rows).toEqual([]);
  });

  it("a pair saved in any order holds after a reload: a Markdown limit above the environment's transfer limit, with a transfer limit above it", async () => {
    // Keys load in name order (MAX_MARKDOWN_BYTES before MAX_TRANSFER_BYTES); alone, the Markdown value fails against
    // the environment's transfer limit, but together they are valid.
    await settings().save("MAX_TRANSFER_BYTES", String(64 * 1048576));
    await settings().save("MAX_MARKDOWN_BYTES", String(48 * 1048576));
    await settings().load();
    expect([env.config.maxMarkdownBytes, env.config.maxTransferBytes]).toEqual([48 * 1048576, 64 * 1048576]);
    expect([...settings().saved.keys()].sort()).toEqual(["MAX_MARKDOWN_BYTES", "MAX_TRANSFER_BYTES"]);
  });

  it("a size limit follows the saved value both ways: raised above the start value and lowered below it", async () => {
    const upload = (n: number) => env.api(owner, "POST", `/workspaces/${ws}/attachments`, { headers: { "content-type": "application/octet-stream" }, body: Buffer.alloc(n, n % 251) });
    expect((await upload(4000)).status).toBe(413);
    await settings().save("MAX_ATTACHMENT_BYTES", "8192");
    expect((await limits()).limits.maxAttachmentBytes).toBe(8192);
    expect((await upload(4000)).status).toBe(201);
    await settings().save("MAX_ATTACHMENT_BYTES", "1024");
    const refused = await upload(1500);
    expect([refused.status, refused.json.code]).toEqual([413, "payload_too_large"]);
    expect((await upload(1000)).status).toBe(201);
  });

  it("a switch turns its feature off and on without a restart", async () => {
    const page = await createPage(env, owner, ws, { title: "Shared" });
    await settings().save("PUBLIC_SHARE", "off");
    expect((await limits()).capabilities).not.toContain("public-share");
    const res = await env.api(owner, "POST", `/workspaces/${ws}/pages/${page.id}/share-links`, { json: {} });
    expect([res.status, res.json.code]).toEqual([501, "capability_not_supported"]);
    await settings().reset("PUBLIC_SHARE");
    expect((await limits()).capabilities).toContain("public-share");
    expect((await env.api(owner, "POST", `/workspaces/${ws}/pages/${page.id}/share-links`, { json: {} })).status).toBe(201);
  });

  it("stores the invite rate limits, which are off by default (ADR-0065 rule 12)", async () => {
    expect(env.config.invite.opensPerIp).toBeUndefined();
    await settings().save("INVITE_OPENS_PER_IP", "60");
    expect(env.config.invite).toEqual({ maxLinksPerWorkspace: undefined, opensPerIp: 60, acceptsPerIp: undefined });
  });

  it("another instance sees a save within 30 s, and a row that no longer parses is skipped instead of stopping the server", async () => {
    let now = 1_000_000;
    const config = loadConfig({ DATABASE_URL: env.databaseUrl, LOG_LEVEL: "silent" });
    const warnings: unknown[] = [];
    const second = new Settings(config, env.db, { ...quiet, warn: (o) => void warnings.push(o) }, { now: () => now });
    await second.fresh();
    await settings().save("MAX_ACCOUNTS", "7");
    now += SETTINGS_REFRESH_MS - 1;
    await second.fresh();
    expect(config.maxAccounts).toBeUndefined();
    now += 1;
    await second.fresh();
    expect(config.maxAccounts).toBe(7);

    await env.db.query(`INSERT INTO server_settings (key, value) VALUES ('MAX_MEMBERS_PER_WORKSPACE', '"lots"')`);
    await second.load();
    expect([config.maxAccounts, config.maxMembersPerWorkspace]).toEqual([7, undefined]);
    expect(warnings).toEqual([expect.objectContaining({ setting: "MAX_MEMBERS_PER_WORKSPACE" })]);
  });
});

describe("stored settings on the trial profile", () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await startTestEnv({ env: { THOTH_PROFILE: "trial", EVENTS: "off" } });
  });
  afterAll(() => env.close());

  it("keeps every trial limit without a row, a saved value wins, and reset brings the trial default back", async () => {
    const s = env.server.deps.settings;
    expect([env.config.maxPagesPerWorkspace, env.config.invite.opensPerIp, env.config.invite.acceptsPerIp]).toEqual([200, 60, 20]);
    await s.save("MAX_PAGES_PER_WORKSPACE", "unlimited");
    expect(env.config.maxPagesPerWorkspace).toBeUndefined();
    await s.reset("MAX_PAGES_PER_WORKSPACE");
    expect(env.config.maxPagesPerWorkspace).toBe(200);
  });
});
