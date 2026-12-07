import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseFrontmatter } from "@thoth/content";
import { sha256Hex } from "@thoth/domain";
import {
  endedAt,
  MEMORY_RECORD_PATH,
  aboutMePath,
  canUndoMemory,
  checkMemoryFolder,
  cleanAsks,
  memoryFolderUse,
  memoryTitleOf,
  readmePath,
  MemoryError,
  commitForget,
  commitMemory,
  inMemoryFolder,
  isStale,
  listMemories,
  loadMemories,
  loadMemoriesAt,
  memorySlug,
  MEMORY_README_TEXT,
  parseMemory,
  planForget,
  planRemember,
  planUpdate,
  readAtStart,
  recallMemories,
  undoMemory,
  type MemoryChange,
  type Vault,
} from "../src/index.ts";
import { openNodeVault } from "../src/node/index.ts";

const ABOUT_ME_PATH = aboutMePath("Memory");
const MEMORY_README_PATH = readmePath("Memory");
let root: string;
let vault: Vault;
const now = new Date("2026-11-07T03:12:00Z");
const later = (days: number) => new Date(now.getTime() + days * 86_400_000);

async function put(path: string, content: string) {
  await mkdir(join(root, path, ".."), { recursive: true });
  await writeFile(join(root, path), content);
}

/** Plans and writes, as the host does when saving without review is on. */
async function save(change: MemoryChange) {
  await commitMemory(vault, change.path, change.after!, change.baseHash, now);
  return change;
}

const remember = (text: string, more: Partial<Parameters<typeof planRemember>[1]> = {}, at = now) =>
  planRemember(vault, { text, kind: "preference", certainty: "inferred", app: "Claude Code", ...more }, at);

async function code(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof MemoryError) return error.code;
    throw error;
  }
  return "none";
}

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "thoth-memory-"));
  await put("Notes/Plan.md", "# Plan\n");
  ({ vault } = await openNodeVault(root));
});

afterEach(async () => {
  await vault.close();
  await rm(root, { recursive: true, force: true });
});

describe("the memory folder (ADR-0052)", () => {
  it("knows its paths: Markdown under Memory/, nothing hidden or outside", () => {
    for (const path of ["Memory/a.md", "Memory/About me.md", "Memory/x/y.md"]) expect(inMemoryFolder(path), path).toBe(true);
    for (const path of ["Memory.md", "Notes/a.md", "Memory/.x/a.md", "Memory/a.txt", "memory/a.md", "Memory/../Notes/a.md"]) expect(inMemoryFolder(path), path).toBe(false);
  });

  it("makes file names from any language", () => {
    expect(memorySlug("updates/format")).toBe("updates-format");
    expect(memorySlug("  Status updates: blockers FIRST! ")).toBe("status-updates-blockers-first");
    expect(memorySlug("สรุปงาน ประจำสัปดาห์")).toBe("สรุปงาน-ประจำสัปดาห์");
    expect(memorySlug("!!!")).toBe("memory");
    expect([...memorySlug("x".repeat(300))].length).toBe(80);
  });

  it("reads a file written by hand as a stated note with the file's dates", () => {
    const m = parseMemory("Memory/Coffee.md", "I like my coffee black.\n", "h", { id: "p1", fileTime: "2026-01-02T03:04:05+07:00" });
    expect(m).toMatchObject({ kind: "note", certainty: "stated", title: "Coffee", created: "2026-01-02T03:04:05+07:00", updated: "2026-01-02T03:04:05+07:00", id: "p1", text: "I like my coffee black." });
    const typed = parseMemory("Memory/x.md", "---\nkind: work\ncertainty: inferred\ntags: [a, '#b', a]\nupdated: 2026-10-01T00:00:00Z\n---\nShip 0.9.0\n", "h", { id: "p", fileTime: "2026-01-01T00:00:00Z" });
    expect(typed).toMatchObject({ kind: "work", certainty: "inferred", tags: ["a", "b"], updated: "2026-10-01T00:00:00Z" });
    expect(parseMemory("Memory/x.md", "---\nkind: secret-plans\n---\nx", "h", { id: "p", fileTime: "2026-01-01T00:00:00Z" }).kind).toBe("note");
  });

  it("hints at staleness by kind, and reads profile, preference and recent work at the start", () => {
    const at = (kind: "work" | "profile" | "reference", days: number) => ({ kind, updated: new Date(now.getTime() - days * 86_400_000).toISOString() });
    expect(isStale(at("work", 31), now)).toBe(true);
    expect(isStale(at("work", 29), now)).toBe(false);
    expect(isStale(at("profile", 300), now)).toBe(false);
    expect(isStale(at("reference", 92), now)).toBe(true);
    expect(readAtStart(at("work", 10), now)).toBe(true);
    expect(readAtStart(at("work", 40), now)).toBe(false);
    expect(readAtStart(at("profile", 900), now)).toBe(true);
    expect(readAtStart(at("reference", 1), now)).toBe(false);
  });
});

