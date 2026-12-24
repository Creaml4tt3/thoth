import { chmod, truncate, mkdtemp, readFile, rename, rm, stat, symlink, utimes, writeFile, mkdir, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isStableId, newStableId, provisionalPageId, sha256Hex } from "@thoth/domain";
import { LinkResolver, NotEditableError } from "@thoth/content";
import { claimOwner, ConflictError, entryNameProblem, JOURNAL_DIR, journalTempPath, parseOne, safePageName, TEMP_DIR, Vault, type ParsePool, type SqlDriver } from "../src/index.ts";
import { NodeSqlDriver, NodeVaultFs, openNodeVault } from "../src/node/index.ts";

let root: string;
let vault: Vault;

async function put(path: string, content: string) {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), content);
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "thoth-vault-"));
  await put("Inbox/Welcome.md", "# Welcome\n\nStart at [[Overview]] and see ![[diagram.svg]].\n");
  await put("Projects/Thoth/Overview.md", "---\naliases: [Home]\ntags: [thoth]\nplugin_x: keep\n---\n# Overview\n\nRead [the architecture](Architecture.md).\n");
  await put("Projects/Thoth/Architecture.md", "# Architecture\n\nBack to [[Home]]. Missing [[Nowhere]].\n");
  await put("Assets/diagram.svg", "<svg xmlns='http://www.w3.org/2000/svg'/>");
  await put("บันทึก/การประชุม 🚀.md", "ประชุมเรื่องสถาปัตยกรรมระบบ [[Welcome]]\n");
  ({ vault } = await openNodeVault(root));
});

afterEach(async () => {
  await vault.close();
  await rm(root, { recursive: true, force: true });
});

describe("Vault indexing", () => {
  it("creates the .thoth layout without touching user files", async () => {
    const entries = await readdir(join(root, ".thoth"));
    expect(entries).toEqual(expect.arrayContaining(["config.json", "index.sqlite", "operations", "manifests"]));
    // Indexing alone must not inject frontmatter (ADR-003).
    expect(await readFile(join(root, "Inbox/Welcome.md"), "utf8")).toBe("# Welcome\n\nStart at [[Overview]] and see ![[diagram.svg]].\n");
  });

  it("indexes pages, attachments, aliases and tags", async () => {
    const pages = await vault.listPages();
    expect(pages.map((p) => p.path)).toEqual([
      "Inbox/Welcome.md",
      "Projects/Thoth/Architecture.md",
      "Projects/Thoth/Overview.md",
      "บันทึก/การประชุม 🚀.md",
    ]);
    const overview = pages.find((p) => p.title === "Overview")!;
    expect(overview.aliases).toEqual(["Home"]);
    expect(overview.tags).toEqual(["thoth"]);
    expect(overview.id).toMatch(/^local:/);
    expect((await vault.listAttachments()).map((a) => [a.path, a.mimeType])).toEqual([["Assets/diagram.svg", "image/svg+xml"]]);
  });

  it("resolves links and computes backlinks via path, basename, and alias", async () => {
    expect((await vault.backlinks("Projects/Thoth/Overview.md")).map((b) => b.sourcePath)).toEqual([
      "Inbox/Welcome.md",
      "Projects/Thoth/Architecture.md",
    ]);
    expect((await vault.backlinks("Assets/diagram.svg")).map((b) => b.syntax)).toEqual(["embed"]);
    expect(await vault.unresolvedLinks()).toEqual([
      { sourcePath: "Projects/Thoth/Architecture.md", target: "Nowhere", resolution: "unresolved", line: 3 },
    ]);
    const graph = await vault.graph();
    expect(graph.links.length).toBe(4);
  });

  it("searches with FTS5 including diacritics and Thai substrings", async () => {
    expect((await vault.search("architecture")).map((h) => h.path)).toContain("Projects/Thoth/Architecture.md");
    expect((await vault.search("Home")).map((h) => h.path)).toContain("Projects/Thoth/Overview.md");
    expect((await vault.search("สถาปัตย")).map((h) => h.path)).toEqual(["บันทึก/การประชุม 🚀.md"]);
    // FTS syntax in user input is treated as text, not operators.
    await expect(vault.search('"unbalanced OR NEAR(')).resolves.toBeInstanceOf(Array);
  });

  it("detects external edits, additions, and deletions on reconcile", async () => {
    await put("Inbox/New.md", "# New\n[[Architecture]]\n");
    await put("Projects/Thoth/Architecture.md", "# Architecture v2\n\nNow mentions zebra.\n");
    const future = new Date(Date.now() + 5000);
    await utimes(join(root, "Projects/Thoth/Architecture.md"), future, future);
    await rm(join(root, "Inbox/Welcome.md"));
    const report = await vault.reconcile();
    expect(report.added).toEqual(["Inbox/New.md"]);
    expect(report.updated).toEqual(["Projects/Thoth/Architecture.md"]);
    expect(report.removed).toEqual(["Inbox/Welcome.md"]);
    expect((await vault.search("zebra")).length).toBe(1);
    expect((await vault.backlinks("Projects/Thoth/Architecture.md")).map((b) => b.sourcePath)).toEqual([
      "Inbox/New.md",
      "Projects/Thoth/Overview.md",
    ]);
  });

  it("rebuilds an identical index after the database is deleted", async () => {
    const before = await vault.listPages();
    const backlinksBefore = await vault.backlinks("Projects/Thoth/Overview.md");
    await vault.close();
    await rm(join(root, ".thoth/index.sqlite"));
    await rm(join(root, ".thoth/index.sqlite-wal"), { force: true });
    await rm(join(root, ".thoth/index.sqlite-shm"), { force: true });
    ({ vault } = await openNodeVault(root));
    expect((await vault.listPages()).map(({ mtimeMs: _, ...p }) => p)).toEqual(before.map(({ mtimeMs: _, ...p }) => p));
    expect(await vault.backlinks("Projects/Thoth/Overview.md")).toEqual(backlinksBefore);
  });

  it("does not follow symlinks out of the vault", async () => {
    const outside = await mkdtemp(join(tmpdir(), "thoth-outside-"));
    await writeFile(join(outside, "secret.md"), "secret");
    await symlink(outside, join(root, "linked"));
    const report = await vault.reconcile();
    expect(report.warnings).toContainEqual({ path: "linked", code: "skipped_entry", message: "symlink not followed" });
    expect((await vault.search("secret")).length).toBe(0);
    await expect(vault.writePage("linked/x.md", "x", { expectedHash: null })).rejects.toThrow(/symlink/);
    await rm(outside, { recursive: true, force: true });
  });

  it("indexes malformed frontmatter with a warning and keeps the file intact", async () => {
    const src = "---\ntitle: [unclosed\n---\nBody text\n";
    await put("Broken.md", src);
    const report = await vault.reconcile();
    expect(report.warnings.some((w) => w.path === "Broken.md" && w.code === "malformed_frontmatter")).toBe(true);
    expect(await readFile(join(root, "Broken.md"), "utf8")).toBe(src);
  });

  it("works with no network access (no fetch/socket use)", async () => {
    const original = globalThis.fetch;
    globalThis.fetch = () => {
      throw new Error("network used");
    };
    try {
      await vault.createPage("Offline.md", "# Offline\n");
      expect((await vault.search("Offline")).length).toBe(1);
    } finally {
      globalThis.fetch = original;
    }
  });
});

