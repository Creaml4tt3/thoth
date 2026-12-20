import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { backfillTitleKeys } from "../src/backfill.ts";
import { startTestEnv, type TestEnv, type TestPrincipal } from "./helpers.ts";
import { createPage, uploadAttachment, uuid } from "./support.ts";

describe("search", () => {
  let env: TestEnv;
  let owner: TestPrincipal;
  let ws: string;
  const search = (query: string, extra: Record<string, unknown> = {}) => env.api(owner, "POST", `/workspaces/${ws}/search`, { json: { query, ...extra } });
  beforeAll(async () => {
    env = await startTestEnv();
    owner = await env.user("Owner");
    ws = await env.workspace("W", { members: { [owner.userId]: "owner" } });
  });
  afterAll(() => env.close());

  it("finds Thai text by substring, case-insensitively for Latin, in title and body", async () => {
    const thai = await createPage(env, owner, ws, { title: "สมุดบันทึกของฉัน", markdown: "# บันทึกประจำวัน\n\nวันนี้ไปตลาดซื้อมะม่วงและทุเรียน\n" });
    const latin = await createPage(env, owner, ws, { title: "Weekly Notes", markdown: "Remember the MILK and the Bread\n" });
    expect((await search("มะม่วง")).json.items.map((h: { pageId: string }) => h.pageId)).toEqual([thai.id]);
    expect((await search("ตลาดซื้อ")).json.items).toHaveLength(1); // mid-sentence, no word boundary
    expect((await search("สมุดบันทึก")).json.items.map((h: { pageId: string }) => h.pageId)).toEqual([thai.id]); // title
    expect((await search("milk and the bread")).json.items.map((h: { pageId: string }) => h.pageId)).toEqual([latin.id]);
    expect((await search("WEEKLY")).json.items[0].title).toBe("Weekly Notes");
    expect((await search("no such text anywhere")).json.items).toEqual([]);
    const hit = (await search("ทุเรียน")).json.items[0];
    expect(hit).toMatchObject({ pageId: thai.id, revisionId: thai.revisionId });
    expect(hit.snippet).toContain("ทุเรียน");
  });

  it("treats LIKE wildcards literally", async () => {
    await createPage(env, owner, ws, { title: "pct", markdown: "discount 100% off, snake_case here" });
    await createPage(env, owner, ws, { title: "other", markdown: "plain text without those characters" });
    expect((await search("100%")).json.items).toHaveLength(1);
    expect((await search("snake_case")).json.items).toHaveLength(1);
    expect((await search("%")).json.items).toHaveLength(1);
    expect((await search("_")).json.items).toHaveLength(1); // only snake_case contains "_"
    expect((await search("a\\b")).json.items).toEqual([]);
  });

  it("searches only current revisions and never deleted pages", async () => {
    const p = await createPage(env, owner, ws, { markdown: "old-version-marker" });
    const upd = await env.api(owner, "PUT", `/workspaces/${ws}/pages/${p.id}`, { headers: { "if-match": `"${p.revisionId}"` }, json: { title: "T", markdown: "new-version-marker" } });
    expect((await search("old-version-marker")).json.items).toEqual([]);
    expect((await search("new-version-marker")).json.items[0].revisionId).toBe(upd.json.revision.id);
    await env.api(owner, "DELETE", `/workspaces/${ws}/pages/${p.id}`, { headers: { "if-match": `"${upd.json.revision.id}"` } });
    expect((await search("new-version-marker")).json.items).toEqual([]);
  });

  it("puts the page whose title is exactly the query first, also across pages", async () => {
    await createPage(env, owner, ws, { title: "Page 1", markdown: "exact-marker" });
    await createPage(env, owner, ws, { title: "Page 10", markdown: "exact-marker" }); // updated later
    const res = await search("PAGE 1");
    expect(res.json.items[0]).toMatchObject({ title: "Page 1", exact: true });
    expect(res.json.items[1].exact).toBeUndefined();
    expect((await search("page 1", { limit: 1 })).json.items[0].title).toBe("Page 1");
  });

  it("finds an exact title the substring filter misses: Unicode form, doubled spaces, tabs, NBSP, final sigma, dotted I", async () => {
    const nfc = await createPage(env, owner, ws, { title: "Café  Notes", markdown: "nothing of that phrase" });
    const nfd = await createPage(env, owner, ws, { title: "Cafe\u0301\tKeys", markdown: "nothing of that phrase" });
    const spaces = await createPage(env, owner, ws, { title: "Tab\tand\u00a0Space", markdown: "x" });
    const sigma = await createPage(env, owner, ws, { title: "ΟΣ", markdown: "x" });
    const dotted = await createPage(env, owner, ws, { title: "İstanbul", markdown: "x" });
    for (const [query, page] of [["cafe\u0301 notes", nfc], ["CAFÉ KEYS", nfd], ["tab and space", spaces], ["ος", sigma], ["i\u0307stanbul", dotted]] as const) {
      const items = (await search(query)).json.items;
      expect(items[0], query).toMatchObject({ pageId: page.id, exact: true });
      expect(items.filter((h: { exact?: boolean }) => h.exact), query).toHaveLength(1);
    }
  });

  it("stores each page's title key on every write, and the exact lookup can use its index", async () => {
    const p = await createPage(env, owner, ws, { title: "Key  Café", markdown: "k" });
    const key = async () => (await env.db.query<{ title_key: string | null }>("SELECT title_key FROM pages WHERE id = $1", [p.id])).rows[0]!.title_key;
    expect(await key()).toBe("key café");
    await env.api(owner, "PUT", `/workspaces/${ws}/pages/${p.id}`, { headers: { "if-match": `"${p.revisionId}"` }, json: { title: "Renamed\tKEY", markdown: "k" } });
    expect(await key()).toBe("renamed key");
    const plan = await env.db.tx(async (t) => {
      await t.query("SET LOCAL enable_seqscan = off");
      return (await t.query("EXPLAIN SELECT id FROM pages p WHERE p.workspace_id = $1 AND p.deleted_at IS NULL AND (p.title_key = $2 OR p.title_key IS NULL)", [ws, "renamed key"])).rows;
    });
    expect(JSON.stringify(plan)).toContain("pages_title_key");
  });

  it("finds exact titles of pages written before title keys, and backfill-title-keys fills them in", async () => {
    const old = await createPage(env, owner, ws, { title: "Legacy  Title", markdown: "nothing" });
    const renamed = await createPage(env, owner, ws, { title: "Before", markdown: "nothing" });
    await env.db.query("UPDATE pages SET title_key = NULL WHERE id = ANY($1::uuid[])", [[old.id, renamed.id]]);
    expect((await search("LEGACY TITLE")).json.items[0]).toMatchObject({ pageId: old.id, exact: true });

    const result = await backfillTitleKeys(env.db, { batchSize: 1 });
    expect(result.pages).toEqual({ scanned: 2, updated: 2 });
    const keys = Object.fromEntries((await env.db.query<{ id: string; title_key: string }>("SELECT id, title_key FROM pages WHERE id = ANY($1::uuid[])", [[old.id, renamed.id]])).rows.map((r) => [r.id, r.title_key]));
    expect(keys).toEqual({ [old.id]: "legacy title", [renamed.id]: "before" });
    expect(await backfillTitleKeys(env.db)).toEqual({ pages: { scanned: 0, updated: 0 } });
    expect((await search("legacy title")).json.items[0]).toMatchObject({ pageId: old.id, exact: true });
    await expect(backfillTitleKeys(env.db, { batchSize: 0 })).rejects.toThrow(/batch size/);
  });

  it("a rename by an older server build, which leaves the key alone, clears it so search still finds the new title", async () => {
    const p = await createPage(env, owner, ws, { title: "Before", markdown: "nothing" });
    // What a build without title keys writes: the title (row and revision), never title_key.
    await env.db.tx(async (t) => {
      await t.query("INSERT INTO page_revisions (id, workspace_id, page_id, rev_no, parent_revision_id, created_at, title, markdown, size, content_hash) VALUES ('rev_old_build', $1, $2, 2, $3, now(), $4, 'nothing', 7, $5)", [ws, p.id, p.revisionId, "Renamed  Café", "0".repeat(64)]);
      await t.query("UPDATE pages SET title = $2, current_revision_id = 'rev_old_build', revision_count = 2, updated_at = now() WHERE id = $1", [p.id, "Renamed  Café"]);
    });
    expect((await env.db.query("SELECT title_key FROM pages WHERE id = $1", [p.id])).rows).toEqual([{ title_key: null }]);
    expect((await search("renamed café")).json.items[0]).toMatchObject({ pageId: p.id, exact: true });
    expect((await search("before")).json.items.filter((h: { pageId: string; exact?: boolean }) => h.exact && h.pageId === p.id)).toEqual([]);
    await backfillTitleKeys(env.db);
    expect((await env.db.query("SELECT title_key FROM pages WHERE id = $1", [p.id])).rows).toEqual([{ title_key: "renamed café" }]);
  });

  it("pages past an exact title the substring filter misses, without repeats", async () => {
    const exact = await createPage(env, owner, ws, { title: "Paging  Exact", markdown: "unrelated" });
    const other = await createPage(env, owner, ws, { title: "other", markdown: "about paging exact here" });
    const first = await search("paging exact", { limit: 1 });
    expect(first.json.items).toMatchObject([{ pageId: exact.id, exact: true }]);
    expect(first.json.nextCursor).not.toBeNull();
    const second = await search("paging exact", { limit: 1, cursor: first.json.nextCursor });
    expect(second.json.items.map((h: { pageId: string; exact?: boolean }) => [h.pageId, h.exact])).toEqual([[other.id, undefined]]);
    expect(second.json.nextCursor).toBeNull();
    // The exact title is held to the subtree like any hit.
    expect((await search("paging exact", { withinPageId: other.id })).json.items.map((h: { pageId: string }) => h.pageId)).toEqual([other.id]);
  });

  it("pages through results without repeats and limits to a subtree", async () => {
    const root = await createPage(env, owner, ws, { title: "tree-root", markdown: "paging-marker" });
    const kid = await createPage(env, owner, ws, { title: "kid", markdown: "paging-marker", parentId: root.id });
    const grandkid = await createPage(env, owner, ws, { title: "grandkid", markdown: "paging-marker", parentId: kid.id });
    await createPage(env, owner, ws, { title: "outsider", markdown: "paging-marker" });
    const seen: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const res = await search("paging-marker", { limit: 1, ...(cursor ? { cursor } : {}) });
      seen.push(...res.json.items.map((h: { pageId: string }) => h.pageId));
      cursor = res.json.nextCursor ?? undefined;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(4);
    expect(new Set(seen).size).toBe(4);
    const within = await search("paging-marker", { withinPageId: root.id });
    expect(within.json.items.map((h: { pageId: string }) => h.pageId).sort()).toEqual([root.id, kid.id, grandkid.id].sort());
    // A cursor from another query is refused.
    const first = await search("paging-marker", { limit: 1 });
    const foreign = await search("something-else", { cursor: first.json.nextCursor });
    expect([foreign.status, foreign.json.code]).toEqual([400, "cursor_invalid"]);
  });

  it("is backed by trigram indexes", async () => {
    const idx = await env.db.query("SELECT indexname FROM pg_indexes WHERE tablename = 'page_revisions' AND indexdef LIKE '%gin_trgm_ops%'");
    expect(idx.rows.map((r) => r.indexname).sort()).toEqual(["page_revisions_markdown_trgm", "page_revisions_title_trgm"]);
  });
});