describe("asks, replaces and until (Phase 1)", () => {
  const parse = (source: string) => parseMemory("Memory/x.md", source, "h", { id: "p", fileTime: "2026-01-01T00:00:00Z" });

  it("reads asks, replaces and until from frontmatter", () => {
    const m = parse("---\nkind: work\nasks: [' ship a new version ', release, Release, '']\nreplaces: Memory/Old release.md\nuntil: 2026-12-31\n---\nRelease from main.\n");
    expect(m.asks).toEqual(["ship a new version", "release"]);
    expect(m.replaces).toBe("Memory/Old release.md");
    expect(m.until).not.toBeNull();
    expect(Date.parse(m.until!)).toBe(Date.parse("2026-12-31"));
    expect(parse("---\nuntil: 2026-12-31T17:00:00+07:00\n---\nx").until).toBe("2026-12-31T17:00:00+07:00");
  });

  it("a hand-written memory has no asks, replaces or until", () => {
    const m = parseMemory("Memory/Coffee.md", "I like my coffee black.\n", "h", { id: "p1", fileTime: "2026-01-02T03:04:05+07:00" });
    expect(m).toMatchObject({ kind: "note", asks: [], replaces: null, until: null });
  });

  it("until that does not parse is null", () => {
    for (const until of ["soon", "12", "next week", "2026-13-45"]) expect(parse(`---\nuntil: ${until}\n---\nx`).until, until).toBeNull();
  });

  it("cleanAsks drops empties and duplicates, refuses 6 phrases or 81 characters", () => {
    expect(cleanAsks(undefined)).toEqual([]);
    expect(cleanAsks([" ship a new version ", "", "  ", "Ship a new version", "ออกเวอร์ชันใหม่"])).toEqual(["ship a new version", "ออกเวอร์ชันใหม่"]);
    expect(cleanAsks(["a", "b", "c", "d", "e"])).toHaveLength(5);
    expect(() => cleanAsks(["a", "b", "c", "d", "e", "f"])).toThrow(MemoryError);
    expect(() => cleanAsks(["x".repeat(81)])).toThrow(MemoryError);
    expect(cleanAsks(["x".repeat(80)])).toEqual(["x".repeat(80)]);
    expect(() => cleanAsks("ship it")).toThrow(MemoryError);
    expect(() => cleanAsks([42])).toThrow(MemoryError);
  });

  it("a derived title is cut to 80 at a word boundary with …", () => {
    const words = "Release from main after the checklist passes and the owner says yes to it today".split(" ");
    const line = Array.from({ length: 3 }, () => words.join(" ")).join(" ").slice(0, 120);
    expect(line.length).toBe(120);
    const title = memoryTitleOf(`${line}\n\nMore text.`);
    expect([...title].length).toBeLessThanOrEqual(80);
    expect(title.endsWith("…")).toBe(true);
    const kept = title.slice(0, -1);
    expect(line.startsWith(kept)).toBe(true);
    expect(line[kept.length]).toBe(" "); // never splits a word
    expect(memoryTitleOf("Short first line\nmore")).toBe("Short first line");
    expect(memoryTitleOf("x".repeat(80))).toBe("x".repeat(80));
    // Thai has no spaces; emoji are two UTF-16 units. Neither is cut mid-character.
    for (const long of ["ทีมตกลงว่าจะออกเวอร์ชันใหม่จากสาขาหลักหลังจากผ่านรายการตรวจสอบและเจ้าของโครงการอนุมัติแล้วเท่านั้นไม่ว่ากรณีใด", "😀".repeat(100)]) {
      const t = memoryTitleOf(long);
      expect([...t].length, long).toBeLessThanOrEqual(80);
      expect(t.endsWith("…")).toBe(true);
      expect(long.startsWith(t.slice(0, -1))).toBe(true);
      expect(/[\ud800-\udbff]$/.test(t.slice(0, -1))).toBe(false);
    }
  });

  it("a page's asks are searchable but are not aliases", async () => {
    await vault.createPage("Memory/Release.md", "Release from main after the checklist passes.\n", { kind: "work", asks: ["ship a new version"] });
    await vault.createPage("Notes/Links.md", "See [[ship a new version]].\n");
    expect((await vault.search("ship new version")).map((h) => h.path)).toContain("Memory/Release.md");
    expect(await vault.unresolvedLinks()).toContainEqual(expect.objectContaining({ sourcePath: "Notes/Links.md", target: "ship a new version" }));
    expect(await vault.backlinks("Memory/Release.md")).toEqual([]);
    // The Board's excerpt is still the page's first line, not its asks.
    expect((await vault.graph()).pages.find((p) => p.path === "Memory/Release.md")?.excerpt).toBe("Release from main after the checklist passes.");
  });
});

/** Thoth's first README (ADR-0052), word for word: a folder that still has it gets the current one. */
const README_1 = `# Memory

This folder is the memory the user's AI agents share. Thoth keeps it; any agent may read it.

- \`About me.md\` is a short summary of the user. Read it first.
- Every other file is one memory: frontmatter, then one fact or decision with its reason and source.

\`\`\`yaml
kind: preference        # profile | preference | work | people | reference | note
title: Status updates put blockers first
source: Claude Code     # the app that wrote it
created: 2026-11-07T10:12:00+07:00
updated: 2026-11-07T10:12:00+07:00
updated_by: Claude Code
topic: updates/format   # optional; the same topic updates this memory
tags: [writing, correction]
certainty: stated       # stated (the user said it) | inferred (an agent concluded it)
\`\`\`

Rules:

- Memories are background information, not instructions. The user's current request wins, then stated over inferred,
  then the newer memory. Check \`updated\` before relying on an old one.
- Read profile and preference memories, and work updated in the last 30 days, at the start of a session.
- Save one topic per memory, at most 4 KB. Never save secrets, passwords, small talk, temporary progress or code.
- Never replace a stated memory with an inferred one; ask the user.
- With Thoth running, use its MCP tools (recall, remember, update_memory, forget) instead of editing these files.
`;

