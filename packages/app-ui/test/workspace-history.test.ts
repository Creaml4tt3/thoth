// History of a workspace page (ADR-0059, spec §3): the server's revisions, named by member, 50 at a time; Restore as a
// PUT with If-Match of the current revision through the page session; a 412 is a conflict; a folder version is refused.
import { describe, expect, it } from "vitest";
import { newStableId, sha256Hex } from "@thoth/domain";
import { problem } from "@thoth/workspace-protocol";
import { WorkspaceClient, type SendRequest, type SendResponse } from "@thoth/workspace-client";
import { createPageSession, type EditorBridge } from "../src/editor/page-session.ts";
import { workspacePageStore } from "../src/workspace/workspace-store.ts";
import { workspaceHistorySource } from "../src/history/workspace-source.ts";
import { en } from "../src/strings/en.ts";

const PAGE = newStableId();
const at = (m: number) => new Date(Date.UTC(2026, 11, 1, 9, m)).toISOString();
const hex = (seed: string) => sha256Hex(seed);
const rev = (id: string, author: string | null, hash: string, m: number) => ({ id, pageId: PAGE, parentId: null, createdAt: at(m), authorId: author, title: "Plan", size: 7, contentHash: hex(hash) });
const resource = (id: string, markdown: string) => ({
  id: PAGE,
  markdown,
  revision: rev(id, "me", "h", 0),
  metadata: { workspaceId: "ws1", parentId: null, title: "Plan", createdAt: at(0), createdBy: "me", updatedAt: at(0), updatedBy: "me" },
});
const ok = (body: unknown, status = 200): SendResponse => ({ status, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** A server with one page: its revisions (newest first), the Markdown of each, and conditional writes. */
function server(markdown: Record<string, string>, revisions: ReturnType<typeof rev>[]) {
  const requests: SendRequest[] = [];
  let head = revisions[0]!.id;
  const send = async (req: SendRequest): Promise<SendResponse> => {
    requests.push(req);
    if (req.path.endsWith("/revisions")) {
      const from = req.query?.["cursor"] ? Number(req.query["cursor"]) : 0;
      const size = Number(req.query?.["limit"] ?? 50);
      const items = revisions.slice(from, from + size);
      return ok({ items, nextCursor: from + size < revisions.length ? String(from + size) : null });
    }
    if (req.path.endsWith("/members")) return ok({ items: [{ userId: "u2", displayName: "Mali", role: "editor", joinedAt: at(0) }], nextCursor: null });
    if (req.method === "GET") return ok(resource(req.query?.["revision"] ?? head, markdown[req.query?.["revision"] ?? head]!));
    if (req.method === "PUT") {
      if (req.headers?.["if-match"] !== `"${head}"`) return { status: 412, headers: { "content-type": "application/problem+json" }, body: JSON.stringify({ ...problem("revision_conflict"), currentRevision: rev(head, "u2", "h", 9) }) };
      const body = JSON.parse(new TextDecoder().decode(req.body)) as { markdown: string };
      head = `r${revisions.length + 1}`;
      markdown[head] = body.markdown;
      revisions.unshift(rev(head, "me", `hash:${body.markdown}`, 30));
      return ok(resource(head, body.markdown));
    }
    return ok({});
  };
  return { client: new WorkspaceClient(send), requests, moveHead: (id: string, text: string) => ((head = id), (markdown[id] = text)) };
}

async function setup(s: ReturnType<typeof server>, options: { retentionDays?: number } = {}) {
  const store = workspacePageStore({ client: s.client, workspace: "ws1", page: PAGE, role: "editor", onSaved: () => undefined });
  const ed: EditorBridge & { text: string } = { text: "", markdown: () => ed.text, load: (t: string) => void (ed.text = t), setEditable: () => undefined };
  const session = createPageSession({ store, editor: ed, autosaveMs: 0, now: () => new Date(0), onWritten: () => undefined });
  await session.open();
  const source = workspaceHistorySource({ client: s.client, workspace: "ws1", page: PAGE, session, nameOf: (id) => (id === "u3" ? "Somchai" : null), me: "me", strings: en.history, ...options });
  return { source, session, ed };
}

describe("workspaceHistorySource", () => {
  it("lists revisions newest first with who wrote them: you, a member, a former member", async () => {
    const s = server({ r3: "# Plan\n\nC\n", r2: "# Plan\n\nB\n", r1: "# Plan\n" }, [rev("r3", "me", "c", 3), rev("r2", "u2", "b", 2), rev("r1", "u9", "a", 1), rev("r0", "u3", "z", 0)]);
    const { source } = await setup(s, { retentionDays: 30 });
    const first = await source.list();
    expect(first.entries.map((e) => [e.id, e.label, e.current])).toEqual([
      ["r3", "You", true],
      ["r2", "Mali", false],
      ["r1", "A former member", false],
      ["r0", "Somchai", false],
    ]);
    expect(first.retentionDays).toBe(30);
    expect(await source.read("r2")).toBe("# Plan\n\nB\n");
  });

  it("pages 50 at a time with the server's cursor", async () => {
    const many = Array.from({ length: 60 }, (_, i) => rev(`r${60 - i}`, "me", `h${i}`, i));
    const s = server({ r60: "# Plan\n" }, many);
    const { source } = await setup(s);
    const first = await source.list();
    expect(first.entries).toHaveLength(50);
    expect(s.requests.find((r) => r.path.endsWith("/revisions"))!.query).toEqual({ limit: "50" });
    const older = await source.list(first.next!);
    expect(older.entries).toHaveLength(10);
    expect(older.entries.some((e) => e.current)).toBe(false);
    expect(older.next).toBeNull();
  });

  it("restores as a PUT with If-Match of the current revision and the old Markdown, leaving the page where it is", async () => {
    const s = server({ r2: "# Plan\n\nNew\n", r1: "# Plan\n\nOld\n" }, [rev("r2", "me", "b", 2), rev("r1", "u2", "a", 1)]);
    const { source, ed } = await setup(s);
    const [, old] = (await source.list()).entries;
    expect(await source.restore(old!, await source.read("r1"))).toEqual({ replaced: "# Plan\n\nNew\n" });
    const put = s.requests.find((r) => r.method === "PUT")!;
    expect(put.headers?.["if-match"]).toBe('"r2"');
    expect(JSON.parse(new TextDecoder().decode(put.body))).toEqual({ title: "Plan", markdown: "# Plan\n\nOld\n" });
    expect(ed.text).toBe("# Plan\n\nOld\n");
  });

  it("is a conflict when the server has a newer revision (412): nothing is written", async () => {
    const s = server({ r2: "# Plan\n\nNew\n", r1: "# Plan\n\nOld\n" }, [rev("r2", "me", "b", 2), rev("r1", "u2", "a", 1)]);
    const { source } = await setup(s);
    s.moveHead("r5", "# Plan\n\nSomeone else\n");
    const [, old] = (await source.list()).entries;
    expect(await source.restore(old!, "# Plan\n\nOld\n")).toBe("conflict");
  });

  it("refuses a version of the other kind", async () => {
    const s = server({ r2: "# Plan\n", r1: "---\nthoth_kind: folder\n---\n# Plan\n" }, [rev("r2", "me", "b", 2), rev("r1", "me", "a", 1)]);
    const { source } = await setup(s);
    const [, old] = (await source.list()).entries;
    expect(await source.restore(old!, await source.read("r1"))).toEqual({ refused: "This version was a folder, so it can't replace a page." });
    expect(s.requests.some((r) => r.method === "PUT")).toBe(false);
  });
});