describe("attachments", () => {
  let env: TestEnv;
  let owner: TestPrincipal;
  let ws: string;
  beforeAll(async () => {
    env = await startTestEnv({ configure: (c) => void (c.maxAttachmentBytes = 2048) });
    owner = await env.user("Owner");
    ws = await env.workspace("W", { members: { [owner.userId]: "owner" } });
  });
  afterAll(() => env.close());

  it("stores bytes content-addressed, serves them back safely, and records a feed entry", async () => {
    const bytes = Buffer.from([0, 1, 2, 250, 255, 10, 13]);
    const up = await env.api(owner, "POST", `/workspaces/${ws}/attachments`, { headers: { "content-type": "image/png" }, body: bytes, query: { fileName: "pic ไทย.png" } });
    expect(up.status).toBe(201);
    expect(up.json).toMatchObject({ workspaceId: ws, size: 7, mimeType: "image/png", fileName: "pic ไทย.png" });
    const down = await env.api(owner, "GET", `/workspaces/${ws}/attachments/${up.json.id}`);
    expect(down.bytes.equals(bytes)).toBe(true);
    expect(down.headers.get("content-type")).toBe("image/png");
    expect(down.headers.get("x-content-type-options")).toBe("nosniff");
    expect(down.headers.get("content-disposition")).toBe("attachment");
    expect(down.headers.get("content-security-policy")).toContain("sandbox");
    const again = await uploadAttachment(env, owner, ws, bytes);
    expect((await env.db.query("SELECT DISTINCT hash FROM attachments WHERE workspace_id = $1", [ws])).rowCount).toBe(1); // stored once
    expect(again).not.toBe(up.json.id);
    const feed = (await env.api(owner, "GET", `/workspaces/${ws}/changes`)).json.entries;
    expect(feed.filter((e: { kind: string }) => e.kind === "attachment.created")).toHaveLength(2);
  });

  it("enforces limits and content types", async () => {
    const big = await env.api(owner, "POST", `/workspaces/${ws}/attachments`, { headers: { "content-type": "text/plain" }, body: Buffer.alloc(2049, 1) });
    expect([big.status, big.json.code]).toEqual([413, "payload_too_large"]);
    const noType = await env.api(owner, "POST", `/workspaces/${ws}/attachments`, { headers: { "content-type": "not a media type" }, body: "x" });
    expect([noType.status, noType.json.code]).toEqual([415, "unsupported_media_type"]);
    const empty = await env.api(owner, "POST", `/workspaces/${ws}/attachments`, { headers: { "content-type": "text/plain" }, body: "" });
    expect([empty.status, empty.json.code]).toEqual([400, "validation_failed"]);
    expect((await env.api(owner, "GET", `/workspaces/${ws}/attachments/not-a-uuid`)).json.code).toBe("validation_failed");
    expect((await env.api(owner, "GET", `/workspaces/${ws}/attachments/${uuid()}`)).json.code).toBe("not_found");
  });

  it("a transfer may reference attachments uploaded to the workspace", async () => {
    const attachmentId = await uploadAttachment(env, owner, ws);
    const operationId = uuid();
    const res = await env.api(owner, "POST", `/workspaces/${ws}/transfers`, { headers: { "idempotency-key": operationId }, json: { operationId, direction: "to_workspace", mode: "copy", pages: [{ sourceId: "s", pageId: uuid(), parentId: null, title: "t", markdown: "m" }], attachmentIds: [attachmentId] } });
    expect(res.status).toBe(201);
  });
});