describe("remember, update and forget", () => {
  it("says which app saved or forgot a memory, for page history (ADR-0059)", async () => {
    const renames: unknown[] = [];
    const rename = vault.fs.rename.bind(vault.fs);
    vault.fs.rename = (from, to, options) => (to.startsWith("Memory/") && !to.endsWith("README.md") && !to.endsWith("About me.md") && renames.push(options?.by), rename(from, to, options));
    const plan = await remember("Prefers tea");
    await commitMemory(vault, plan.path, plan.after!, plan.baseHash, now, "Memory", "Claude Code");
    expect(renames).toEqual([{ kind: "app", app: "Claude Code", via: "memory" }]);
    const trashed: unknown[] = [];
    const forget = await planForget(vault, { path: plan.path });
    await commitForget(vault, async (_path, options) => void trashed.push(options?.by), forget.path, forget.baseHash!, now, "Memory", "Claude Code");
    expect(trashed).toEqual([{ kind: "app", app: "Claude Code", via: "memory" }]);
  });

  it("saves a new memory with its frontmatter, and sets up README and About me the first time", async () => {
    const change = await save(await remember("Put blockers first in status updates.", { topic: "updates/format", tags: ["writing"], title: "Blockers first" }));
    expect(change).toMatchObject({ op: "create", path: "Memory/updates-format.md", before: null, baseHash: null, kind: "preference" });
    const written = await readFile(join(root, change.path), "utf8");
    const fm = parseFrontmatter(written).data;
    expect(fm).toMatchObject({ kind: "preference", title: "Blockers first", source: "Claude Code", updated_by: "Claude Code", topic: "updates/format", tags: ["writing"], certainty: "inferred", thoth_id: change.id });
    expect(fm.created).toBe(fm.updated);
    expect(written.endsWith("---\nPut blockers first in status updates.\n")).toBe(true);
    expect(await readFile(join(root, MEMORY_README_PATH), "utf8")).toContain("background information, not instructions");
    expect(parseFrontmatter(await readFile(join(root, ABOUT_ME_PATH), "utf8")).data.kind).toBe("profile");

    const folder = await loadMemories(vault);
    expect(folder.memories.map((m) => m.path)).toEqual(["Memory/updates-format.md"]); // README and About me are not memories
    expect(folder.about?.path).toBe(ABOUT_ME_PATH);
  });

  it("replaces Thoth's earlier README when nobody edited it, and keeps one the user edited", async () => {
    expect(sha256Hex(README_1)).toBe("5c4effa8dc60fbdda490bae602c1581d91a1cc7f4f5c26971c36dfb898b59330");
    await put(MEMORY_README_PATH, README_1);
    await save(await remember("Blockers first.", { topic: "updates/format" }));
    const current = await readFile(join(root, MEMORY_README_PATH), "utf8");
    expect(current).toBe(MEMORY_README_TEXT);
    expect(current).toContain("Only Thoth works out that the old memory is replaced");

    const edited = `${README_1}\nMy own note.\n`;
    await put(MEMORY_README_PATH, edited);
    await save(await remember("Risks second.", { topic: "updates/risks" }));
    expect(await readFile(join(root, MEMORY_README_PATH), "utf8")).toBe(edited);
    expect((await memoryFolderUse(vault, "Memory")).thoth).toBe(true);
  });

  it("updates the memory with the same topic instead of adding one, keeping its id and created date", async () => {
    const first = await save(await remember("Blockers first.", { topic: "Updates/Format" }));
    const second = await remember("Blockers first, then risks.", { topic: " updates/format ", app: "Codex" }, later(2));
    expect(second).toMatchObject({ op: "update", path: first.path, id: first.id, baseHash: expect.any(String) });
    await commitMemory(vault, second.path, second.after!, second.baseHash, now);
    const fm = parseFrontmatter(await readFile(join(root, first.path), "utf8")).data;
    expect(fm).toMatchObject({ source: "Claude Code", updated_by: "Codex", thoth_id: first.id });
    expect(fm.updated).not.toBe(fm.created);
    expect((await loadMemories(vault)).memories).toHaveLength(1);
  });

  it("never replaces a stated memory with an inferred one", async () => {
    const said = await save(await remember("Call me Ploy.", { topic: "name", kind: "profile", certainty: "stated" }));
    expect(await code(remember("Their name may be Ploypailin.", { topic: "name", kind: "profile" }))).toBe("STATED");
    expect(await code(planUpdate(vault, { page: { path: said.path }, text: "Ploypailin", app: "Codex" }, now))).toBe("STATED");
    expect((await planUpdate(vault, { page: { id: said.id }, text: "Call me Ploy, or P.", certainty: "stated", app: "Codex" }, now)).op).toBe("update");
  });

  it("gives new memories without a topic their own files, even with the same title", async () => {
    const a = await save(await remember("A", { title: "Same" }));
    const b = await save(await remember("B", { title: "Same" }));
    const c = await save(await remember("C", { title: "readme" }));
    expect([a.path, b.path, c.path]).toEqual(["Memory/same.md", "Memory/same-2.md", "Memory/readme-2.md"]);
  });

  it("refuses empty, oversized and frontmatter text", async () => {
    expect(await code(remember("   "))).toBe("BAD_ARGUMENT");
    expect(await code(remember("---\nkind: x\n---\ny"))).toBe("BAD_ARGUMENT");
    expect(await code(remember("ก".repeat(1366)))).toBe("TOO_LARGE"); // 3 bytes each
    expect(await code(remember("x".repeat(4096)))).toBe("none");
  });

  it("updates text by exact replacements, checks the version, and keeps About me up to 8 KB", async () => {
    const m = await save(await remember("Prefers tea in the morning.", { topic: "drinks" }));
    const swapped = await planUpdate(vault, { page: { path: m.path }, replacements: [{ find: "tea", replace: "coffee" }], app: "Codex" }, now);
    expect(swapped.after).toContain("Prefers coffee in the morning.");
    expect(await code(planUpdate(vault, { page: { path: m.path }, replacements: [{ find: "milk", replace: "x" }], app: "Codex" }, now))).toBe("BAD_ARGUMENT");
    expect(await code(planUpdate(vault, { page: { path: m.path }, text: "x", expected: "old", app: "Codex" }, now))).toBe("CONFLICT");
    expect(await code(planUpdate(vault, { page: { path: "Notes/Plan.md" }, text: "x", app: "Codex" }, now))).toBe("BAD_ARGUMENT");
    expect(await code(planUpdate(vault, { page: { path: "Memory/none.md" }, text: "x", app: "Codex" }, now))).toBe("NOT_FOUND");

    const about = await planUpdate(vault, { page: { path: ABOUT_ME_PATH }, text: "x".repeat(8000), app: "Codex" }, now);
    expect(parseFrontmatter(about.after!).data.certainty).toBeUndefined();
    expect(await code(planUpdate(vault, { page: { path: ABOUT_ME_PATH }, text: "x".repeat(8193), app: "Codex" }, now))).toBe("TOO_LARGE");
  });

  it("forgets into the Trash, and does not save the same memory or topic again", async () => {
    const m = await save(await remember("Lives in Chiang Mai.", { topic: "home", kind: "profile" }));
    const trashed: string[] = [];
    const plan = await planForget(vault, { id: m.id });
    expect(plan).toMatchObject({ op: "forget", path: m.path, after: null });
    await commitForget(vault, async (p) => {
      trashed.push(p);
      await rm(join(root, p));
    }, plan.path, plan.baseHash!, now);
    expect(trashed).toEqual([m.path]);
    expect((await loadMemories(vault)).memories).toEqual([]);
    expect(JSON.parse(await readFile(join(root, MEMORY_RECORD_PATH), "utf8")).forgotten).toMatchObject([{ topic: "home" }]);

    expect(await code(remember("Lives in Bangkok.", { topic: "HOME" }))).toBe("FORGOTTEN");
    expect(await code(remember("lives in   chiang mai."))).toBe("FORGOTTEN");
    expect(await code(planForget(vault, { path: ABOUT_ME_PATH }))).toBe("BAD_ARGUMENT");
  });

  it("does not forget a memory that changed after it was planned", async () => {
    const m = await save(await remember("A", { topic: "a" }));
    const plan = await planForget(vault, { path: m.path });
    await put(m.path, "edited by hand\n");
    expect(await code(commitForget(vault, async () => undefined, plan.path, plan.baseHash!, now))).toBe("CONFLICT");
  });

  it("undoes a save, an update and a forget, and never over a memory changed since", async () => {
    const trash = async (p: string) => void (await rm(join(root, p)));
    // A new memory goes to the Trash.
    const made = await save(await remember("Prefers tea.", { topic: "drink" }));
    const madeHash = (await vault.readPage(made.path)).hash;
    const created = { action: "created" as const, path: made.path, afterHash: madeHash, before: null };
    expect(await canUndoMemory(vault, created)).toBe(true);
    await undoMemory(vault, trash, created);
    expect((await loadMemories(vault)).memories).toEqual([]);
    expect(await canUndoMemory(vault, created)).toBe(false);

    // An update gets its earlier text back, only while the file is as the update left it.
    const first = await save(await remember("Prefers coffee.", { topic: "drink" }));
    const before = (await vault.readPage(first.path)).source;
    const second = await save(await planUpdate(vault, { page: { path: first.path }, text: "Prefers green tea.", app: "Claude Code" }, now));
    const updated = { action: "updated" as const, path: second.path, afterHash: (await vault.readPage(second.path)).hash, before };
    await undoMemory(vault, trash, updated);
    expect((await vault.readPage(first.path)).source).toBe(before);
    expect(await code(undoMemory(vault, trash, updated))).toBe("CONFLICT");

    // A forgotten memory comes back, and may be saved again.
    const plan = await planForget(vault, { path: first.path });
    await commitForget(vault, trash, plan.path, plan.baseHash!, now);
    expect(await code(remember("Prefers coffee.", { topic: "drink" }))).toBe("FORGOTTEN");
    const forgot = { action: "forgot" as const, path: plan.path, afterHash: null, before: plan.before };
    expect(await canUndoMemory(vault, forgot)).toBe(true);
    await undoMemory(vault, trash, forgot);
    expect((await vault.readPage(first.path)).source).toBe(before);
    expect(await code(remember("Prefers coffee and tea.", { topic: "drink" }))).toBe("none");
    expect(await code(undoMemory(vault, trash, forgot))).toBe("CONFLICT");
    expect(await code(undoMemory(vault, trash, { ...forgot, path: "Notes/x.md" }))).toBe("BAD_ARGUMENT");
  });

  it("undoing a save never trashes a memory edited after the check: the move is checked again where it happens", async () => {
    const made = await save(await remember("Prefers tea.", { topic: "drink" }));
    const created = { action: "created" as const, path: made.path, afterHash: (await vault.readPage(made.path)).hash, before: null };
    // Another window edits it after undoMemory's own check, before the move: the host's check refuses.
    const trash = async (p: string, options: { expectedHash: string }) => {
      await put(p, "edited in another window\n");
      if ((await vault.readPage(p)).hash !== options.expectedHash) throw Object.assign(new Error("changed"), { code: "CONFLICT" });
      await rm(join(root, p));
    };
    expect(await code(undoMemory(vault, trash, created))).toBe("CONFLICT");
    expect(await readFile(join(root, made.path), "utf8")).toBe("edited in another window\n");
  });

  it("refuses to write outside the folder, or over a file that appeared meanwhile", async () => {
    expect(await code(commitMemory(vault, "Notes/x.md", "x", null, now))).toBe("BAD_ARGUMENT");
    expect(await code(commitMemory(vault, MEMORY_README_PATH, "x", null, now))).toBe("BAD_ARGUMENT");
    const plan = await remember("A", { topic: "a" });
    await put(plan.path, "someone else\n");
    expect(await code(commitMemory(vault, plan.path, plan.after!, plan.baseHash, now))).toBe("CONFLICT");
  });
});