describe("Vault writes", () => {
  it("creates pages with a stable thoth_id and refuses to overwrite", async () => {
    const { id } = await vault.createPage("Inbox/Idea.md", "# Idea\n\nLink to [[Overview]].\n", { custom: 1 });
    expect(isStableId(id)).toBe(true);
    const page = await vault.pageByPath("Inbox/Idea.md");
    expect(page?.id).toBe(id);
    expect((await vault.backlinks("Projects/Thoth/Overview.md")).map((b) => b.sourcePath)).toContain("Inbox/Idea.md");
    await expect(vault.createPage("Inbox/Idea.md", "again")).rejects.toBeInstanceOf(ConflictError);
  });

  it("uses compare-and-swap and never silently overwrites external edits", async () => {
    const read = await vault.readPage("Inbox/Welcome.md");
    await put("Inbox/Welcome.md", "edited elsewhere\n");
    await expect(vault.writePage("Inbox/Welcome.md", "mine\n", { expectedHash: read.hash })).rejects.toBeInstanceOf(ConflictError);
    expect(await readFile(join(root, "Inbox/Welcome.md"), "utf8")).toBe("edited elsewhere\n");

    const fresh = await vault.readPage("Inbox/Welcome.md");
    const hash = await vault.writePage("Inbox/Welcome.md", "mine\n", { expectedHash: fresh.hash });
    expect(hash).toBe(sha256Hex("mine\n"));
    expect(await readFile(join(root, "Inbox/Welcome.md"), "utf8")).toBe("mine\n");
  });

  it("adopts a page by adding thoth_id while preserving unknown frontmatter", async () => {
    const id = await vault.adoptPage("Projects/Thoth/Overview.md");
    const text = await readFile(join(root, "Projects/Thoth/Overview.md"), "utf8");
    expect(text).toContain("plugin_x: keep");
    expect(text).toContain(`thoth_id: ${id}`);
    expect(text.endsWith("# Overview\n\nRead [the architecture](Architecture.md).\n")).toBe(true);
    expect((await vault.pageByPath("Projects/Thoth/Overview.md"))?.id).toBe(id);
    // Backlinks survive the identity change.
    expect((await vault.backlinks("Projects/Thoth/Overview.md")).length).toBe(2);
  });

  it("flags duplicate thoth_id values instead of rewriting files", async () => {
    const { id } = await vault.createPage("A.md", "# A\n");
    const copy = await readFile(join(root, "A.md"), "utf8");
    await put("B.md", copy);
    const report = await vault.reconcile();
    expect(report.warnings.some((w) => w.code === "duplicate_id" && w.path === "B.md")).toBe(true);
    expect((await vault.pageByPath("A.md"))?.id).toBe(id);
    expect((await vault.pageByPath("B.md"))?.id).toMatch(/^local:/);
    expect(await readFile(join(root, "B.md"), "utf8")).toBe(copy);
  });

  it("rejects unsafe paths and writes into .thoth", async () => {
    await expect(vault.writePage("../escape.md", "x", { expectedHash: null })).rejects.toThrow(/Unsafe path/);
    await expect(vault.writeFileAtomic(".thoth/config.json", new Uint8Array(), { expectedHash: null })).rejects.toThrow(/\.thoth/);
  });

  it("reads Obsidian's settings and never writes, moves, deletes or makes folders in .obsidian (ADR-0051 rule 5)", async () => {
    const settings = '{"folder":"Daily"}';
    await put(".obsidian/daily-notes.json", settings);
    expect((await vault.readPage(".obsidian/daily-notes.json")).source).toBe(settings);
    const hash = sha256Hex(new TextEncoder().encode(settings));
    await expect(vault.writeFileAtomic(".obsidian/daily-notes.json", new Uint8Array(), { expectedHash: hash })).rejects.toThrow(/\.obsidian/);
    await expect(vault.writeFileAtomic("Sub/.Obsidian/x.json", new Uint8Array(), { expectedHash: null })).rejects.toThrow(/\.obsidian/);
    await expect(vault.writePage(".OBSIDIAN/Note.md", "x", { expectedHash: null })).rejects.toThrow(/\.obsidian/);
    await expect(vault.deleteFileAtomic(".obsidian/daily-notes.json", { expectedHash: hash })).rejects.toThrow(/\.obsidian/);
    await expect(vault.move("Inbox/Welcome.md", ".obsidian/Welcome.md")).rejects.toThrow(/\.obsidian/);
    await expect(vault.move(".obsidian/daily-notes.json", "daily.json")).rejects.toThrow(/\.obsidian/);
    await expect(vault.createFolder(".obsidian/plugins")).rejects.toThrow(/\.obsidian/);
    await expect(vault.removeEmptyFolder(".obsidian")).rejects.toThrow(/\.obsidian/);
    expect(await readFile(join(root, ".obsidian/daily-notes.json"), "utf8")).toBe(settings);
  });

  it("recovers from a crash between temp write and rename without touching content", async () => {
    // Simulate a crash: a well-formed journal entry + its temp file exist, target untouched.
    const original = await readFile(join(root, "Inbox/Welcome.md"), "utf8");
    const id = newStableId();
    await writeFile(join(root, journalTempPath(id)), "half-written");
    await writeFile(
      join(root, JOURNAL_DIR, `${id}.json`),
      JSON.stringify({ id, kind: "write-file", path: "Inbox/Welcome.md", tempPath: journalTempPath(id), expectedHash: null, newHash: "x", createdAt: 1 }),
    );
    await vault.close();
    const reopened = await openNodeVault(root);
    vault = reopened.vault;
    expect(reopened.report.recoveredJournalEntries).toBe(1);
    expect(await readFile(join(root, "Inbox/Welcome.md"), "utf8")).toBe(original);
    await expect(stat(join(root, journalTempPath(id)))).rejects.toThrow();
    expect(await readdir(join(root, JOURNAL_DIR))).toEqual([]);
  });

  it("never lets a forged journal entry delete anything outside .thoth/tmp", async () => {
    const id = newStableId();
    for (const [name, tempPath] of [
      [`${id}.json`, "Projects"],
      ["evil.json", "Inbox/Welcome.md"],
      [`${newStableId()}.json`, `${TEMP_DIR}/../../Inbox`],
    ] as const) {
      await writeFile(join(root, JOURNAL_DIR, name), JSON.stringify({ id, kind: "write-file", path: "x.md", tempPath, expectedHash: null, newHash: "x", createdAt: 1 }));
    }
    await vault.close();
    const reopened = await openNodeVault(root);
    vault = reopened.vault;
    expect(reopened.report.recoveredJournalEntries).toBe(0);
    expect(reopened.report.warnings.filter((w) => w.code === "invalid_journal_entry")).toHaveLength(3);
    expect(await readFile(join(root, "Inbox/Welcome.md"), "utf8")).toContain("# Welcome");
    expect(await readdir(join(root, "Projects/Thoth"))).toEqual(["Architecture.md", "Overview.md"]);
  });
});