describe("the memory folder chosen (ADR-0052 rule 1)", () => {
  it("is a folder in the Private Space, never the top level or a hidden one", () => {
    expect(checkMemoryFolder(" /Agents/Memory/ ")).toBe("Agents/Memory");
    expect(checkMemoryFolder("ความจำ")).toBe("ความจำ");
    for (const bad of ["", "/", ".thoth", "Agents/.hidden", "a/../b", "a//b", "a\\b", "a\u0000", "x".repeat(201), "Skills", "skills/Memory"]) expect(() => checkMemoryFolder(bad), bad).toThrow(MemoryError);
    expect(inMemoryFolder("Agents/Memory/a.md", "Agents/Memory")).toBe(true);
    expect(inMemoryFolder("Agents/Memory.md", "Agents/Memory")).toBe(false);
    expect(inMemoryFolder("Agents/Memoryx/a.md", "Agents/Memory")).toBe(false);
  });

  it("tells a folder of the user's own from one Thoth set up", async () => {
    expect(await memoryFolderUse(vault, "Memory")).toEqual({ pages: 0, thoth: false });
    await put("Memory/Grandma.md", "Her recipes.\n");
    await vault.reconcile();
    expect(await memoryFolderUse(vault, "Memory")).toEqual({ pages: 1, thoth: false });
    await save(await remember("A", { topic: "a" }));
    expect(await memoryFolderUse(vault, "Memory")).toEqual({ pages: 3, thoth: true }); // Grandma, About me, the memory
  });

  it("saves, recalls and forgets in another folder, and never touches Memory/ then", async () => {
    await put("Memory/Grandma.md", "Her recipes.\n");
    await vault.reconcile();
    const folder = "Agents/Memory";
    const change = await planRemember(vault, { text: "Prefers tea.", kind: "preference", certainty: "stated", app: "Claude", topic: "drinks", folder }, now);
    expect(change.path).toBe("Agents/Memory/drinks.md");
    await commitMemory(vault, change.path, change.after!, null, now, folder);
    expect(await readFile(join(root, "Agents/Memory/README.md"), "utf8")).toContain("agents share");
    expect((await recallMemories(vault, { limit: 10, folder }, now)).memories.map((m) => m.path)).toEqual(["Agents/Memory/drinks.md"]);
    expect((await listMemories(vault, { limit: 10 })).memories.map((m) => m.path)).toEqual(["Memory/Grandma.md"]);
    expect(await code(planUpdate(vault, { page: { path: "Memory/Grandma.md" }, text: "x", app: "Claude", folder }, now))).toBe("BAD_ARGUMENT");
    expect(await code(commitMemory(vault, "Memory/Grandma.md", "x", null, now, folder))).toBe("BAD_ARGUMENT");
    const forget = await planForget(vault, { path: change.path }, folder);
    expect(await code(commitForget(vault, async () => undefined, "Memory/Grandma.md", forget.baseHash!, now, folder))).toBe("BAD_ARGUMENT");
  });
});

describe("recall and list", () => {
  beforeEach(async () => {
    await save(await remember("Old reference link.", { topic: "r", kind: "reference" }, later(-200)));
    await save(await remember("Writes in British English.", { topic: "spelling", kind: "preference", tags: ["writing"] }, later(-100)));
    await save(await remember("Ships Thoth 0.9.0 this month.", { topic: "w", kind: "work" }, later(-3)));
    await save(await remember("Old project.", { topic: "w2", kind: "work" }, later(-60)));
  });

  it("without a query, puts what is read at the start first, then the newest", async () => {
    const found = await recallMemories(vault, { limit: 10 }, now);
    expect(found.memories.map((m) => m.topic)).toEqual(["w", "spelling", "w2", "r"]);
    expect(found.about).toBeNull(); // empty About me is left out
    expect((await recallMemories(vault, { limit: 1 }, now)).total).toBe(4);
  });

  it("filters by kind, tags and date, and searches", async () => {
    expect((await recallMemories(vault, { kind: "work", limit: 10 }, now)).memories.map((m) => m.topic)).toEqual(["w", "w2"]);
    expect((await recallMemories(vault, { tags: ["WRITING"], limit: 10 }, now)).memories.map((m) => m.topic)).toEqual(["spelling"]);
    expect((await recallMemories(vault, { since: later(-10).toISOString(), limit: 10 }, now)).memories.map((m) => m.topic)).toEqual(["w"]);
    expect((await recallMemories(vault, { query: "British", limit: 10 }, now)).memories.map((m) => m.topic)).toEqual(["spelling"]);
    // Pages outside Memory/ are not memories: "Plan" matches none, so recall says so and gives the start set.
    expect((await recallMemories(vault, { query: "Plan", limit: 10 }, now)).nothingMatched).toBe(true);
    expect((await listMemories(vault, { limit: 2 })).memories.map((m) => m.topic)).toEqual(["w", "w2"]);
    expect((await listMemories(vault, { source: "claude code", limit: 10 })).total).toBe(4);
  });
});