describe("Vault robustness", () => {
  it("opens and indexes the rest of the vault when one file is pathological or unreadable", async () => {
    await put("alias.md", "---\na: *nope\n---\nbody\n");
    await put("bomb.md", "---\na: &a [x,x,x,x,x,x,x,x,x,x]\nb: &b [*a,*a,*a,*a,*a,*a,*a,*a,*a,*a]\nc: [*b,*b,*b,*b,*b,*b,*b,*b,*b,*b]\n---\nbody\n");
    await put("locked.md", "secret");
    await chmod(join(root, "locked.md"), 0o000);
    await vault.close();
    const reopened = await openNodeVault(root);
    vault = reopened.vault;
    await chmod(join(root, "locked.md"), 0o644);
    const codes = reopened.report.warnings.map((w) => `${w.path}:${w.code}`);
    expect(codes).toEqual(expect.arrayContaining(["alias.md:malformed_frontmatter", "bomb.md:malformed_frontmatter", "locked.md:unreadable_file"]));
    expect((await vault.listPages()).map((p) => p.path)).toEqual(expect.arrayContaining(["Inbox/Welcome.md", "alias.md", "bomb.md"]));
  });

  it("refuses to edit non-UTF-8 files and preserves a BOM byte-for-byte", async () => {
    await writeFile(join(root, "latin1.md"), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
    await writeFile(join(root, "bom.md"), Buffer.from("\uFEFF# Bom\n", "utf8"));
    await vault.reconcile();
    await expect(vault.adoptPage("latin1.md")).rejects.toBeInstanceOf(NotEditableError);
    expect([...(await readFile(join(root, "latin1.md")))]).toEqual([0x63, 0x61, 0x66, 0xe9, 0x0a]);
    await vault.adoptPage("bom.md");
    const bytes = await readFile(join(root, "bom.md"));
    expect([...bytes.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(bytes.toString("utf8").endsWith("---\n# Bom\n")).toBe(true);
  });

  it("keeps duplicate thoth_id ownership stable across index rebuilds and clears fixed warnings", async () => {
    const { id } = await vault.createPage("Z.md", "# Z\n\nzebraword\n");
    await put("A.md", (await readFile(join(root, "Z.md"), "utf8")).replace("zebraword", "appleword"));
    // One settle demotes the unchanged owner Z.md and promotes A.md (same length, first by name): search rows follow.
    await vault.reconcile();
    const owner = (await vault.listPages()).find((p) => p.id === id)!.path;
    expect(owner).toBe("A.md");
    expect((await vault.search("appleword")).map((h) => h.id)).toEqual([id]);
    expect((await vault.search("zebraword")).map((h) => h.id)).toEqual([provisionalPageId("Z.md")]);
    await vault.rebuildIndex();
    expect((await vault.listPages()).find((p) => p.id === id)!.path).toBe(owner);
    expect((await vault.search("appleword")).map((h) => h.id)).toEqual([id]);
    expect((await vault.search("zebraword")).map((h) => h.id)).toEqual([provisionalPageId("Z.md")]);
    const loser = owner === "A.md" ? "Z.md" : "A.md";
    await rm(join(root, loser));
    const report = await vault.reconcile();
    expect(report.warnings.filter((w) => w.code === "duplicate_id")).toEqual([]);
  });

  it("keeps the old index when a rebuild fails, and nobody ever reads an empty one", async () => {
    const before = (await vault.listPages()).map((p) => p.path);
    expect(before).toHaveLength(4);
    // Another window on the same index, reading while this one rebuilds (ADR-0019).
    const other = new NodeSqlDriver(join(root, ".thoth", "index.sqlite"));
    const seen: number[] = [];
    const list = vault.fs.list.bind(vault.fs);
    let calls = 0;
    vi.spyOn(vault.fs, "list").mockImplementation(async (dir) => {
      seen.push(Number((await other.get<{ n: number }>("SELECT count(*) AS n FROM pages"))!.n));
      if (++calls === 3) throw new Error("The disk went away");
      return list(dir);
    });
    await expect(vault.rebuildIndex()).rejects.toThrow("The disk went away");
    vi.restoreAllMocks();
    expect(seen.every((n) => n === 4), `pages seen by the other window: ${seen.join(", ")}`).toBe(true);
    expect((await vault.listPages()).map((p) => p.path)).toEqual(before);
    expect(Number((await other.get<{ n: number }>("SELECT count(*) AS n FROM pages"))!.n)).toBe(4);
    await other.close();
  });
});

describe("NodeVaultFs no-replace rename", () => {
  it("falls back to an exclusive copy when hardlinks are unsupported, and never replaces", async () => {
    const { NodeVaultFs } = await import("../src/node/index.ts");
    const link = vi.fn(async () => {
      throw Object.assign(new Error("no hardlinks"), { code: "ENOTSUP" });
    });
    const vfs = new NodeVaultFs(root, { link });
    await vfs.writeFile("a.tmp", new TextEncoder().encode("A"));
    await vfs.rename("a.tmp", "moved.md", { noReplace: true });
    expect(link).toHaveBeenCalledTimes(1);
    expect(await readFile(join(root, "moved.md"), "utf8")).toBe("A");
    await expect(stat(join(root, "a.tmp"))).rejects.toThrow();
    await vfs.writeFile("b.tmp", new TextEncoder().encode("B"));
    await expect(vfs.rename("b.tmp", "moved.md", { noReplace: true })).rejects.toMatchObject({ code: "EEXIST" });
    expect(await readFile(join(root, "moved.md"), "utf8")).toBe("A");
  });
});

describe("search input hardening", () => {
  it("treats NUL and control characters as plain text", async () => {
    await expect(vault.search("\u0000x")).resolves.toBeInstanceOf(Array);
    await expect(vault.search('a"\u0007b')).resolves.toBeInstanceOf(Array);
  });
});

describe("search with terms under 3 characters", () => {
  beforeEach(async () => {
    await put("Thai/วันดี.md", "# วันดี\n\nอากาศสดใส\n");
    await put("Thai/Trip.md", "# ทริป\n\nพรุ่งนี้เราจะไปทะเลกันนะ ดีมาก\n");
    await put("Notes/Rates.md", "# Rates\n\nThe fee is 5% of x_y and 50 of xzy.\n");
    await vault.reconcile();
  });

  it("finds a two-letter Thai word inside a sentence, with a marked snippet", async () => {
    const hits = await vault.search("ไป");
    expect(hits.map((h) => h.path)).toEqual(["Thai/Trip.md"]);
    expect(hits[0]!.snippet).toContain("[ไป]");
  });

  it("finds a one-letter Latin term inside a word, title hits first among substring hits", async () => {
    // "z" only sits inside "xzy" and "ox" only inside "box", so only the substring path finds them.
    expect((await vault.search("z")).map((h) => h.path)).toEqual(["Notes/Rates.md"]);
    await put("Notes/Box.md", "# Box\n\nA plain note.\n");
    await put("Notes/Packing.md", "# Packing\n\nPut it in the box.\n");
    await vault.reconcile();
    expect((await vault.search("ox")).map((h) => h.path)).toEqual(["Notes/Box.md", "Notes/Packing.md"]);
  });

  it("keeps word-index hits ahead of pages that only contain the letters", async () => {
    // The word index finds "ดีมาก" in Trip; วันดี only contains ดี, so it comes after.
    expect((await vault.search("ดี")).map((h) => h.path)).toEqual(["Thai/Trip.md", "Thai/วันดี.md"]);
    await put("Notes/Mention.md", "# Mention\n\nWe talked about AI today.\n");
    for (let i = 0; i < 6; i++) await put(`Daily/Daily ${i}.md`, `# Daily ${i}\n\nNothing here.\n`);
    await vault.reconcile();
    // Six titles contain "ai" (Daily); a small limit must still keep the page the word index found.
    expect((await vault.search("AI", 5)).map((h) => h.path)[0]).toBe("Notes/Mention.md");
    expect(await vault.search("AI", 5)).toHaveLength(5);
  });

  it("needs every term when short and long terms mix", async () => {
    expect((await vault.search("ไป ทะเล")).map((h) => h.path)).toEqual(["Thai/Trip.md"]);
    expect((await vault.search("ไป ภูเขา")).map((h) => h.path)).toEqual([]);
    expect((await vault.search("fee z")).map((h) => h.path)).toEqual(["Notes/Rates.md"]);
    expect((await vault.search("fee q")).map((h) => h.path)).toEqual([]);
  });

  it("takes % and _ literally", async () => {
    expect((await vault.search("%")).map((h) => h.path)).toEqual(["Notes/Rates.md"]);
    expect((await vault.search("_")).map((h) => h.path)).toEqual(["Notes/Rates.md"]);
    // Unescaped, "%0%%" would match "50" and "%z_%" would match "zy".
    expect((await vault.search("0%")).map((h) => h.path)).toEqual([]);
    expect((await vault.search("z_")).map((h) => h.path)).toEqual([]);
  });

  it("leaves longer queries to the word and trigram indexes", async () => {
    expect((await vault.search("ทะเล")).map((h) => h.path)).toEqual(["Thai/Trip.md"]);
    expect((await vault.search("ไปทะเล")).map((h) => h.path)).toEqual(["Thai/Trip.md"]);
    expect((await vault.search("ไปภูเขา")).map((h) => h.path)).toEqual([]);
  });
});

describe("Vault concurrency", () => {
  it("serializes concurrent saves, reconciles and rebuilds without overlapping transactions", async () => {
    // The watcher, editor saves and imports all run on one SQL connection; overlapping BEGINs would throw.
    const created = await Promise.all(Array.from({ length: 8 }, (_, i) => vault.createPage(`Burst/Note ${i}.md`, `# Note ${i}\n`)));
    const work: Promise<unknown>[] = [];
    for (let i = 0; i < 8; i++) {
      work.push(vault.writePage(`Burst/Note ${i}.md`, `${(await vault.readPage(`Burst/Note ${i}.md`)).source}zebramark${i}\n`, { expectedHash: created[i]!.hash }));
      work.push(vault.reconcile());
      if (i % 3 === 0) work.push(vault.rebuildIndex());
    }
    await Promise.all(work);
    const pages = (await vault.listPages()).filter((p) => p.path.startsWith("Burst/"));
    expect(pages).toHaveLength(8);
    for (let i = 0; i < 8; i++) expect((await vault.search(`zebramark${i}`)).some((h) => h.path === `Burst/Note ${i}.md`)).toBe(true);
  });
});

describe("Vault close", () => {
  it("lets in-flight writes finish, then rejects new mutations", async () => {
    const pending = vault.createPage("Closing/Note.md", "# Note\n");
    const closing = vault.close();
    await expect(pending).resolves.toMatchObject({ hash: expect.any(String) });
    await closing;
    await expect(vault.reconcile()).rejects.toThrow("Vault is closed");
    expect(await readFile(join(root, "Closing/Note.md"), "utf8")).toContain("# Note");
    ({ vault } = await openNodeVault(root));
    expect(await vault.pageByPath("Closing/Note.md")).toBeDefined();
  });
});

describe("createUniquePage and safePageName (New page, Turn into a page)", () => {
  it("takes the first free name, exclusively, so two windows at once get two pages", async () => {
    const other = (await openNodeVault(root)).vault;
    try {
      const made = await Promise.all([vault.createUniquePage("", "Topic", (n) => `# ${n}\n`), other.createUniquePage("", "Topic", (n) => `# ${n}\n`)]);
      expect(made.sort()).toEqual(["Topic 2.md", "Topic.md"]);
      expect(await readFile(join(root, "Topic 2.md"), "utf8")).toContain("# Topic 2\n");
      expect(await vault.createUniquePage("Inbox", "Topic", (n) => `# ${n}\n`)).toBe("Inbox/Topic.md");
    } finally {
      await other.close();
    }
  });

  it("makes a safe file name of any topic", () => {
    for (const [text, want] of [
      ["thoth", "thoth"],
      ["a/b:c", "a-b-c"],
      ["a:b*c", "a-b-c"],
      ["  ..dots.. ", "dots"],
      ["ทอธ", "ทอธ"],
      ["CON", "Memories"],
      ["???", "Memories"],
    ] as const) {
      const name = safePageName(text, "Memories");
      expect(name, text).toBe(want);
      expect(entryNameProblem(`${name}.md`, "file"), text).toBeNull();
    }
    expect(new TextEncoder().encode(`${safePageName("ก".repeat(200), "x")}.md`).length).toBeLessThanOrEqual(255);
  });
});

describe("Vault first open", () => {
  async function fresh(extra: (r: string) => Promise<void> = async () => {}) {
    const dir = await mkdtemp(join(tmpdir(), "thoth-first-"));
    for (const n of ["C", "A", "B"]) await writeFile(join(dir, `${n}.md`), `# ${n}\n`);
    await extra(dir);
    return dir;
  }

  it("open reports the scanned pages before reading them, only on a first open", async () => {
    const dir = await fresh();
    const { Vault } = await import("../src/index.ts");
    const { NodeVaultFs } = await import("../src/node/index.ts");
    const fs = new NodeVaultFs(dir);
    await fs.mkdirp(".thoth");
    const sql = new NodeSqlDriver(join(dir, ".thoth", "index.sqlite"));
    let reads = 0;
    const count = <T extends (...a: never[]) => unknown>(f: T) => ((...a: Parameters<T>) => (reads++, f.apply(fs, a))) as T;
    const counted = Object.create(fs) as typeof fs;
    counted.readFile = count(fs.readFile);
    if (fs.readFiles) counted.readFiles = count(fs.readFiles);
    const seen: string[][] = [];
    let readsAtScan = -1;
    const a = await Vault.open({ fs: counted, sql, onScan: (p) => (seen.push([...p]), (readsAtScan = reads)) });
    expect(seen).toEqual([["A.md", "B.md", "C.md"]]);
    expect(readsAtScan).toBe(0);
    await a.vault.close();
    const sql2 = new NodeSqlDriver(join(dir, ".thoth", "index.sqlite"));
    const b = await Vault.open({ fs, sql: sql2, onScan: (p) => seen.push([...p]) });
    expect(seen).toHaveLength(1);
    await b.vault.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("open reports progress ending at total", async () => {
    const dir = await fresh();
    const calls: [number, number][] = [];
    const { Vault } = await import("../src/index.ts");
    const { NodeVaultFs } = await import("../src/node/index.ts");
    const fs = new NodeVaultFs(dir);
    await fs.mkdirp(".thoth");
    const r = await Vault.open({ fs, sql: new NodeSqlDriver(join(dir, ".thoth", "index.sqlite")), onProgress: (d, t) => calls.push([d, t]) });
    expect(calls.at(-1)).toEqual([3, 3]);
    expect(calls.map((c) => c[0])).toEqual([...calls.map((c) => c[0])].sort((x, y) => x - y));
    await r.vault.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("files added, deleted or edited after the first open read them are in the index when it resolves", async () => {
    const dir = await fresh();
    const { Vault } = await import("../src/index.ts");
    const { NodeVaultFs } = await import("../src/node/index.ts");
    const { unlinkSync, utimesSync, writeFileSync } = await import("node:fs");
    const fs = new NodeVaultFs(dir);
    await fs.mkdirp(".thoth");
    let changed = false;
    // Every page is read and parsed when progress reaches the total; the index is written after it.
    const onProgress = (done: number, total: number) => {
      if (changed || done < total) return;
      changed = true;
      writeFileSync(join(dir, "New.md"), "# New\n");
      unlinkSync(join(dir, "C.md"));
      writeFileSync(join(dir, "A.md"), "# A\n\nedited elsewhere\n");
      const later = new Date(Date.now() + 5000);
      utimesSync(join(dir, "A.md"), later, later);
    };
    const r = await Vault.open({ fs, sql: new NodeSqlDriver(join(dir, ".thoth", "index.sqlite")), onProgress });
    try {
      expect(changed).toBe(true);
      expect((await r.vault.listPages()).map((p) => p.path)).toEqual(["A.md", "B.md", "New.md"]);
      expect((await r.vault.search("edited")).map((h) => h.path)).toEqual(["A.md"]);
    } finally {
      await r.vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a second window waits out another window's first open, past the busy budget, and takes over when it goes", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thoth-first-"));
    const { Vault } = await import("../src/index.ts");
    const { NodeVaultFs } = await import("../src/node/index.ts");
    const fs = new NodeVaultFs(dir);
    const index = join(dir, ".thoth", "index.sqlite");
    await fs.mkdirp(".thoth");
    await (await Vault.open({ fs, sql: new NodeSqlDriver(index) })).vault.close();
    for (const n of ["A", "B", "C"]) await writeFile(join(dir, `${n}.md`), `# ${n}\n`);
    // The other window's first open: the write lock held, no page committed yet, far longer than the busy budget (1.4 s).
    const other = new NodeSqlDriver(index);
    await other.exec("BEGIN IMMEDIATE");
    const gone = new Promise((resolve) => setTimeout(resolve, 3000)).then(() => other.exec("ROLLBACK"));
    let waits = 0;
    const started = Date.now();
    const r = await Vault.open({ fs, sql: new NodeSqlDriver(index, { busyTimeoutMs: 50 }), onWait: () => waits++ });
    try {
      await gone;
      expect(Date.now() - started).toBeGreaterThanOrEqual(2900);
      expect(waits).toBeGreaterThan(0);
      expect((await r.vault.listPages()).map((p) => p.path)).toEqual(["A.md", "B.md", "C.md"]);
    } finally {
      await r.vault.close();
      await other.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 15_000);

  it("a window that waited out another's first open gets a fresh busy budget when that open commits and still holds the lock", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thoth-first-"));
    const { Vault } = await import("../src/index.ts");
    const { NodeVaultFs } = await import("../src/node/index.ts");
    const fs = new NodeVaultFs(dir);
    const index = join(dir, ".thoth", "index.sqlite");
    await fs.mkdirp(".thoth");
    await (await Vault.open({ fs, sql: new NodeSqlDriver(index) })).vault.close();
    for (const n of ["A", "B", "C"]) await writeFile(join(dir, `${n}.md`), `# ${n}\n`);
    // The other window's first open runs past the budget, commits its pages, then holds the lock again (its checkpoint).
    const other = new NodeSqlDriver(index);
    await other.exec("BEGIN IMMEDIATE");
    const gone = new Promise((resolve) => setTimeout(resolve, 2500)).then(async () => {
      await other.run(
        "INSERT INTO pages (id, claimed_id, path, path_key, title, content_hash, size, mtime_ms, stable_id, indexed_at) VALUES ('x', 'x', 'Gone.md', 'gone.md', 'Gone', 'h', 1, 1, 0, 1)",
      );
      await other.exec("COMMIT");
      await other.exec("BEGIN IMMEDIATE");
      await new Promise((resolve) => setTimeout(resolve, 800));
      await other.exec("ROLLBACK");
    });
    const r = await Vault.open({ fs, sql: new NodeSqlDriver(index, { busyTimeoutMs: 50 }), onWait: () => {} });
    try {
      await gone;
      expect((await r.vault.listPages()).map((p) => p.path)).toEqual(["A.md", "B.md", "C.md"]);
    } finally {
      await r.vault.close();
      await other.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 15_000);

  it("a busy index that has pages still gives up after the busy budget", async () => {
    const dir = await fresh();
    const { Vault, IndexBusyError } = await import("../src/index.ts");
    const { NodeVaultFs } = await import("../src/node/index.ts");
    const fs = new NodeVaultFs(dir);
    const index = join(dir, ".thoth", "index.sqlite");
    await fs.mkdirp(".thoth");
    await (await Vault.open({ fs, sql: new NodeSqlDriver(index) })).vault.close();
    const other = new NodeSqlDriver(index);
    await other.exec("BEGIN IMMEDIATE");
    let waits = 0;
    try {
      await expect(Vault.open({ fs, sql: new NodeSqlDriver(index, { busyTimeoutMs: 50 }), onWait: () => waits++ })).rejects.toBeInstanceOf(IndexBusyError);
      expect(waits).toBe(0);
    } finally {
      await other.exec("ROLLBACK");
      await other.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 15_000);

  it("progress counts against the scan's pages even when the index got them after the first-open check", async () => {
    const dir = await fresh();
    const { Vault } = await import("../src/index.ts");
    const { NodeVaultFs } = await import("../src/node/index.ts");
    const fs = new NodeVaultFs(dir);
    const index = join(dir, ".thoth", "index.sqlite");
    await fs.mkdirp(".thoth");
    await (await Vault.open({ fs, sql: new NodeSqlDriver(index) })).vault.close();
    // Another window committed the pages just after this one counted none (it waited for that window's lock).
    const real = new NodeSqlDriver(index);
    const sql = Object.create(real) as typeof real;
    sql.get = (async (q: string, params?: readonly never[]) => (q === "SELECT COUNT(*) AS n FROM pages" ? { n: 0 } : real.get(q, params))) as typeof real.get;
    let scanned = -1;
    const calls: [number, number][] = [];
    const r = await Vault.open({ fs, sql, onScan: (p) => (scanned = p.length), onProgress: (d, t) => calls.push([d, t]) });
    expect(scanned).toBe(3);
    expect(calls.at(-1)).toEqual([3, 3]);
    await r.vault.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("the first open still recovers the journal before the scan", async () => {
    const dir = await fresh();
    const id = newStableId();
    await mkdir(join(dir, JOURNAL_DIR), { recursive: true });
    await mkdir(join(dir, TEMP_DIR), { recursive: true });
    await writeFile(join(dir, journalTempPath(id)), "# Gone\n");
    await writeFile(join(dir, JOURNAL_DIR, `${id}.json`), JSON.stringify({ id, kind: "delete-file", path: "Gone.md", tempPath: journalTempPath(id), expectedHash: null, newHash: null, createdAt: 1 }));
    const { Vault } = await import("../src/index.ts");
    const { NodeVaultFs } = await import("../src/node/index.ts");
    const fs = new NodeVaultFs(dir);
    await fs.mkdirp(".thoth");
    let pages: string[] = [];
    const r = await Vault.open({ fs, sql: new NodeSqlDriver(join(dir, ".thoth", "index.sqlite")), onScan: (p) => (pages = [...p]) });
    expect(r.report.recoveredJournalEntries).toBe(1);
    expect(pages).toContain("Gone.md");
    await r.vault.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("onScan fires once when the open retries on a busy index, and a throwing callback does not fail the open", async () => {
    const dir = await fresh();
    const { Vault } = await import("../src/index.ts");
    const { NodeVaultFs } = await import("../src/node/index.ts");
    const fs = new NodeVaultFs(dir);
    await fs.mkdirp(".thoth");
    const real = new NodeSqlDriver(join(dir, ".thoth", "index.sqlite"));
    let failed = false;
    const sql = Object.create(real) as typeof real;
    sql.exec = async (q: string) => {
      if (q === "BEGIN IMMEDIATE" && !failed) {
        failed = true;
        throw Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
      }
      return real.exec(q);
    };
    let scans = 0;
    const r = await Vault.open({ fs, sql, onScan: () => (scans++, (() => { throw new Error("ui"); })()), onProgress: () => { throw new Error("ui"); } });
    expect(failed).toBe(true);
    expect(scans).toBe(1);
    expect(r.report.added).toHaveLength(3);
    await r.vault.close();
    await rm(dir, { recursive: true, force: true });
  });
});

/**
 * The statements in `statements` that scan a whole search table: search_content/search_trigram index page_id nowhere,
 * so a statement finding rows by page_id reads every row (once per page made a first open, and a big reconcile, quadratic).
 */
async function searchScans(sql: SqlDriver, statements: readonly string[]): Promise<string[]> {
  const scans: string[] = [];
  for (const s of new Set(statements)) {
    const plan = await sql.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${s}`, Array.from({ length: (s.match(/\?/g) ?? []).length }, () => null));
    if (plan.some((r) => /SCAN search_(content|trigram) VIRTUAL TABLE INDEX 0:$/.test(r.detail))) scans.push(s);
  }
  return scans;
}

describe("page-id claims (duplicate thoth_id, ADR-0003)", () => {
  it("claims: owners and warnings are unchanged", async () => {
    const id = newStableId();
    for (const [path, word] of [["a/Note.md", "alpha"], ["Note.md", "bravo"], ["b/c/Note.md", "charlie"]] as const)
      await put(path, `---\nthoth_id: ${id}\n---\n# Note\n\n${word}\n`);
    await vault.close();
    const reopened = await openNodeVault(root);
    vault = reopened.vault;
    expect((await vault.pageByPath("Note.md"))?.id).toBe(id);
    expect((await vault.pageByPath("a/Note.md"))?.id).toBe(provisionalPageId("a/Note.md"));
    expect((await vault.pageByPath("b/c/Note.md"))?.id).toBe(provisionalPageId("b/c/Note.md"));
    expect(reopened.report.warnings.filter((w) => w.code === "duplicate_id").sort((x, y) => x.path.localeCompare(y.path))).toEqual([
      { path: "a/Note.md", code: "duplicate_id", message: `thoth_id ${id} is also used by Note.md` },
      { path: "b/c/Note.md", code: "duplicate_id", message: `thoth_id ${id} is also used by Note.md` },
    ]);
    // Search rows moved with their pages.
    expect((await vault.search("bravo")).map((h) => h.id)).toEqual([id]);
    expect((await vault.search("alpha")).map((h) => h.id)).toEqual([provisionalPageId("a/Note.md")]);

    await mkdir(join(root, "zz/yy/xx"), { recursive: true });
    await rename(join(root, "Note.md"), join(root, "zz/yy/xx/Note.md"));
    const report = await vault.reconcile();
    expect((await vault.pageByPath("a/Note.md"))?.id).toBe(id);
    expect((await vault.pageByPath("b/c/Note.md"))?.id).toBe(provisionalPageId("b/c/Note.md"));
    expect((await vault.pageByPath("zz/yy/xx/Note.md"))?.id).toBe(provisionalPageId("zz/yy/xx/Note.md"));
    expect(report.warnings.filter((w) => w.code === "duplicate_id").map((w) => [w.path, w.message]).sort()).toEqual([
      ["b/c/Note.md", `thoth_id ${id} is also used by a/Note.md`],
      ["zz/yy/xx/Note.md", `thoth_id ${id} is also used by a/Note.md`],
    ]);
    expect((await vault.search("alpha")).map((h) => h.id)).toEqual([id]);
    expect((await vault.search("bravo")).map((h) => h.id)).toEqual([provisionalPageId("zz/yy/xx/Note.md")]);
  });

  it("claims: a first open, an edit or a rename puts each page under the id it ends with: no page moves (a move rewrites its search rows)", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thoth-claims-first-"));
    const shared = newStableId();
    const ids: string[] = [];
    for (let i = 0; i < 30; i++) {
      ids.push(newStableId());
      await writeFile(join(dir, `P${i}.md`), `---\nthoth_id: ${ids[i]}\n---\n# P${i}\n\nword${i}x\n`);
    }
    for (const path of ["Dup.md", "D.md", "Dupe.md"]) await writeFile(join(dir, path), `---\nthoth_id: ${shared}\n---\n# ${path}\n`);
    await writeFile(join(dir, "Plain.md"), "# Plain\n");
    const moves = vi.spyOn(Vault.prototype as unknown as { reassignPageId(): Promise<void> }, "reassignPageId");
    const opened = await openNodeVault(dir);
    try {
      expect(moves).not.toHaveBeenCalled();
      for (let i = 0; i < 30; i++) expect((await opened.vault.search(`word${i}x`)).map((h) => h.id)).toEqual([ids[i]]);
      expect((await opened.vault.pageByPath("D.md"))?.id).toBe(shared);
      expect((await opened.vault.pageByPath("Dup.md"))?.id).toBe(provisionalPageId("Dup.md"));
      expect((await opened.vault.pageByPath("Plain.md"))?.id).toBe(provisionalPageId("Plain.md"));
      expect(opened.report.warnings.filter((w) => w.code === "duplicate_id").map((w) => w.path).sort()).toEqual(["Dup.md", "Dupe.md"]);
      // Nor does an edit of an owner (its old row goes first), or a rename (the old path's row is removed first).
      await writeFile(join(dir, "P0.md"), `---\nthoth_id: ${ids[0]}\n---\n# P0\n\nedited\n`);
      await rename(join(dir, "P1.md"), join(dir, "Q1.md"));
      await opened.vault.reconcile();
      expect(moves).not.toHaveBeenCalled();
      expect((await opened.vault.search("edited")).map((h) => h.id)).toEqual([ids[0]]);
      expect((await opened.vault.pageByPath("Q1.md"))?.id).toBe(ids[1]);
    } finally {
      moves.mockRestore();
      await opened.vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("claims: random adds, edits, removes and renames, by reconcile or by save, leave every page under the id the claim rule gives it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thoth-claims-random-"));
    let seed = 7;
    const rand = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2147483648), seed % n);
    const pool = [newStableId(), newStableId(), newStableId()];
    const paths = ["A.md", "B.md", "a/A.md", "a/B.md", "Long name.md", "x/y/A.md"];
    const files = new Map<string, string | undefined>(); // path → claimed thoth_id (undefined: none)
    const text = (id: string | undefined, n: number) => `${id ? `---\nthoth_id: ${id}\n---\n` : ""}# T\n\nstep${n}\n`;
    const write = async (path: string, id: string | undefined, n: number) => {
      await mkdir(join(dir, path, ".."), { recursive: true });
      await writeFile(join(dir, path), text(id, n));
      files.set(path, id);
    };
    const hashOf = async (path: string) => sha256Hex(new Uint8Array(await readFile(join(dir, path))));
    for (const path of paths.slice(0, 3)) await write(path, pool[rand(3)], 0);
    const opened = await openNodeVault(dir);
    const saves = vi.spyOn(Vault.prototype as unknown as { reconcilePathsNow(): Promise<unknown> }, "reconcilePathsNow");
    try {
      for (let step = 1; step <= 150; step++) {
        let wrote: string | undefined;
        const path = paths[rand(paths.length)]!;
        const op = rand(4);
        // Half the adds, edits and removes go through the save path (a reconcile of just that path).
        const save = rand(2) === 0 && op !== 1;
        if (op === 0 && files.has(path)) {
          if (save) await opened.vault.deleteFileAtomic(path, { expectedHash: await hashOf(path) });
          else await rm(join(dir, path));
          files.delete(path);
        } else if (op === 1 && files.has(path)) {
          const to = paths[rand(paths.length)]!;
          if (!files.has(to)) {
            await mkdir(join(dir, to, ".."), { recursive: true });
            await rename(join(dir, path), join(dir, to));
            files.set(to, files.get(path));
            files.delete(path);
          }
        } else {
          const id = rand(4) === 0 ? undefined : pool[rand(3)];
          if (save) {
            await opened.vault.writePage(path, text(id, step), { expectedHash: files.has(path) ? await hashOf(path) : null });
            files.set(path, id);
          } else await write(path, id, step);
          wrote = path;
        }
        if (!save) await opened.vault.reconcile();
        for (const [p, claimed] of files) {
          const group = [...files].filter(([, c]) => claimed !== undefined && c === claimed).map(([q]) => q);
          const want = claimed !== undefined && claimOwner(group) === p ? claimed : provisionalPageId(p);
          expect([step, p, (await opened.vault.pageByPath(p))?.id]).toEqual([step, p, want]);
        }
        // Search rows carry their page's id.
        if (wrote) expect((await opened.vault.search(`step${step}`)).map((h) => h.id)).toEqual([(await opened.vault.pageByPath(wrote))?.id]);
      }
      expect(saves.mock.calls.length).toBeGreaterThan(30);
    } finally {
      saves.mockRestore();
      await opened.vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("claims: a reconcile that re-parses 2,000 claimed pages reads each claimant row a few times, not once per claim", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thoth-claims-reparse-"));
    const ids = Array.from({ length: 2000 }, () => newStableId());
    for (let i = 0; i < 2000; i++) {
      await mkdir(join(dir, `f${i % 20}`), { recursive: true });
      await writeFile(join(dir, `f${i % 20}`, `Page ${i}.md`), `---\nthoth_id: ${ids[i]}\n---\n# Page ${i}\n`);
    }
    const fs = new NodeVaultFs(dir);
    await fs.mkdirp(".thoth");
    const real = new NodeSqlDriver(join(dir, ".thoth", "index.sqlite"));
    let reads = 0;
    const sql = Object.create(real) as SqlDriver;
    sql.all = async <T extends Record<string, unknown>>(q: string, params?: readonly unknown[]) => {
      const rows = (await real.all(q, params as never)) as T[];
      if (!/^SELECT path, id, claimed_id FROM pages WHERE/.test(q)) return rows;
      // Counts every read of a row: a per-claim scan of all rows reads them claims x rows times.
      return new Proxy(rows, { get: (t, key, r) => (typeof key === "string" && /^\d+$/.test(key) && reads++, Reflect.get(t, key, r)) });
    };
    const opened = await Vault.open({ fs, sql });
    try {
      // A checkout or a sync touches every page: all 2,000 are re-parsed, each holding the id it claims.
      for (let i = 0; i < 2000; i++) await writeFile(join(dir, `f${i % 20}`, `Page ${i}.md`), `---\nthoth_id: ${ids[i]}\n---\n# Page ${i}\n\nchanged\n`);
      reads = 0;
      const report = await opened.vault.reconcile();
      expect(report.updated).toHaveLength(2000);
      expect(reads).toBeGreaterThanOrEqual(2000);
      expect(reads).toBeLessThan(10 * 2000);
      expect((await opened.vault.pageByPath("f3/Page 3.md"))?.id).toBe(ids[3]);
    } finally {
      await opened.vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("claims: 1,000 page-id moves settle in under 20 host calls, with no per-page scan of the search tables", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thoth-claims-"));
    const ids = Array.from({ length: 500 }, () => newStableId());
    for (let i = 0; i < 500; i++) {
      await mkdir(join(dir, `f${i % 10}`), { recursive: true });
      await writeFile(join(dir, `f${i % 10}`, `Page ${i}.md`), `---\nthoth_id: ${ids[i]}\n---\n# Page ${i}\n\nw${i}end\n`);
    }
    const fs = new NodeVaultFs(dir);
    await fs.mkdirp(".thoth");
    const real = new NodeSqlDriver(join(dir, ".thoth", "index.sqlite"));
    let settling = false;
    const calls: string[] = [];
    const statements: string[] = [];
    const sql = new Proxy(real, {
      get(t, key, receiver) {
        const value = Reflect.get(t, key, receiver);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          if (settling) {
            calls.push(String(key));
            if (key === "batch") for (const [s] of args[0] as [string][]) statements.push(s);
            else statements.push(String(args[0]));
          }
          return value.apply(t, args);
        };
      },
    }) as SqlDriver;
    const opened = await Vault.open({ fs, sql });
    // A copy of each page at a shorter path takes its thoth_id over: 500 pages demoted, 500 promoted.
    for (let i = 0; i < 500; i++) await writeFile(join(dir, `p${i}.md`), `---\nthoth_id: ${ids[i]}\n---\n# Copy ${i}\n\nc${i}end\n`);
    const proto = Vault.prototype as unknown as { settleClaims(): Promise<void> };
    const settle = proto.settleClaims;
    const spy = vi.spyOn(proto, "settleClaims").mockImplementation(async function (this: unknown) {
      settling = true;
      try {
        await settle.call(this);
      } finally {
        settling = false;
      }
    });
    await opened.vault.reconcile();
    spy.mockRestore();
    try {
      expect(calls.length).toBeGreaterThan(0);
      expect(calls.length).toBeLessThan(20);
      // The cause of the superlinear first open: search_content/search_trigram index page_id nowhere, so a statement
      // that finds rows by page_id scans the whole table. At most one such scan per table, however many pages move.
      const scans = await searchScans(real, statements);
      expect(scans.length).toBe(2);
      expect(statements.filter((s) => scans.includes(s)).length).toBe(2);
      expect((await opened.vault.pageByPath("p3.md"))?.id).toBe(ids[3]);
      expect((await opened.vault.search("c3end")).map((h) => h.id)).toEqual([ids[3]]);
      expect((await opened.vault.search("w3end")).map((h) => h.id)).toEqual([provisionalPageId("f3/Page 3.md")]);
    } finally {
      await opened.vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("search rows on a first open", () => {
  // FTS5 keeps new rows in memory, and writes them out as a new segment whenever another statement of the transaction
  // opens a savepoint (a multi-row INSERT does): rows written between search rows made a segment per page, a 10k first
  // open spent seconds writing and merging them.
  it("search rows: go in after every other row of the pages, in one run", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thoth-search-run-"));
    for (let i = 0; i < 300; i++) await writeFile(join(dir, `P${i}.md`), `${i % 2 ? `---\nthoth_id: ${newStableId()}\n---\n` : ""}# P${i}\n\nOne [[P${i + 1}]].\n\nTwo #t${i}\n\nword${i}x\n`);
    const fs = new NodeVaultFs(dir);
    await fs.mkdirp(".thoth");
    const real = new NodeSqlDriver(join(dir, ".thoth", "index.sqlite"));
    const statements: string[] = [];
    const sql = Object.create(real) as SqlDriver;
    sql.batch = async (list) => {
      for (const [s] of list) statements.push(s);
      return real.batch(list);
    };
    sql.run = async (s, params) => (statements.push(s), real.run(s, params));
    const opened = await Vault.open({ fs, sql });
    try {
      const at = statements.flatMap((s, i) => (/^INSERT INTO search_/.test(s) ? [i] : []));
      expect(at.length).toBe(600);
      expect(at.at(-1)! - at[0]! + 1).toBe(at.length);
      for (const i of [0, 151, 299]) expect((await opened.vault.search(`word${i}x`)).map((h) => h.id)).toEqual([(await opened.vault.pageByPath(`P${i}.md`))!.id]);
    } finally {
      await opened.vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("the index's write-ahead log after a big reconcile", () => {
  // SQLite keeps what a transaction wrote in index.sqlite-wal until the last connection closes cleanly. After a first
  // open that log is as big as the index (1.1 GB at 50,000 pages); a host that exits without closing left it, and the
  // next open's first write recovered and copied all of it again (15 s of a 21 s later open at 50,000 pages).
  it("wal: is emptied after a reconcile of many pages, and a small one leaves it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thoth-wal-"));
    for (let i = 0; i < 300; i++) await writeFile(join(dir, `P${i}.md`), `# P${i}\n\n${"words and more words ".repeat(50)}${i}\n`);
    const opened = await openNodeVault(dir);
    const wal = join(dir, ".thoth", "index.sqlite-wal");
    try {
      expect((await stat(wal)).size).toBe(0);
      await writeFile(join(dir, "P1.md"), "# P1\n\nchanged\n");
      await opened.vault.reconcile();
      expect((await stat(wal)).size).toBeGreaterThan(0);
      expect((await opened.vault.search("changed")).map((h) => h.path)).toEqual(["P1.md"]);
    } finally {
      await opened.vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe("the write-ahead log checkpoint with another window on the index", () => {
  // Another window's reader on an older snapshot: a TRUNCATE checkpoint that waits for it holds the write lock all the
  // while (SQLite's busy timeout, 5 s), so the open stalls and that window's writes fail with "database is locked".
  it("wal: a pinned reader neither stalls the checkpoint nor locks out another window's write", async () => {
    const { Worker } = await import("node:worker_threads");
    const dir = await mkdtemp(join(tmpdir(), "thoth-wal-"));
    for (let i = 0; i < 300; i++) await writeFile(join(dir, `P${i}.md`), `# P${i}\n`);
    const index = join(dir, ".thoth", "index.sqlite");
    await mkdir(join(dir, ".thoth"));
    const real = new NodeSqlDriver(index);
    const flag = new Int32Array(new SharedArrayBuffer(4));
    // The other window's writer, on its own thread: told when the checkpoint starts, it writes 200 ms later, waiting 1 s.
    const writer = new Worker(
      `const { workerData, parentPort } = require("node:worker_threads");
      const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(workerData.index);
      db.exec("PRAGMA busy_timeout = 1000");
      Atomics.wait(workerData.flag, 0, 0);
      Atomics.wait(workerData.flag, 0, 1, 200);
      try { db.exec("BEGIN IMMEDIATE; INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('probe', '1'); COMMIT"); parentPort.postMessage("written"); }
      catch (e) { parentPort.postMessage(String(e.message)); }
      db.close();`,
      { eval: true, workerData: { index, flag } },
    );
    const wrote = new Promise<string>((resolve) => writer.once("message", resolve));
    let checkpointMs = -1;
    let armed = false;
    const sql = Object.create(real) as typeof real;
    sql.exec = async (q: string) => {
      if (!armed || !q.startsWith("PRAGMA wal_checkpoint")) return real.exec(q);
      Atomics.store(flag, 0, 1);
      Atomics.notify(flag, 0);
      const started = Date.now();
      try {
        return await real.exec(q);
      } finally {
        checkpointMs = Date.now() - started;
      }
    };
    const opened = await Vault.open({ fs: new NodeVaultFs(dir), sql });
    const reader = new NodeSqlDriver(index);
    try {
      armed = true;
      await reader.exec("BEGIN");
      await reader.get("SELECT count(*) AS n FROM pages");
      for (let i = 0; i < 300; i++) await writeFile(join(dir, `P${i}.md`), `# P${i}\n\nchanged\n`);
      await opened.vault.reconcile();
      expect(await wrote).toBe("written");
      expect(checkpointMs).toBeGreaterThanOrEqual(0);
      expect(checkpointMs).toBeLessThan(1000);
    } finally {
      await reader.exec("ROLLBACK").catch(() => undefined);
      await reader.close();
      await writer.terminate();
      await opened.vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

describe("page reads on a reconcile", () => {
  const MiB = 1024 * 1024;
  const CAP = 32 * MiB; // the Rust host's most bytes in one fs.readMany

  /**
   * NodeVaultFs over tiny files that reports each page as `size` bytes and reads it as that many, with the host's batch
   * limit; parsing (a stand-in pool) takes a moment, as workers do, so the next read lands while a chunk parses. `held`
   * is the page bytes read and not yet handed to the pool; `peak` its most.
   */
  async function bigPages(sizes: Record<string, number>) {
    const dir = await mkdtemp(join(tmpdir(), "thoth-big-"));
    for (const path of Object.keys(sizes)) await writeFile(join(dir, path), "x");
    const fs = new NodeVaultFs(dir);
    await fs.mkdirp(".thoth");
    const reads: string[][] = [];
    let held = 0;
    let peak = 0;
    const read = (path: string) => {
      const bytes = new Uint8Array(sizes[path]!);
      held += bytes.length;
      peak = Math.max(peak, held);
      return bytes;
    };
    const big = Object.create(fs) as typeof fs;
    const scan = fs.scan.bind(fs);
    const readFile = fs.readFile.bind(fs);
    big.scan = async (skip, stats) => (await scan(skip, stats)).map((e) => (sizes[e.path] === undefined ? e : { ...e, size: sizes[e.path]! }));
    big.readFile = async (path) => (sizes[path] === undefined ? readFile(path) : (reads.push([path]), read(path)));
    big.readFiles = async (paths) => {
      reads.push([...paths]);
      if (paths.reduce((n, p) => n + sizes[p]!, 0) > CAP) throw new Error("TOO_LARGE");
      return paths.map(read);
    };
    const parse: ParsePool = {
      async parse(inputs) {
        await new Promise((resolve) => setTimeout(resolve, 1));
        for (const input of inputs) held -= input.bytes.length;
        return inputs.map((input) => parseOne({ path: input.path, bytes: new TextEncoder().encode("# page\n") }));
      },
      close() {},
    };
    const opened = await Vault.open({ fs: big, sql: new NodeSqlDriver(join(dir, ".thoth", "index.sqlite")), parse });
    return { dir, opened, reads, peak };
  }

  it("holds at most two 32 MiB chunks of pages at a time, however big the pages", async () => {
    const sizes: Record<string, number> = {};
    for (let i = 0; i < 600; i++) sizes[`P${String(i).padStart(3, "0")}.md`] = 400 * 1024;
    const { dir, opened, peak } = await bigPages(sizes);
    try {
      expect((await opened.vault.listPages()).length).toBe(600);
      expect(peak).toBeLessThanOrEqual(2 * CAP);
    } finally {
      await opened.vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);

  it("reads a page bigger than a chunk alone", async () => {
    const sizes: Record<string, number> = { "A.md": 1024, "Big.md": 40 * MiB, "C.md": 1024 };
    const { dir, opened, reads } = await bigPages(sizes);
    try {
      expect((await opened.vault.listPages()).map((p) => p.path)).toEqual(["A.md", "Big.md", "C.md"]);
      expect(reads.filter((r) => r.includes("Big.md"))).toEqual([["Big.md"]]);
    } finally {
      await opened.vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("attachments on a reconcile", () => {
  it("attachments: 500 images index in under 10 host calls, and an unreadable one warns", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thoth-att-"));
    for (let i = 0; i < 500; i++) await writeFile(join(dir, `img${i}.png`), `png${i}`);
    const fs = new NodeVaultFs(dir);
    await fs.mkdirp(".thoth");
    const real = new NodeSqlDriver(join(dir, ".thoth", "index.sqlite"));
    let calls = 0;
    const tally = <T extends object>(target: T, keys: string[]) =>
      new Proxy(target, {
        get(t, key, receiver) {
          const value = Reflect.get(t, key, receiver);
          if (typeof value !== "function" || !keys.includes(String(key))) return typeof value === "function" ? value.bind(t) : value;
          return (...args: unknown[]) => (calls++, value.apply(t, args));
        },
      });
    // The one unreadable file: the batch reports it as null, and the single read then throws.
    const broken = Object.create(fs) as typeof fs;
    const readFile = fs.readFile.bind(fs);
    broken.readFile = (p: string) => (p === "img7.png" ? Promise.reject(new Error("denied")) : readFile(p));
    broken.readFiles = (ps: readonly string[]) => Promise.all(ps.map((p) => broken.readFile(p).catch(() => null)));
    const opened = await Vault.open({ fs: tally(broken, ["readFile", "readFiles", "stat"]), sql: tally(real, ["run", "batch"]) as SqlDriver });
    try {
      expect(calls).toBeLessThan(10);
      expect(opened.report.warnings.filter((w) => w.code === "unreadable_file").map((w) => [w.path, w.message])).toEqual([["img7.png", "Not indexed: denied"]]);
      expect((await real.all<{ n: number }>("SELECT count(*) AS n FROM attachments"))[0]!.n).toBe(499);
    } finally {
      await opened.vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("attachment chunks", () => {
  it("attachments: big files are read in separate batches, small ones together", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thoth-attbig-"));
    for (let i = 0; i < 3; i++) await writeFile(join(dir, `big${i}.mp4`), ""), await truncate(join(dir, `big${i}.mp4`), 20 * 1024 * 1024);
    for (let i = 0; i < 500; i++) await writeFile(join(dir, `s${i}.png`), `png${i}`);
    const fs = new NodeVaultFs(dir);
    await fs.mkdirp(".thoth");
    const sizes: number[] = [];
    const bigs: number[] = [];
    const counted = Object.create(fs) as typeof fs;
    counted.readFiles = (ps: readonly string[]) => (sizes.push(ps.length), bigs.push(ps.filter((p) => p.startsWith("big")).length), fs.readFiles!(ps));
    const opened = await Vault.open({ fs: counted, sql: new NodeSqlDriver(join(dir, ".thoth", "index.sqlite")) });
    try {
      // 20 MB files under a 32 MB budget never share a call; the 500 small ones need only 2 more.
      expect(Math.max(...bigs)).toBe(1);
      expect(sizes.reduce((a, b) => a + b, 0)).toBe(503);
      expect(sizes.length).toBeLessThanOrEqual(5);
    } finally {
      await opened.vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("search rows on a reconcile that updates and removes pages", () => {
  it("search finds exactly the pages and words now on disk", async () => {
    await put("Projects/Thoth/Architecture.md", "# Architecture\n\nNow about quartzline only.\n");
    await rm(join(root, "Inbox/Welcome.md"));
    await vault.reconcile();
    expect(await vault.search("quartzline")).toEqual([
      { id: (await vault.pageByPath("Projects/Thoth/Architecture.md"))!.id, path: "Projects/Thoth/Architecture.md", title: "Architecture", snippet: "Architecture\n\n\nArchitecture\nNow about [quartzline] only." },
    ]);
    expect(await vault.search("Nowhere")).toEqual([]);
    // Only the page that links to it, not the deleted page itself.
    expect((await vault.search("Welcome")).map((h) => h.path)).toEqual(["บันทึก/การประชุม 🚀.md"]);
    expect(await vault.search("diagram")).toEqual([]);
    expect((await vault.search("สถาปัตยกรรม")).map((h) => h.path)).toEqual(["บันทึก/การประชุม 🚀.md"]);
    expect((await vault.search("Overview")).map((h) => h.path)).toEqual(["Projects/Thoth/Overview.md"]);
  });

  it("1,000 changed and 100 removed pages cost one scan of each search table", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thoth-changed-"));
    const page = (i: number, word: string) => join(dir, `f${i % 10}`, `Page ${i}.md`);
    for (let i = 0; i < 1100; i++) {
      await mkdir(join(dir, `f${i % 10}`), { recursive: true });
      await writeFile(page(i, ""), `# Page ${i}\n\nold${i}word\n`);
    }
    const fs = new NodeVaultFs(dir);
    await fs.mkdirp(".thoth");
    const real = new NodeSqlDriver(join(dir, ".thoth", "index.sqlite"));
    let recording = false;
    const statements: string[] = [];
    const sql = new Proxy(real, {
      get(t, key, receiver) {
        const value = Reflect.get(t, key, receiver);
        if (typeof value !== "function") return value;
        return (...args: unknown[]) => {
          if (recording) {
            if (key === "batch") for (const [s] of args[0] as [string][]) statements.push(s);
            else statements.push(String(args[0]));
          }
          return value.apply(t, args);
        };
      },
    }) as SqlDriver;
    const opened = await Vault.open({ fs, sql });
    try {
      for (let i = 0; i < 1000; i++) await writeFile(page(i, ""), `# Page ${i}\n\nnew${i}word, longer now\n`);
      for (let i = 1000; i < 1100; i++) await rm(page(i, ""));
      recording = true;
      const report = await opened.vault.reconcile();
      recording = false;
      expect([report.updated.length, report.removed.length]).toEqual([1000, 100]);
      const scans = await searchScans(real, statements);
      expect(scans.length).toBe(2);
      expect(statements.filter((s) => scans.includes(s)).length).toBe(2);
      expect((await opened.vault.search("new7word")).map((h) => h.path)).toEqual(["f7/Page 7.md"]);
      expect(await opened.vault.search("old7word")).toEqual([]);
      expect(await opened.vault.search("old1050word")).toEqual([]);
      expect(Number((await real.get<{ n: number }>("SELECT count(*) AS n FROM search_content"))!.n)).toBe(1000);
      expect(Number((await real.get<{ n: number }>("SELECT count(*) AS n FROM search_trigram"))!.n)).toBe(1000);
    } finally {
      await opened.vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("links after an add or remove", () => {
  it("adding one page re-resolves only refs whose target names it", async () => {
    const resolve = vi.spyOn(LinkResolver.prototype, "resolve");
    try {
      await put("Inbox/Nowhere.md", "# Nowhere\n\nBack to [[Welcome]].\n");
      await vault.reconcile();
      // The new page's own link, and the link that named it while it did not exist; no other link is looked at again.
      expect(resolve.mock.calls.map(([from, ref]) => [from, ref.target]).sort()).toEqual([
        ["Inbox/Nowhere.md", "Welcome"],
        ["Projects/Thoth/Architecture.md", "Nowhere"],
      ]);
    } finally {
      resolve.mockRestore();
    }
    expect(await vault.unresolvedLinks()).toEqual([]);
    expect((await vault.backlinks("Inbox/Nowhere.md")).map((b) => b.sourcePath)).toEqual(["Projects/Thoth/Architecture.md"]);
  });

  it("random adds, removes, renames and alias changes leave every link as a full re-resolve would", async () => {
    const dir = await mkdtemp(join(tmpdir(), "thoth-links-"));
    const fs = new NodeVaultFs(dir);
    await fs.mkdirp(".thoth");
    const sql = new NodeSqlDriver(join(dir, ".thoth", "index.sqlite"));
    const opened = await Vault.open({ fs, sql });
    const full = opened.vault as unknown as { resolveAllReferences(): Promise<void> };
    // Seeded, so a failure replays: mulberry32.
    let seed = 0x5eed;
    const random = () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T,>(list: readonly T[]): T => list[Math.floor(random() * list.length)]!;
    const folders = ["", "a", "a/b", "c", "Ab", "b"];
    const names = ["Alpha", "alpha", "Note", "ΑΣ", "ασ", "Beta.md", "x", "Café", "Home", "a", "b"];
    // "Cafe\u0301" is NFD (Café spelt with a combining accent), as macOS and some editors write it.
    const aliases = ["Home", "home", "Note", "ΑΣ", "a/Alpha", "Zed", "x", "Note.md", "Cafe\u0301"];
    const links = [
      "[[Alpha]]", "[[alpha.md]]", "[[a/Alpha]]", "[[b/Note]]", "[[Note]]", "[[ΑΣ]]", "[[ας]]", "[[a/]]", "[[b/]]", "[[Ab/]]", "[[a/b/]]",
      "[[../Note]]", "[[./x]]", "[[..]]", "[[../]]", "[[Home]]", "[[Zed]]", "[[img.png]]", "![[img.png]]", "[t](Note.md)", "[t](../a/Alpha.md)",
      "[t](/c/x.md)", "[t](b/)", "[[#top]]", "[[Alpha#h]]", "[[Beta]]", "[[Beta.md]]", "[[x]]", "[[café]]", "[[/Note]]", "[[b]]", "[[a/b]]",
      "[[Cafe\u0301]]", "[t](Cafe\u0301.md)", "[[a/..]]", "[[.]]", "[[Note.md]]",
    ];
    const join2 = (folder: string, name: string) => (folder ? `${folder}/${name}` : name);
    const pagePath = () => join2(pick(folders), `${pick(names)}${pick([".md", ".md", ".MD", ".markdown"])}`);
    const page = () => {
      const as = aliases.filter(() => random() < 0.15);
      const body = Array.from({ length: Math.floor(random() * 5) }, () => pick(links)).join(" ");
      return `${as.length ? `---\naliases: [${as.map((a) => JSON.stringify(a)).join(", ")}]\n---\n` : ""}# Page\n\n${body}\n`;
    };
    const write = async (path: string, body: string) => {
      await mkdir(join(dir, path, ".."), { recursive: true });
      await writeFile(join(dir, path), body);
      // A later mtime each step: a rewrite of the same size within a millisecond still counts as changed.
      await utimes(join(dir, path), clock, clock);
    };
    let clock = Date.now() / 1000;
    const snapshot = () => sql.all("SELECT source_page_id, ord, resolution, target_path FROM refs ORDER BY source_page_id, ord");
    const log: string[] = [];
    // The most refs any step held: the run must exercise links (its end state differs on case-sensitive file systems).
    let most = 0;
    try {
      for (let step = 0; step < 500; step++) {
        clock += 2;
        const pages = (await opened.vault.listPages()).map((p) => p.path);
        const files = [...pages, ...(await opened.vault.listAttachments()).map((a) => a.path)];
        const r = random();
        // About 3 to 10 pages: few enough that links keep turning resolved, ambiguous and unresolved.
        if (r < 0.35 || pages.length < 3) {
          const path = pagePath();
          log.push(`write ${path}`);
          await write(path, page());
        } else if (r < 0.6 || pages.length > 10) {
          const path = pick(pages);
          log.push(`remove ${path}`);
          await rm(join(dir, path));
        } else if (r < 0.75) {
          const from = pick(pages);
          const to = pagePath();
          log.push(`rename ${from} ${to}`);
          await mkdir(join(dir, to, ".."), { recursive: true });
          await rename(join(dir, from), join(dir, to));
          await utimes(join(dir, to), clock, clock);
        } else if (r < 0.85) {
          const path = join2(pick(folders), pick(["img.png", "Note.png", "x"]));
          log.push(`attach ${path}`);
          await write(path, "png");
        } else if (r < 0.9) {
          const path = pick(files);
          log.push(`remove ${path}`);
          await rm(join(dir, path));
        } else {
          const path = pick(pages);
          log.push(`rewrite ${path}`);
          await write(path, page());
        }
        await opened.vault.reconcile();
        const incremental = await snapshot();
        await full.resolveAllReferences();
        expect(incremental, log.join("\n")).toEqual(await snapshot());
        most = Math.max(most, incremental.length);
      }
      expect(most).toBeGreaterThan(10);
    } finally {
      await opened.vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("exact titles first", () => {
  /** A made-up Private Space in a temporary folder (never HOME). */
  async function space(files: Record<string, string>): Promise<{ dir: string; vault: Vault }> {
    const dir = await mkdtemp(join(tmpdir(), "thoth-exact-"));
    for (const [path, text] of Object.entries(files)) {
      await mkdir(join(dir, path, ".."), { recursive: true });
      await writeFile(join(dir, path), text);
    }
    return { dir, vault: (await openNodeVault(dir)).vault };
  }
  const pages: Record<string, string> = { "Page 1.md": "A short page.\n", "Page 10.md": "page 1 page 1 page 1 page 1 page 1\n" };
  for (let n = 11; n <= 19; n++) pages[`Page ${n}.md`] = `page ${n}\n`;

  it("search pins an exact title first", async () => {
    const { dir, vault } = await space(pages);
    try {
      const hits = await vault.search("page 1");
      expect(hits[0]).toMatchObject({ title: "Page 1", exact: true });
      expect(hits.filter((h) => h.exact)).toHaveLength(1);
    } finally {
      await vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("ranks a title with every query word as a whole word before the cutoff, whatever the limit", async () => {
    const { dir, vault } = await space({ "Page 10.md": "page 1 page 1 page 1 page 1 page 1\n", "Notes on Page 1.md": "A short note.\n" });
    try {
      expect((await vault.search("page 1", 1)).map((h) => h.title)).toEqual(["Notes on Page 1"]);
      expect((await vault.search("page 1", 2)).map((h) => h.title)).toEqual(["Notes on Page 1", "Page 10"]);
    } finally {
      await vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("pins every page with the exact title, in path order", async () => {
    const { dir, vault } = await space({ "b/Plan.md": "x\n", "a/Plan.md": "y\n", "Plan B.md": "plan plan plan plan\n" });
    try {
      const hits = await vault.search("plan");
      expect(hits.slice(0, 2)).toMatchObject([{ path: "a/Plan.md", exact: true }, { path: "b/Plan.md", exact: true }]);
      expect(hits[2]).not.toHaveProperty("exact");
    } finally {
      await vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("an exact title ignores Unicode form, case and doubled spaces (titles with NFD letters)", async () => {
    const { dir, vault } = await space({ "x.md": "---\ntitle: Cafe\u0301  NOTES\n---\nnotes about cafés, café notes\n", "y.md": "café notes, café notes, café notes\n" });
    try {
      const hits = await vault.search("café notes");
      expect(hits[0]).toMatchObject({ path: "x.md", exact: true });
    } finally {
      await vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("search with meaning keeps the exact title first", async () => {
    const { dir, vault } = await space(pages);
    try {
      const meaning = { pages: async () => ({ hits: [{ path: "Page 10.md", similarity: 0.9, snippet: "close" }, { path: "Page 11.md", similarity: 0.8, snippet: "near" }], floor: 0.3, sure: 0.56, k: 60 }) };
      const hits = await vault.search("page 1", 20, meaning);
      expect(hits[0]).toMatchObject({ title: "Page 1", exact: true });
    } finally {
      await vault.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a page whose title has no key (all spaces) makes no later open write", async () => {
    const { dir, vault } = await space({ "A.md": "a\n", "   .md": "blank\n" });
    await vault.close();
    const sql = new NodeSqlDriver(join(dir, ".thoth", "index.sqlite"));
    const locks: string[] = [];
    const exec = sql.exec.bind(sql);
    sql.exec = (text) => (/BEGIN IMMEDIATE/.test(text) && locks.push(text), exec(text));
    try {
      expect(await sql.all("SELECT title, title_key FROM pages ORDER BY path")).toEqual([{ title: "   ", title_key: "" }, { title: "A", title_key: "a" }]);
      const opened = await Vault.open({ fs: new NodeVaultFs(dir), sql });
      await opened.vault.close();
      // The schema check and the reconcile: nothing for title_key.
      expect(locks).toHaveLength(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  /** Turns the pages table back into the version-6 one, as 0.18 wrote it, keeping the rows the open indexed. */
  async function toVersion6(index: string): Promise<void> {
    const old = new NodeSqlDriver(index);
    await old.exec(`
      CREATE TABLE pages_v6 (
        id TEXT PRIMARY KEY, claimed_id TEXT NOT NULL, path TEXT NOT NULL UNIQUE, path_key TEXT NOT NULL, title TEXT NOT NULL,
        content_hash TEXT NOT NULL, size INTEGER NOT NULL, mtime_ms REAL NOT NULL, page_date TEXT, stable_id INTEGER NOT NULL,
        frontmatter_error TEXT, indexed_at INTEGER NOT NULL
      );
      INSERT INTO pages_v6 SELECT id, claimed_id, path, path_key, title, content_hash, size, mtime_ms, page_date, stable_id, frontmatter_error, indexed_at FROM pages;
      DROP TABLE pages;
      ALTER TABLE pages_v6 RENAME TO pages;
      CREATE INDEX pages_path_key ON pages(path_key);
      CREATE INDEX pages_claimed_id ON pages(claimed_id);
      UPDATE schema_meta SET value = '6' WHERE key = 'version';
    `);
    await old.close();
  }

  it("upgrading a version-6 index keeps its rows and fills title_key", async () => {
    const { dir, vault } = await space({ "A.md": "a\n", "Folder/B b.md": "b\n", "Café.md": "c\n" });
    await vault.close();
    const index = join(dir, ".thoth", "index.sqlite");
    try {
      await toVersion6(index);
      const fs = new NodeVaultFs(dir);
      let reads = 0;
      const counted = Object.create(fs) as typeof fs;
      counted.readFile = (path) => (reads++, fs.readFile(path));
      if (fs.readFiles) counted.readFiles = (paths) => (reads++, fs.readFiles!(paths));
      const sql = new NodeSqlDriver(index);
      const opened = await Vault.open({ fs: counted, sql });
      try {
        expect(reads).toBe(0);
        expect(await sql.get("SELECT COUNT(*) AS n FROM pages")).toEqual({ n: 3 });
        expect(await sql.all("SELECT title, title_key FROM pages ORDER BY path")).toEqual([
          { title: "A", title_key: "a" },
          { title: "Café", title_key: "café" },
          { title: "B b", title_key: "b b" },
        ]);
        expect(await sql.get("SELECT value FROM schema_meta WHERE key = 'version'")).toEqual({ value: "8" });
        expect((await opened.vault.search("b b"))[0]).toMatchObject({ path: "Folder/B b.md", exact: true });
      } finally {
        await opened.vault.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("upgrading a version-7 index reads again only the pages with a # in them, so their Thai tags are whole", async () => {
    const { dir, vault } = await space({ "A.md": "a\n", "B.md": "ซื้อของ #งานที่บ้าน\n", "C.md": "---\nasks: [\"hi\\0\"]\n---\nhello #งานที่บ้าน\n" });
    await vault.close();
    const index = join(dir, ".thoth", "index.sqlite");
    try {
      const old = new NodeSqlDriver(index);
      await old.exec("UPDATE page_tags SET tag = 'งานท'; UPDATE schema_meta SET value = '7' WHERE key = 'version'");
      await old.close();
      const { vault: opened, report } = await Vault.open({ fs: new NodeVaultFs(dir), sql: new NodeSqlDriver(index) });
      try {
        expect(report).toMatchObject({ added: [], updated: ["B.md", "C.md"], removed: [], unchanged: 1 });
        for (const path of ["B.md", "C.md"]) expect((await opened.pageByPath(path))?.tags).toEqual(["งานที่บ้าน"]);
      } finally {
        await opened.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
  it("a page another window moves behind the fill's cursor still gets its title_key (501 pages)", async () => {
    const files: Record<string, string> = {};
    for (let n = 0; n < 501; n++) files[`P${n}.md`] = `${n}\n`;
    const { dir, vault } = await space(files);
    await vault.close();
    const index = join(dir, ".thoth", "index.sqlite");
    try {
      await toVersion6(index);
      const sql = new NodeSqlDriver(index);
      const all = sql.all.bind(sql);
      let runs = 0;
      sql.all = (async (text: string, params?: unknown[]) => {
        // After the first run of 500 commits: another window's reconcile gives the 501st page (by id) a stable id that sorts
        // before the cursor, as `reassignPageId` does, keeping its empty title_key.
        if (/\+title_key = ''/.test(text) && ++runs === 2) await sql.exec("UPDATE pages SET id = '!moved' WHERE id = (SELECT max(id) FROM pages)");
        return all(text, params as never);
      }) as typeof sql.all;
      const opened = await Vault.open({ fs: new NodeVaultFs(dir), sql });
      try {
        expect(runs).toBe(3); // 500, then none past the cursor, then the moved page on the recheck
        expect(await sql.get("SELECT COUNT(*) AS n FROM pages WHERE title_key = ''")).toEqual({ n: 0 });
        expect(await sql.get("SELECT title_key FROM pages WHERE id = '!moved'")).toEqual({ title_key: expect.stringMatching(/^p\d+$/) });
      } finally {
        await opened.vault.close();
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