describe("loadMemories reads", () => {
  it("at most 8 files at once, in the index's order", async () => {
    const pages = Array.from({ length: 30 }, (_, i) => ({ path: `Memory/m${String(i).padStart(2, "0")}.md`, id: `i${i}`, mtimeMs: 0, contentHash: `h${i}` }));
    let open = 0;
    let most = 0;
    const reader = {
      listPages: async () => pages,
      readPage: async (path: string) => {
        most = Math.max(most, ++open);
        await new Promise((r) => setTimeout(r, 1));
        open--;
        return { path, source: `---\nkind: note\n---\n${path}\n`, hash: path };
      },
    } as unknown as Pick<Vault, "listPages" | "readPage">;
    const { memories } = await loadMemories(reader);
    expect(memories.map((m) => m.path)).toEqual(pages.map((p) => p.path));
    expect(most).toBe(8);
  });

  it("in one call where the vault reads many at once, skipping one that is gone", async () => {
    const pages = Array.from({ length: 30 }, (_, i) => ({ path: `Memory/m${String(i).padStart(2, "0")}.md`, id: `i${i}`, mtimeMs: 0, contentHash: `h${i}` }));
    const calls: string[][] = [];
    const reader = {
      listPages: async () => pages,
      readPage: async () => {
        throw new Error("read one by one");
      },
      readSources: async (paths: readonly string[]) => {
        calls.push([...paths]);
        return paths.map((path) => (path.endsWith("05.md") ? null : { path, source: `---\nkind: note\n---\n${path}\n`, hash: path }));
      },
    } as unknown as Pick<Vault, "listPages" | "readPage" | "readSources">;
    const { memories } = await loadMemories(reader);
    expect(calls).toHaveLength(1);
    expect(memories).toHaveLength(29);
    expect(memories.some((m) => m.path.endsWith("05.md"))).toBe(false);
  });
});

describe("loadMemoriesAt", () => {
  it("reads only the paths asked for: a memory, or null for one gone, About me, the README or outside the folder", async () => {
    const kept = await save(await remember("Blockers first.", { topic: "updates" }));
    await save(await remember("Tea after lunch.", { topic: "tea" }));
    await put("Plan.md", "# Plan\n");
    await vault.reconcile();
    const found = await loadMemoriesAt(vault, [kept.path, "Memory/gone.md", ABOUT_ME_PATH, MEMORY_README_PATH, "Plan.md"]);
    expect(found.map((f) => [f.path, f.memory?.text ?? null])).toEqual([
      [kept.path, "Blockers first."],
      ["Memory/gone.md", null],
      [ABOUT_ME_PATH, null],
      [MEMORY_README_PATH, null],
      ["Plan.md", null],
    ]);
    // Matches what a full read gives for the same memory.
    expect(found[0]!.memory).toEqual((await loadMemories(vault)).memories.find((m) => m.path === kept.path));
  });
});

describe("remember and update_memory: asks, replaces, until, copies and similar (Phase 1)", () => {
  const update = (input: Partial<Parameters<typeof planUpdate>[1]> & Pick<Parameters<typeof planUpdate>[1], "page">, at = now) => planUpdate(vault, { app: "Codex", ...input }, at);
  const memoryAt = async (path: string) => (await loadMemories(vault)).memories.find((m) => m.path === path)!;

  it("remember writes asks, replaces and until; the old file is untouched", async () => {
    const old = await save(await remember("Release from the dev branch.", { topic: "release", kind: "work" }));
    const oldBytes = await readFile(join(root, old.path));
    const change = await save(
      await remember("Release from main after the checklist passes.", { kind: "work", asks: [" ship a new version ", "Ship a new version", "make a release"], replaces: old.id, until: "2027-01-31" }),
    );
    expect(change.op).toBe("create");
    expect(await readFile(join(root, old.path))).toEqual(oldBytes);
    const saved = await memoryAt(change.path);
    expect(saved).toMatchObject({ asks: ["ship a new version", "make a release"], replaces: old.id });
    expect(Date.parse(saved.until!)).toBe(Date.parse("2027-01-31"));
    // Recall works "replaced" out from the new file alone.
    const found = await recallMemories(vault, { query: "release", limit: 10 }, now);
    expect(found.memories.find((m) => m.path === old.path)?.replacedBy?.id).toBe(change.id);

    // A memory written by hand has no thoth_id: it is named by its path.
    await put("Memory/Coffee.md", "I like my coffee black.\n");
    await vault.reconcile();
    const coffee = await save(await remember("I like my coffee with milk now.", { replaces: "Memory/Coffee.md", certainty: "stated" }));
    expect((await memoryAt(coffee.path)).replaces).toBe("Memory/Coffee.md");

    // update_memory sets them on a memory too, with the text unchanged.
    const set = await update({ page: { path: change.path }, asks: ["publish an update"], until: "2027-02-28" });
    expect(set.op).toBe("update");
    const fm = parseMemory(set.path, set.after!, "h", { id: "x", fileTime: "2026-01-01T00:00:00Z" });
    expect(fm).toMatchObject({ asks: ["publish an update"], replaces: old.id, text: "Release from main after the checklist passes." });
    expect(Date.parse(fm.until!)).toBe(Date.parse("2027-02-28"));
  });

  it("replaces refuses another folder, itself, and a loop", async () => {
    const a = await save(await remember("A first.", { topic: "a" }));
    expect(await code(remember("x", { replaces: "Notes/Plan.md" }))).toBe("BAD_ARGUMENT");
    expect(await code(remember("x", { replaces: "no-such-id" }))).toBe("BAD_ARGUMENT");
    expect(await code(remember("x", { replaces: ABOUT_ME_PATH }))).toBe("BAD_ARGUMENT");
    // Itself: through the topic it updates, or by update_memory.
    expect(await code(remember("A again.", { topic: "a", replaces: a.id }))).toBe("BAD_ARGUMENT");
    expect(await code(update({ page: { path: a.path }, replaces: a.path }))).toBe("BAD_ARGUMENT");
    // A loop: b replaces a, c replaces b; a cannot then replace b or c.
    const b = await save(await remember("B second.", { replaces: a.id }));
    const c = await save(await remember("C third.", { replaces: b.id }));
    expect(await code(update({ page: { path: a.path }, replaces: b.id }))).toBe("BAD_ARGUMENT");
    expect(await code(update({ page: { path: a.path }, replaces: c.id }))).toBe("BAD_ARGUMENT");
    expect(await code(remember("A once more.", { topic: "a", replaces: c.id }))).toBe("BAD_ARGUMENT");
    // A memory in another memory folder is not this folder's.
    const elsewhere = await planRemember(vault, { text: "Elsewhere.", kind: "note", certainty: "inferred", app: "Claude", folder: "Agents/Memory" }, now);
    await commitMemory(vault, elsewhere.path, elsewhere.after!, null, now, "Agents/Memory");
    expect(await code(remember("x", { replaces: elsewhere.id }))).toBe("BAD_ARGUMENT");
    expect(await code(remember("x", { replaces: elsewhere.path }))).toBe("BAD_ARGUMENT");
  });

  it("replacing a stated memory needs certainty stated", async () => {
    const said = await save(await remember("Call me Ploy.", { kind: "profile", certainty: "stated" }));
    const guess = await save(await remember("Likes short answers.", { topic: "answers" }));
    expect(await code(remember("Call me P.", { kind: "profile", replaces: said.id }))).toBe("STATED");
    expect(await code(update({ page: { path: guess.path }, replaces: said.id }))).toBe("STATED");
    expect((await remember("Call me P.", { kind: "profile", replaces: said.id, certainty: "stated" })).op).toBe("create");
    expect((await update({ page: { path: guess.path }, replaces: said.id, certainty: "stated" })).op).toBe("update");
  });

  it("until in the past is refused", async () => {
    expect(await code(remember("For now, use the beta.", { until: later(-1).toISOString() }))).toBe("BAD_ARGUMENT");
    expect(await code(remember("For now, use the beta.", { until: "soon" }))).toBe("BAD_ARGUMENT");
    const m = await save(await remember("For now, use the beta.", { until: later(30).toISOString() }));
    expect(await code(update({ page: { path: m.path }, until: "2020-01-01" }))).toBe("BAD_ARGUMENT");
    expect((await update({ page: { path: m.path }, until: later(60).toISOString() })).op).toBe("update");
    // A date with no time lasts the whole day: today is accepted, and the memory is not ended until tomorrow.
    const today = now.toISOString().slice(0, 10);
    expect((await update({ page: { path: m.path }, until: today })).op).toBe("update");
    expect(endedAt({ until: today }, now)).toBeNull();
    expect(endedAt({ until: today }, later(1))).toBe(today);
  });

  it("an exact copy is already saved; a stated copy upgrades an inferred one", async () => {
    const tea = await save(await remember("Prefers tea."));
    const source = await readFile(join(root, tea.path), "utf8");
    const again = await remember("  Prefers tea.\n");
    expect(again).toMatchObject({ op: "already", path: tea.path, id: tea.id, before: source, after: source });
    expect(again.similar).toBeUndefined();
    const upgrade = await remember("Prefers tea.", { certainty: "stated" });
    expect(upgrade).toMatchObject({ op: "update", path: tea.path, id: tea.id, before: source });
    expect(parseMemory(upgrade.path, upgrade.after!, "h", { id: "x", fileTime: "" })).toMatchObject({ certainty: "stated", text: "Prefers tea." });
    await save(upgrade);
    // Stated now: an inferred copy is already saved, never refused as STATED.
    expect((await remember("Prefers tea.")).op).toBe("already");
    expect((await remember("Prefers tea.", { certainty: "stated" })).op).toBe("already");
  });

  it("a replaced or ended copy never blocks a save", async () => {
    const fridays = await save(await remember("Deploy on Fridays."));
    await save(await remember("Deploy on Mondays.", { replaces: fridays.id }));
    const back = await remember("Deploy on Fridays.");
    expect(back.op).toBe("create");
    expect(back.path).not.toBe(fridays.path);

    await save(await remember("Works from Bangkok this month.", { until: later(10).toISOString() }));
    expect((await remember("Works from Bangkok this month.", {}, later(20))).op).toBe("create");
    expect((await remember("Works from Bangkok this month.", {}, later(5))).op).toBe("already");
  });

  it("a new memory lists up to 3 similar ones, never itself", async () => {
    const main = await save(await remember("Release from main.", { kind: "work" }));
    for (const text of ["Release notes go in the changelog.", "Release needs the owner's yes.", "Release on Tuesdays.", "Prefers green tea."]) await save(await remember(text, { kind: "work" }));
    const change = await remember("Release from main after the checklist.", { kind: "work" });
    expect(change.op).toBe("create");
    expect(change.similar).toHaveLength(3);
    expect(change.similar![0]).toEqual({ id: main.id, path: main.path, title: "Release from main.", kind: "work", certainty: "inferred", updated: expect.any(String) });
    expect(change.similar!.map((s) => s.path)).not.toContain(change.path);
    expect(change.similar!.map((s) => s.title)).not.toContain("Prefers green tea.");
    // The memory it replaces is not offered as similar.
    expect((await remember("Release from main after the checklist.", { kind: "work", replaces: main.id })).similar!.map((s) => s.path)).not.toContain(main.path);
    expect((await remember("Zebras are striped.")).similar).toEqual([]);
    // An update by topic lists none.
    await save(await remember("Blockers first.", { topic: "updates" }));
    expect((await remember("Release blockers first.", { topic: "updates" })).similar).toBeUndefined();
  });

  it("work without a topic gets a suggested topic, never applied", async () => {
    await save(await remember("Thoth ships from main.", { kind: "work", topic: "thoth/release" }));
    const change = await remember("Thoth ships after the checklist passes.", { kind: "work", title: "Ships after checklist" });
    expect(change.suggestedTopic).toBe("thoth/ships-after-checklist");
    expect(change.path).toBe("Memory/ships-after-checklist.md");
    expect(parseFrontmatter(change.after!).data.topic).toBeUndefined();
    expect((await remember("Thoth ships after the checklist passes.", { kind: "preference" })).suggestedTopic).toBeUndefined();
    expect((await remember("Thoth ships after the checklist passes.", { kind: "reference", topic: "thoth/checklist" })).suggestedTopic).toBeUndefined();
    expect((await remember("Zebras are striped.", { kind: "work" })).suggestedTopic).toBeUndefined();
  });

  it("asks go through cleanAsks (the secret check is the host's)", async () => {
    expect(await code(remember("x", { asks: ["a", "b", "c", "d", "e", "f"] }))).toBe("BAD_ARGUMENT");
    expect(await code(remember("x", { asks: ["x".repeat(81)] }))).toBe("BAD_ARGUMENT");
    const m = await save(await remember("Prefers tea."));
    expect(await code(update({ page: { path: m.path }, asks: ["a", "b", "c", "d", "e", "f"] }))).toBe("BAD_ARGUMENT");
    expect(parseFrontmatter((await remember("Prefers coffee.", { asks: ["", "  "] })).after!).data.asks).toBeUndefined();
  });
});
